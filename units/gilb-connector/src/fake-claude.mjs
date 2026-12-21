#!/usr/bin/env node
// A stand-in for the `claude` CLI, for the connector's hermetic tests.
//   claude -p ... (prompt on stdin) -> stream-json on stdout
// When --mcp-config names a stdio server, this speaks JSON-RPC to it and calls its first tool.
// A prompt that contains WAITFOREVER stays running until SIGTERM (a hand-off that does not finish). With IGNORETERM it ignores SIGTERM too.
import { spawn } from "node:child_process";
import fs from "node:fs";

const argv = process.argv.slice(2);
const arg = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const logPath = process.env.FAKE_CLAUDE_LOG;
const log = (row) => logPath && fs.appendFileSync(logPath, JSON.stringify(row) + "\n");

process.on("SIGTERM", () => {
  log({ event: "sigterm" });
  // A program that ignores the polite stop: only SIGKILL ends it.
  if (prompt.includes("IGNORETERM")) return;
  process.exit(143);
});

let prompt = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => {
  prompt += d;
});
process.stdin.on("end", () => {
  void run().catch((err) => {
    process.stdout.write(JSON.stringify({ type: "result", subtype: "error", is_error: true, num_turns: 1, result: String(err && err.message ? err.message : err) }) + "\n");
  });
});

async function run() {
  log({
    event: "run",
    pid: process.pid,
    argv,
    prompt,
    system: arg("--system-prompt"),
    hasApiKey: Object.prototype.hasOwnProperty.call(process.env, "ANTHROPIC_API_KEY"),
    mcpToolTimeout: process.env.MCP_TOOL_TIMEOUT ?? null,
    idleTimeout: process.env.CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT ?? null,
    cwd: process.cwd(),
    envKeys: Object.keys(process.env),
    env: { ...process.env },
  });
  const out = (row) => process.stdout.write(JSON.stringify(row) + "\n");
  const sessionId = arg("--session-id") ?? arg("--resume") ?? "";
  const apiKeySource = process.env.FAKE_API_KEY_SOURCE ?? "none";
  // FAKE_CLAUDE_INIT_TOOLS (a JSON array, or the text "omit") and FAKE_CLAUDE_INIT_SERVERS (a JSON array) shape the start message.
  const initTools = process.env.FAKE_CLAUDE_INIT_TOOLS;
  const initServers = process.env.FAKE_CLAUDE_INIT_SERVERS;
  const init = {
    type: "system",
    subtype: "init",
    session_id: sessionId,
    model: process.env.FAKE_CLAUDE_INIT_MODEL ?? "fake-model",
    apiKeySource,
    tools: initTools === undefined || initTools === "omit" ? [] : JSON.parse(initTools),
    mcp_servers: initServers === undefined ? [{ name: "GilbPlatform", status: "connected" }] : JSON.parse(initServers),
  };
  if (initTools === "omit") delete init.tools;
  // FAKE_CLAUDE_NO_INIT=1 sends no start message at all.
  if (process.env.FAKE_CLAUDE_NO_INIT !== "1") out(init);
  // WEBFLOW: a script of steps from FAKE_CLAUDE_WEBFLOW, run against the MCP server (see runWebflow).
  if (prompt.includes("WEBFLOW") && !assistantLines(prompt, sessionId)) {
    const mcpFlow = JSON.parse(arg("--mcp-config") ?? "{}");
    await runWebflow(mcpFlow.mcpServers && mcpFlow.mcpServers.GilbPlatform, JSON.parse(process.env.FAKE_CLAUDE_WEBFLOW ?? "[]"), out, sessionId);
    return;
  }
  // A prompt that names assistant messages emits them, then stays up so the parent can hit its time limit.
  const streamed = assistantLines(prompt, sessionId);
  if (streamed) {
    for (const row of streamed) out(row);
    setInterval(() => {}, 1000);
    return;
  }
  // GRP_IGNTERM: starts a stray program in this program's own group that ignores SIGTERM (a shell program a hand-off started); its pid is logged.
  if (prompt.includes("GRP_IGNTERM")) {
    const stray = spawn(process.execPath, ["-e", "process.on('SIGTERM',()=>{});setInterval(()=>{},1000)"], { stdio: "ignore" });
    stray.unref();
    log({ event: "grp", kind: "ignterm", pid: stray.pid });
  }
  // A run that must not finish (or that is not the person's subscription) stays up until the parent stops it.
  // It does not start the hop connector, so nothing is left behind when this process exits.
  if (prompt.includes("WAITFOREVER") || apiKeySource !== "none") {
    setInterval(() => {}, 1000);
    return;
  }
  let text = `echo: ${prompt.split("\n").slice(-1)[0] ?? ""}`;
  const mcp = JSON.parse(arg("--mcp-config") ?? "{}");
  const server = mcp.mcpServers && mcp.mcpServers.GilbPlatform;
  if (server && server.command) {
    text = await callFirstTool(server, prompt.includes("EACHTOOL"));
  }
  // FINALTEXT:<text>ENDFINAL in the prompt replaces the closing text.
  const finalAt = prompt.indexOf("FINALTEXT:");
  if (finalAt >= 0 && prompt.indexOf("ENDFINAL", finalAt) > 0) text = prompt.slice(finalAt + "FINALTEXT:".length, prompt.indexOf("ENDFINAL", finalAt));
  // Opt-in for a hop whose tool ran and the run then failed. Default runs are unchanged.
  if (prompt.includes("FAILAFTERTOOL")) {
    out({ type: "result", subtype: "error", is_error: true, num_turns: 1, session_id: sessionId, result: "the hand-off broke after its tool" });
    return;
  }
  out({ type: "result", subtype: "success", is_error: false, num_turns: 1, session_id: sessionId, result: text });
}

/**
 * STREAM:<json>ENDSTREAM in the prompt. The json is an array of assistant `message` objects, the stream-json shape
 * `{ role, content: [{ type: "text", text } | { type: "tool_use", name, input }] }`. Anything else is not a stream.
 */
function assistantLines(prompt, sessionId) {
  const at = prompt.indexOf("STREAM:");
  if (at < 0) return null;
  const end = prompt.indexOf("ENDSTREAM", at);
  if (end < 0) return null;
  let spec;
  try {
    spec = JSON.parse(prompt.slice(at + "STREAM:".length, end));
  } catch {
    return null;
  }
  if (!Array.isArray(spec)) return null;
  return spec
    .filter((message) => message && typeof message === "object")
    .map((message) => ({ type: "assistant", message, session_id: sessionId }));
}

function callFirstTool(server, every = false) {
  return new Promise((resolve, reject) => {
    const child = spawn(server.command, server.args ?? [], {
      env: server.env ?? process.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (d) => {
      stderr = (stderr + d).slice(-2000);
      process.stderr.write(d);
    });
    let buf = "";
    const pending = new Map();
    child.stdout.on("data", (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.id !== undefined && pending.has(String(msg.id))) {
          const done = pending.get(String(msg.id));
          pending.delete(String(msg.id));
          done(msg);
        }
      }
    });
    const fail = (err) => {
      child.kill("SIGTERM");
      reject(err);
    };
    child.on("error", (err) => fail(err));
    child.on("close", (code) => {
      if (pending.size > 0) fail(new Error(`hop connector stopped (${code ?? "signal"}). ${stderr.trim()}`));
    });
    const rpc = (method, params, id) =>
      new Promise((res, rej) => {
        const timer = setTimeout(() => rej(new Error(`hop connector did not answer ${method}`)), 8000);
        pending.set(String(id), (msg) => {
          clearTimeout(timer);
          if (msg.error) rej(new Error(msg.error.message || "hop connector error"));
          else res(msg);
        });
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
      });
    void (async () => {
      try {
        await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake", version: "0" } }, 1);
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
        const list = await rpc("tools/list", {}, 2);
        const tools = list.result.tools;
        const chosen = every ? tools : tools.slice(0, 1);
        if (chosen.length === 0) throw new Error("hop connector listed no tools");
        const texts = [];
        let nextId = 3;
        for (const tool of chosen) {
          const call = await rpc("tools/call", { name: tool.name, arguments: { q: "x" } }, nextId);
          nextId += 1;
          texts.push(call.result.content[0].text);
        }
        child.stdin.end();
        await new Promise((res) => child.on("close", res));
        resolve(texts.join("\n"));
      } catch (err) {
        fail(err);
      }
    })();
  });
}

/**
 * Steps: { search: { id, urls } } emits a WebSearch tool_use and its tool_result; { call: { name, arguments } } calls a tool on the MCP server and logs the answer;
 * { read: file } logs a file of the run's folder, { write: { file, text } } writes one, { sleep: ms } waits;
 * { user_result: { id, urls } } emits only the user event; { tool_use: name, id? } emits a tool_use of that name; { result: text } emits the result event and ends; { wait: true } stays up until SIGTERM.
 */
async function runWebflow(server, steps, out, sessionId) {
  let rpc = null;
  let nextId = 1;
  let child = null;
  const open = () =>
    new Promise((resolve, reject) => {
      child = spawn(server.command, server.args ?? [], { env: server.env ?? process.env, stdio: ["pipe", "pipe", "pipe"] });
      const pending = new Map();
      let buf = "";
      child.stdout.on("data", (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (!line) continue;
          try {
            const msg = JSON.parse(line);
            if (msg.id !== undefined && pending.has(String(msg.id))) {
              pending.get(String(msg.id))(msg);
              pending.delete(String(msg.id));
            }
          } catch {
            // not a message
          }
        }
      });
      child.stderr.on("data", () => undefined);
      child.on("error", reject);
      child.stdin.on("error", () => undefined);
      rpc = (method, params) =>
        new Promise((res, rej) => {
          const id = nextId++;
          const timer = setTimeout(() => rej(new Error(`no answer to ${method}`)), 15000);
          pending.set(String(id), (msg) => {
            clearTimeout(timer);
            res(msg);
          });
          child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
        });
      rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake", version: "0" } }).then(() => {
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
        resolve();
      }, reject);
    });
  if (server && server.command) await open();
  const finish = async () => {
    if (child) {
      child.stdin.end();
      await new Promise((res) => (child.exitCode !== null ? res() : child.on("close", res)));
    }
  };
  for (const step of steps) {
    if (step.search) {
      const { id, urls } = step.search;
      out({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name: "WebSearch", input: { query: "q" } }] }, session_id: sessionId });
      out({
        type: "user",
        message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "results" }] },
        tool_use_result: { results: [{ tool_use_id: id, content: urls.map((url) => ({ title: "t", url })) }, "a string entry"] },
        session_id: sessionId,
      });
    } else if (step.call) {
      const answer = await rpc("tools/call", { name: step.call.name, arguments: step.call.arguments });
      const result = answer.result ?? { error: answer.error };
      log({ event: "call", name: step.call.name, answer: result.content ? result.content.map((c) => c.text).join("\n") : JSON.stringify(result), isError: result.isError === true });
    } else if (step.read) {
      let text = null;
      try {
        text = fs.readFileSync(step.read, "utf8");
      } catch {
        // missing
      }
      log({ event: "read", file: step.read, text });
    } else if (step.write) {
      fs.writeFileSync(step.write.file, step.write.text);
    } else if (step.sleep) {
      await new Promise((res) => setTimeout(res, step.sleep));
    } else if (step.user_result) {
      const { id, urls } = step.user_result;
      out({
        type: "user",
        message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "results" }] },
        tool_use_result: { results: [{ tool_use_id: id, content: urls.map((url) => ({ title: "t", url })) }] },
        session_id: sessionId,
      });
    } else if (step.tool_use) {
      out({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: step.id ?? `tu-${nextId++}`, name: step.tool_use, input: {} }] }, session_id: sessionId });
    } else if (step.result !== undefined) {
      await finish();
      out({ type: "result", subtype: "success", is_error: false, num_turns: 1, session_id: sessionId, result: step.result });
      return;
    } else if (step.wait) {
      setInterval(() => {}, 1000);
      return;
    }
  }
  await finish();
  out({ type: "result", subtype: "success", is_error: false, num_turns: 1, session_id: sessionId, result: "webflow done" });
}
