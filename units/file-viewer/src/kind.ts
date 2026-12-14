/** Which viewer a stored file gets. One table, so every kind added later plugs in here. */
export type ViewKind = "text" | "markdown" | "image" | "svg" | "pdf" | "word" | "excel" | "powerpoint";

const TEXT_EXT = new Set([
  "txt", "log", "csv", "tsv", "json", "xml", "yaml", "yml", "ini", "conf", "toml", "sql", "css", "js", "ts", "tsx",
  "jsx", "py", "sh", "rb", "go", "rs", "java", "c", "h", "cpp", "html", "htm", "ics", "vcf", "srt", "ttl",
]);
const MARKDOWN_EXT = new Set(["md", "markdown"]);
const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "jfif", "gif", "webp", "bmp", "avif", "heic", "heif", "hif", "ico"]);

/** Our own picture MIME by extension; the file's own claim is never put on the blob. */
const IMAGE_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  jfif: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  avif: "image/avif",
  heic: "image/heic",
  heif: "image/heif",
  hif: "image/heif",
  ico: "image/x-icon",
};
const IMAGE_MEDIA_TO_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/pjpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/bmp": "bmp",
  "image/avif": "avif",
  "image/heic": "heic",
  "image/heic-sequence": "heic",
  "image/heif": "heif",
  "image/heif-sequence": "heif",
  "image/x-icon": "ico",
  "image/vnd.microsoft.icon": "ico",
};

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).trim().toLowerCase();
}

function baseMedia(mediaType: string): string {
  return (mediaType || "").split(";")[0]!.trim().toLowerCase();
}

const OFFICE_EXT: Record<string, ViewKind> = {
  svg: "svg", svgz: "svg", pdf: "pdf", docx: "word", xlsx: "excel", xlsm: "excel", xltx: "excel", pptx: "powerpoint", ppsx: "powerpoint", potx: "powerpoint",
};

function kindByExtension(ext: string): ViewKind | null {
  if (MARKDOWN_EXT.has(ext)) return "markdown";
  if (TEXT_EXT.has(ext)) return "text";
  if (IMAGE_EXT.has(ext)) return "image";
  return OFFICE_EXT[ext] ?? null;
}

function kindByMedia(media: string): ViewKind | null {
  if (media === "text/markdown") return "markdown";
  if (media === "image/svg+xml") return "svg";
  if (media === "text/rtf" || media === "application/rtf") return null;
  if (media.startsWith("text/") || media === "application/json" || media === "application/xml") return "text";
  if (media in IMAGE_MEDIA_TO_EXT) return "image";
  return media === "application/pdf" ? "pdf" : null;
}

/** The kind of viewer for a file, by the name's extension first, then by media type; null when none fits. */
export function viewKind(name: string, mediaType: string): ViewKind | null {
  const ext = extensionOf(name);
  return (ext ? kindByExtension(ext) : null) ?? kindByMedia(baseMedia(mediaType));
}

/** The picture MIME we put on the blob: from the name's extension, else from the media type. */
export function imageMime(name: string, mediaType: string): string | null {
  const ext = extensionOf(name);
  if (IMAGE_EXT.has(ext)) return IMAGE_MIME[ext] ?? null;
  const viaMedia = IMAGE_MEDIA_TO_EXT[baseMedia(mediaType)];
  return viaMedia ? IMAGE_MIME[viaMedia] ?? null : null;
}

/** The kinds that show today. */
export const SHOWN_NOW: ReadonlySet<ViewKind> = new Set<ViewKind>(["text", "markdown", "image", "svg", "pdf", "word", "excel", "powerpoint"]);

/** Above this a file is not fetched to show. */
export const MAX_VIEW_BYTES = 50 * 1024 * 1024;
/** Above this a file waits for the person to press Open. */
export const AUTO_OPEN_BYTES = 10 * 1024 * 1024;
