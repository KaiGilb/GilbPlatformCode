/**
 * The file-viewer unit: shows a file in the page safely: text and pictures in place; Markdown, SVG, PDF, Word, Excel and PowerPoint
 * each in a sealed, network-less frame; with zoom, find, paging, full window and download. The host gives it the file's bytes.
 */
import { FileView } from "./FileView";

export { FileView };
export default FileView;
export { FileViewHostContext, useFileViewHost, FILE_TOO_LARGE, FILE_EMPTY_BODY } from "./host";
export type { FileViewHost, ViewFile, FileFetchOutcome } from "./host";
export { MARKDOWN_FRAME_MAX_BYTES } from "./FileView";
export { AUTO_OPEN_BYTES, MAX_VIEW_BYTES, viewKind } from "./kind";
export type { ViewKind } from "./kind";
export { clearFileBytes } from "./fileBytesCache";
