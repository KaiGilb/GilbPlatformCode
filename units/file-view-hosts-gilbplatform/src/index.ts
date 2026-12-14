/**
 * The file-view-hosts-gilbplatform unit: the file viewer's host for GilbPlatform vaults. It reads a file's bytes from the vault that holds it
 * (signed, bounded, every failure named), saves it to disk, and words each outcome.
 */
export { gilbPlatformFileViewHost } from "./host";
export { downloadFileOutcome, FILE_RESOURCE_URL } from "./readFile";
export { fileFetchMessage } from "./fetchMessage";
export { downloadFileToDisk } from "./saveFile";
