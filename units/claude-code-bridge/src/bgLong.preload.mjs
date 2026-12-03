/**
 * Test-only preload for bgLong.test.mjs (node --import, through NODE_OPTIONS): lets the test make a REAL fault inside a bridge started as a program,
 * without any hook in the bridge itself. It acts only in a process whose main file is bridge.mjs and only when BGLONG_TRIGGER names a file; each line the
 * test appends to that file is one fault, run once, in order:
 *   reset            a real TCP connection that the peer resets (resetAndDestroy) while this side has NO 'error' listener: Node raises ECONNRESET uncaught, as a stray socket does
 *   type:<message>   throw a TypeError with that message from a timer (an uncaught bug)
 *   reject:<message> reject a promise nobody handles, with an Error carrying that message
 *   fake-reset       an Error made by code with code "ECONNRESET" and a syscall (a bug of ours that looks like a socket error): must still end the process
 * The bridge's claude stand-in inherits this variable only if the bridge passes it on; the guard on argv[1] keeps it to the bridge.
 */
import fs from "node:fs";
import net from "node:net";

const trigger = process.env.BGLONG_TRIGGER;
if (trigger && /bridge\.mjs$/.test(process.argv[1] ?? "")) {
  let done = 0;
  const timer = setInterval(() => {
    if (!fs.existsSync(trigger)) return;
    const rows = fs.readFileSync(trigger, "utf8").split("\n").filter(Boolean);
    while (done < rows.length) {
      const row = rows[done++];
      if (row === "reset") {
        const srv = net.createServer((s) => { s.on("error", () => {}); s.resetAndDestroy(); });
        srv.listen(0, "127.0.0.1", () => {
          const c = net.connect(srv.address().port, "127.0.0.1"); // no 'error' listener on purpose
          c.on("close", () => srv.close());
          c.resume();
        });
      } else if (row.startsWith("type:")) {
        const m = row.slice(5);
        setTimeout(() => { throw new TypeError(m); }, 0);
      } else if (row.startsWith("reject:")) {
        const m = row.slice(7);
        void Promise.reject(new Error(m));
      } else if (row === "fake-reset") {
        setTimeout(() => { throw Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET", syscall: "read", errno: -54 }); }, 0);
      }
    }
  }, 20);
  timer.unref();
}
