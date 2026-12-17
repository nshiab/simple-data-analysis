import { expect, test } from "vite-plus/test";
import aiResultMetadata from "../../../src/helpers/aiResultMetadata.ts";

test("verbose logs separate original usage from the time spent reading a cached result", () => {
  const usage = { model: "example", promptTokenCount: 5, outputTokenCount: 3, totalTokens: 8 };
  const result = {
    ...usage,
    durationMs: 84,
    estimatedCost: 0.002,
    embedding: [101, 202],
    apiKey: "private",
    thoughts: "hidden",
  };
  expect(aiResultMetadata({ ...result, fromCache: false, cacheDurationMs: null })).toStrictEqual({
    ...usage,
    fromCache: false,
    durationMs: 84,
    estimatedCost: 0.002,
    cacheDurationMs: null,
  });
  expect(aiResultMetadata({ ...result, fromCache: true, cacheDurationMs: 0 })).toStrictEqual({
    ...usage,
    fromCache: true,
    originalDurationMs: 84,
    originalEstimatedCost: 0.002,
    cacheDurationMs: 0,
  });
});

test("keeps unknown usage distinct from zero and omits unavailable fields", () => {
  const result = {
    model: "example",
    fromCache: false,
    durationMs: 0,
    promptTokenCount: null,
    totalTokens: null,
  };
  expect(aiResultMetadata(result)).toStrictEqual(result);
});
