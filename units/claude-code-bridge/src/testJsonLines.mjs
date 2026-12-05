import fs from "node:fs";

// Test helper: read a JSON-lines log that another process (the fake Claude) appends to while a test polls it.
// A read can see an empty file or a half-written last line. Only that one case is skipped: the last non-empty line, when the file does not end with "\n".
// Any other line that does not parse throws, naming the file and the line number. A missing file is [] unless { mustExist: true } (then readFileSync throws ENOENT).
export function readJsonLines(file, { mustExist = false } = {}) {
  if (!mustExist && !fs.existsSync(file)) return [];
  const text = fs.readFileSync(file, "utf8");
  const lines = text.split("\n");
  let last = -1;
  lines.forEach((l, i) => { if (l.trim() !== "") last = i; });
  const rows = [];
  lines.forEach((l, i) => {
    if (l.trim() === "") return;
    try {
      rows.push(JSON.parse(l));
    } catch (e) {
      if (i === last && !text.endsWith("\n")) return;
      throw new Error(`${file}: line ${i + 1} is not JSON: ${e.message}`);
    }
  });
  return rows;
}
