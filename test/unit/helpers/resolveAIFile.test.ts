import { expect, test } from "vite-plus/test";
import resolveAIFile, { validateAIFile } from "../../../src/helpers/resolveAIFile.ts";

test.each([
  ["./notes.TXT", "text"],
  ["archive/notes.md", "text"],
  ["report.v2.PDF", "pdf"],
  ["https://example.org/photo.JpeG?alt=.mp4#view", "image"],
  ["scan.TIFF", "image"],
  ["gs://bucket/interview.MP3#track", "audio"],
  ["interview.M4A", "audio"],
  ["speech.flac", "audio"],
  ["C:\\data\\recording.WAV", "audio"],
  ["clip.Mp4", "video"],
  ["recording.MOV", "video"],
  ["meeting.webm", "video"],
])("infers %s as %s with every automatic option", (path, type) => {
  for (const file of [true, {}, { type: "auto" }] as const) {
    expect(resolveAIFile(path, file)).toStrictEqual({ type });
  }
});

test("applies clip settings to video rows only", () => {
  const videoMetadata = { startOffset: "2s", endOffset: "5s", fps: 0.5 };
  for (const file of [{ videoMetadata }, { type: "auto", videoMetadata }] as const) {
    validateAIFile(file);
    expect(resolveAIFile("movie.mpeg", file)).toStrictEqual({ type: "video", videoMetadata });
    expect(resolveAIFile("report.pdf", file)).toStrictEqual({ type: "pdf" });
  }
});

test.each(["report", "report.zip", "https://example.org/download?file=notes.txt"])(
  "requires an explicit type for %s",
  (path) => {
    expect(() => resolveAIFile(path, true)).toThrow(/set file\.type explicitly/i);
    expect(resolveAIFile(path, { type: "text" })).toEqual({ type: "text" });
  },
);

test("checks configuration before row processing", () => {
  for (const file of [
    true,
    false,
    undefined,
    {},
    { type: "video", videoMetadata: { fps: 1 } },
  ] as const) {
    validateAIFile(file);
  }
  expect(() => validateAIFile({ type: "text", videoMetadata: {} })).toThrow(/videoMetadata/);
  expect(() => validateAIFile({ videoMetadata: { fps: 0 } })).not.toThrow();
  expect(() => validateAIFile({ videoMetadata: { fps: Infinity } })).toThrow(/fps/);
});
