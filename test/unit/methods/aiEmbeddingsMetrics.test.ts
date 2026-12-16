import { getGeminiEmbedding } from "@nshiab/journalism-ai";
import { afterEach, expect, test, vi } from "vite-plus/test";
import SimpleDB from "../../../src/class/SimpleDB.ts";

vi.mock("@nshiab/journalism-ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@nshiab/journalism-ai")>()),
  getGeminiEmbedding: vi.fn(),
}));

afterEach(() => {
  vi.resetAllMocks();
});

const emptyTotals = {
  totalRows: 0,
  totalRequests: 0,
  totalResponses: 0,
  totalCacheHits: 0,
  totalInputTokens: 0,
  totalCost: 0,
  totalDurationMs: 0,
  missingInputTokens: 0,
  missingCost: 0,
  missingDurationMs: 0,
};

test("aiEmbeddings excludes cached usage and distinguishes missing measurements from zero", async () => {
  const model = "gemini-embedding-2";
  const responses = [
    { fromCache: true, promptTokenCount: 100, estimatedCost: 0.7, durationMs: 90 },
    { fromCache: false, promptTokenCount: 7, estimatedCost: 0.01, durationMs: 4 },
    { fromCache: false, promptTokenCount: 3, estimatedCost: null, durationMs: null },
    { fromCache: false, promptTokenCount: null, estimatedCost: null, durationMs: 2 },
    { fromCache: false, promptTokenCount: 0, estimatedCost: 0, durationMs: 0 },
  ];
  vi.mocked(getGeminiEmbedding).mockImplementation(async (input, options) => {
    const row = Number(input);
    const response = responses[row];
    if (!response.fromCache) await options?.beforeRequest?.();
    return { ...response, totalTokens: response.promptTokenCount, model, embedding: [row, 1] };
  });
  const metrics = {};
  const sdb = new SimpleDB();
  try {
    const table = sdb
      .newTable()
      .loadArray(responses.map((_, i) => ({ text: String(i) })))
      .aiEmbeddings("text", "vector", {
        embeddings: { provider: "gemini", vertex: true, model },
        concurrency: 3,
        metrics,
      });
    expect(getGeminiEmbedding).not.toHaveBeenCalled();
    expect(await table.getValues("vector")).toEqual(responses.map((_, i) => [i, 1]));
    expect(metrics).toEqual({
      totalRows: 5,
      totalRequests: 4,
      totalResponses: 4,
      totalCacheHits: 1,
      totalInputTokens: 10,
      totalCost: 0.01,
      totalDurationMs: 6,
      missingInputTokens: 1,
      missingCost: 2,
      missingDurationMs: 1,
    });
  } finally {
    await sdb.close();
  }
});

test("aiEmbeddings counts dispatch attempts across retries and never bills Ollama or preflight errors", async () => {
  const metrics = {};
  let attempts = 0;
  const sdb = new SimpleDB();
  try {
    const table = sdb
      .newTable()
      .loadArray([{ text: "transient" }, { text: null }, { text: "permanent" }]);
    await table
      .aiEmbeddings("text", "vector", {
        embeddings: {
          provider: "ollama",
          model: "test-retries",
          cache: false,
          ollama: {
            embeddingEndpoint: "http://retries.example",
            async embed({ input }: { input: string }) {
              attempts++;
              if (input === "permanent" || attempts === 1) throw new Error("unavailable");
              return { embeddings: [[1, 2]], total_duration: 1_500_000 };
            },
          },
        },
        retry: 1,
        errorColumn: "error",
        metrics,
      })
      .run();
    expect(await table.getValues("vector")).toEqual([[1, 2], null, null]);
    expect(await table.getValues("error")).toEqual([
      null,
      expect.stringMatching(/string/),
      "unavailable",
    ]);
    expect(attempts).toBe(4);
    expect(metrics).toEqual({
      ...emptyTotals,
      totalRows: 3,
      totalRequests: 4,
      totalResponses: 1,
      totalDurationMs: 1.5,
      missingInputTokens: 1,
    });
  } finally {
    await sdb.close();
  }
});

test("aiEmbeddings leaves unstarted rows out of metrics after a terminal error", async () => {
  const metrics = {};
  const sdb = new SimpleDB();
  try {
    const table = sdb.newTable().loadArray([{ path: "bad.pdf" }, { path: "never.txt" }]);
    await expect(
      table
        .aiEmbeddings("path", "vector", {
          embeddings: { provider: "ollama", model: "test-preflight" },
          file: true,
          metrics,
        })
        .run(),
    ).rejects.toThrow(/ollama.*pdf/i);
    expect(metrics).toEqual({ ...emptyTotals, totalRows: 1 });
  } finally {
    await sdb.close();
  }
});

test("aiEmbeddings accumulates across transfer batches and calls without changing the request cache", async () => {
  const metrics = {};
  const embed = vi.fn(async () => ({
    embeddings: [[1, 2]],
    total_duration: 2_000_000,
    prompt_eval_count: 3,
  }));
  const embeddings = {
    provider: "ollama",
    model: "test-batches",
    ollama: { embeddingEndpoint: "http://batches.example", embed },
  } as const;
  const sdb = new SimpleDB();
  try {
    const table = sdb.newTable().loadArray([{ text: "warm" }]);
    await table.aiEmbeddings("text", "vector", { embeddings }).run();
    await table.aiEmbeddings("text", "vector", { embeddings, metrics }).run();
    expect(metrics).toEqual({ ...emptyTotals, totalRows: 1, totalCacheHits: 1 });
    const rows = Array.from({ length: 1003 }, (_, i) => ({ text: `row-${i}` }));
    await sdb
      .newTable()
      .loadArray(rows)
      .aiEmbeddings("text", "vector", {
        embeddings: { ...embeddings, cache: false },
        concurrency: 4,
        metrics,
      })
      .run();
    expect(embed).toHaveBeenCalledTimes(1004);
    expect(metrics).toEqual({
      ...emptyTotals,
      totalRows: 1004,
      totalCacheHits: 1,
      totalRequests: 1003,
      totalResponses: 1003,
      totalInputTokens: 3009,
      totalDurationMs: 2006,
    });
  } finally {
    await sdb.close();
  }
});
