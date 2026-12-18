import { extname } from "node:path";

type FileType = "text" | "image" | "audio" | "video" | "pdf";
type VideoMetadata = { startOffset?: string; endOffset?: string; fps?: number };
type FileOptions = { type?: "auto" | FileType; videoMetadata?: VideoMetadata };

const extensions: Partial<Record<string, FileType>> = {
  ".txt": "text",
  ".md": "text",
  ".csv": "text",
  ".tsv": "text",
  ".json": "text",
  ".jsonl": "text",
  ".html": "text",
  ".xml": "text",
  ".log": "text",
  ".srt": "text",
  ".vtt": "text",
  ".jpg": "image",
  ".jpeg": "image",
  ".png": "image",
  ".webp": "image",
  ".gif": "image",
  ".bmp": "image",
  ".heic": "image",
  ".heif": "image",
  ".avif": "image",
  ".tif": "image",
  ".tiff": "image",
  ".svg": "image",
  ".mp3": "audio",
  ".wav": "audio",
  ".ogg": "audio",
  ".m4a": "audio",
  ".flac": "audio",
  ".aac": "audio",
  ".opus": "audio",
  ".mp4": "video",
  ".mpeg": "video",
  ".mpg": "video",
  ".mov": "video",
  ".webm": "video",
  ".mkv": "video",
  ".avi": "video",
  ".pdf": "pdf",
};
const fileTypes = new Set(["auto", ...Object.values(extensions)]);

/** Check method options once, even when there are no rows or errors are collected. */
export function validateAIFile(file: boolean | FileOptions | undefined): void {
  if (file === undefined || typeof file === "boolean") return;
  if (!file || typeof file !== "object" || Array.isArray(file)) {
    throw new Error("file must be a boolean or an object.");
  }
  if (file.type !== undefined && !fileTypes.has(file.type)) {
    throw new Error(`file.type must be one of ${[...fileTypes].join(", ")}.`);
  }
  if (file.videoMetadata === undefined) return;
  if (file.type !== undefined && file.type !== "auto" && file.type !== "video") {
    throw new Error('file.videoMetadata requires file.type to be "video", "auto" or omitted.');
  }
  const metadata = file.videoMetadata;
  if (
    !metadata ||
    typeof metadata !== "object" ||
    Array.isArray(metadata) ||
    (metadata.fps !== undefined && !Number.isFinite(metadata.fps)) ||
    (metadata.startOffset !== undefined && typeof metadata.startOffset !== "string") ||
    (metadata.endOffset !== undefined && typeof metadata.endOffset !== "string")
  ) {
    throw new Error("file.videoMetadata requires string offsets and a finite fps when provided.");
  }
}

export function isRemoteAIFile(path: string): boolean {
  return path.startsWith("gs://") || /^https?:\/\//i.test(path);
}

/** Resolve one row without reading the file or modifying the path sent to the provider. */
export default function resolveAIFile(
  path: string,
  file: true | FileOptions,
):
  | { type: Exclude<FileType, "video">; videoMetadata?: never }
  | { type: "video"; videoMetadata?: VideoMetadata } {
  const options = file === true ? {} : file;
  let type = options.type;
  if (type === undefined || type === "auto") {
    const pathname = isRemoteAIFile(path) ? new URL(path).pathname : path;
    type = extensions[extname(pathname).toLowerCase()];
    if (!type) {
      throw new Error(
        `Cannot infer the file type from ${JSON.stringify(pathname)}. Set file.type explicitly.`,
      );
    }
  }
  if (type === "video" && options.videoMetadata !== undefined) {
    return { type, videoMetadata: options.videoMetadata };
  }
  return { type };
}
