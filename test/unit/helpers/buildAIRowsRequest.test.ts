import { test, expect } from "vite-plus/test";

import buildAIRowsRequest from "../../../src/helpers/buildAIRowsRequest.ts";

test("builds a shared structured row request", () => {
  const request = buildAIRowsRequest(
    [{ city: "Montréal" }, { city: "Marrakech" }],
    ["city"],
    ["country", "continent"],
    "Classify each city.",
    {
      generation: {
        provider: "gemini",
        systemPrompt: "Use concise labels.",
      },
      extraInstructions: "Use English names.",
    },
  );

  expect(request.prompt).toContain('[\n  "Montréal",\n  "Marrakech"\n]');
  expect(request.prompt).toContain("Use English names.");
  expect(request.systemPrompt).toContain("Use concise labels.");
  expect(request.systemPrompt).toContain(
    "exactly 2 objects, one per input value, in the same order",
  );
  expect((request.schemaJson as { items: { required: string[] } }).items.required).toEqual([
    "country",
    "continent",
  ]);
});

test("uses the caller's prompt for a file without row context", () => {
  const request = buildAIRowsRequest([{ path: "video.mp4" }], [], ["summary"], "Summarize this.", {
    hasAttachment: true,
  });

  expect(request.prompt).toBe("Summarize this.");
  expect(request.systemPrompt).toBe(
    "Use the attached file to answer. Return a JSON array containing exactly one object.",
  );
});

test("labels accompanying text as row context for an attachment", () => {
  const request = buildAIRowsRequest(
    [{ path: "video.mp4", title: "Council vote" }],
    ["title"],
    ["summary"],
    "Summarize this.",
    { hasAttachment: true },
  );

  expect(request.prompt).toBe(
    'Summarize this.\n\nRow context:\n[\n  {\n    "title": "Council vote"\n  }\n]',
  );
  expect(request.systemPrompt).toBe(
    "Use the attached file and the row context to answer. Return a JSON array containing exactly one object.",
  );
});

test("labels multiple text columns as input rows", () => {
  const request = buildAIRowsRequest(
    [{ title: "Council vote", year: 2026 }],
    ["title", "year"],
    ["summary"],
    "Summarize this.",
    {},
  );

  expect(request.prompt).toBe(
    'Summarize this.\n\nInput rows:\n[\n  {\n    "title": "Council vote",\n    "year": 2026\n  }\n]',
  );
  expect(request.systemPrompt).toBe("Return a JSON array containing exactly one object.");
});
