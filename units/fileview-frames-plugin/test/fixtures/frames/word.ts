// Made-up Word viewer entry for the plugin tests: it uses silurus's real Word viewer, so the build has the real package inside it.
import { DocxScrollViewer } from "@silurus/ooxml/docx";

export function start(host: HTMLElement): unknown {
  return new DocxScrollViewer(host as never);
}
