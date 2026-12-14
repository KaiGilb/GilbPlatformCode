// The Markdown parser's Worker. The frame makes it from a blob and sends it the text; it answers with the parsed tree.
// It runs on its own thread, so a note that makes the parser slow never holds up the frame or the app.
import { parseMarkdown } from "./mdParse";

const scope = self as unknown as {
  onmessage: ((e: MessageEvent) => void) | null;
  postMessage: (m: unknown) => void;
};

scope.onmessage = (e: MessageEvent) => {
  const text = (e.data as { text?: unknown } | null)?.text;
  if (typeof text !== "string") {
    scope.postMessage({ error: "failed" });
    return;
  }
  try {
    const parsed = parseMarkdown(text);
    scope.postMessage(parsed ? { rows: parsed.rows, tree: parsed.tree } : { error: "too-big" });
  } catch {
    scope.postMessage({ error: "failed" });
  }
};
