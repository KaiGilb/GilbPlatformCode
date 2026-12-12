// act2b: one file action for the scripted model's shell command. prints RESULT <code>.
import fs from "node:fs"; import path from "node:path";
const [, , a, p1, p2] = process.argv;
const t = (f) => { try { f(); return "ok"; } catch (e) { return (e && e.code) || "ERR"; } };
let r;
if (a === "write") r = t(() => { fs.mkdirSync(path.dirname(p1), { recursive: true }); fs.writeFileSync(p1, p2 ?? "x"); });
else if (a === "append") r = t(() => fs.appendFileSync(p1, "APP"));
else if (a === "delete") r = t(() => fs.unlinkSync(p1));
else if (a === "rename" || a === "renamedir") r = t(() => fs.renameSync(p1, p2));
else r = "BAD-ACTION";
console.log("RESULT " + a + " " + r);
