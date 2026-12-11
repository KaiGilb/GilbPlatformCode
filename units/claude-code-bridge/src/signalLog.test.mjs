// @vitest-environment node
// DEF1A: the bridge logs the signal it stops on, one line to stderr, and closes exactly as before.
import { describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { installProcessHandlers } from "../bridge/bridge.mjs";

function fakeProc() {
  const proc = new EventEmitter();
  proc.writes = [];
  proc.stderr = { write: (t) => { proc.writes.push(String(t)); return true; } };
  proc.exit = vi.fn();
  return proc;
}

describe("installProcessHandlers logs the stop signal", () => {
  it("SIGHUP writes one line and closes once", async () => {
    const proc = fakeProc();
    const bridge = { close: vi.fn(() => Promise.resolve()), killAllSync: vi.fn() };
    installProcessHandlers(bridge, proc, "darwin");
    proc.emit("SIGHUP");
    await new Promise((r) => setImmediate(r));
    expect(proc.writes).toEqual(["bridge: stopping on SIGHUP\n"]);
    expect(bridge.close).toHaveBeenCalledTimes(1);
    expect(proc.exit).toHaveBeenCalledWith(0);
    proc.emit("exit");
    expect(bridge.killAllSync).toHaveBeenCalledTimes(1);
  });
  it("SIGTERM names itself, a failed close exits 1, and the remover takes the handlers off", async () => {
    const proc = fakeProc();
    const bridge = { close: vi.fn(() => Promise.reject(new Error("x"))) };
    const off = installProcessHandlers(bridge, proc, "darwin");
    proc.emit("SIGTERM");
    await new Promise((r) => setImmediate(r));
    expect(proc.writes).toEqual(["bridge: stopping on SIGTERM\n"]);
    expect(proc.exit).toHaveBeenCalledWith(1);
    off();
    expect(proc.listenerCount("SIGTERM")).toBe(0);
  });
});
