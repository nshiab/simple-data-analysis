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
  totalRequests: 0,
  totalCacheHits: 0,
  totalRetries: 0,
  totalErrors: 0,
  totalFailures: 0,
  totalInputTokens: 0,
  totalOutputTokens: 0,
  totalCost: 0,
  totalUncachedCost: 0,
  totalDurationMs: 0,
};

test("aiEmbeddings includes cached usage in totals, separates fresh costs and skips missing measurements", async () => {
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
    if (!response.fromCache) {
      await options?.beforeRequest?.();
      // A retry within the Google SDK is still one SDA provider call.
      if (row === 1)
        await options?.scheduleRequest?.(async () => new Response(null, { status: 503 }));
      await options?.scheduleRequest?.(async () => new Response());
    }
    return {
      ...response,
      cacheDurationMs: response.fromCache ? 3 : null,
      totalTokens: response.promptTokenCount,
      model,
      embedding: [row, 1],
    };
  });
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const metrics = {};
  const sdb = new SimpleDB();
  try {
    const table = sdb
      .newTable()
      .loadArray(responses.map((_, i) => ({ text: String(i) })))
      .aiEmbeddings("text", "vector", {
        embeddings: { provider: "gemini", vertex: true, model },
        concurrency: 3,
        verbose: true,
        metrics,
      });
    expect(getGeminiEmbedding).not.toHaveBeenCalled();
    expect(await table.getValues("vector")).toEqual(responses.map((_, i) => [i, 1]));
    expect(log).toHaveBeenCalledWith({
      model,
      fromCache: true,
      dimensions: 2,
      durationMs: 90,
      cacheDurationMs: 3,
      estimatedCost: 0.7,
      promptTokenCount: 100,
      totalTokens: 100,
    });
    expect(metrics).toEqual({
      ...emptyTotals,
      totalRequests: 4,
      totalCacheHits: 1,
      totalInputTokens: 110,
      totalCost: 0.71,
      totalUncachedCost: 0.01,
      totalDurationMs: 96,
    });
  } finally {
    log.mockRestore();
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
            async embed({ input }) {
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
      totalRequests: 4,
      totalRetries: 2,
      // The invalid row fails twice without dispatching either attempt.
      totalErrors: 5,
      totalFailures: 2,
      totalDurationMs: 1.5,
    });
  } finally {
    await sdb.close();
  }
});

test("aiEmbeddings leaves unstarted rows out of metrics after a terminal error", async () => {
  const metrics = {};
  const sdb = new SimpleDB();
  try {
    const table = sdb.newTable().loadArray([{ path: "missing.pdf" }, { path: "never.txt" }]);
    await expect(
      table
        .aiEmbeddings("path", "vector", {
          embeddings: { provider: "ollama", model: "test-preflight" },
          file: true,
          metrics,
        })
        .run(),
    ).rejects.toThrow(/ENOENT.*missing\.pdf/);
    expect(metrics).toEqual({ ...emptyTotals, totalErrors: 1, totalFailures: 1 });
  } finally {
    await sdb.close();
  }
});

test("aiEmbeddings accumulates across transfer batches and calls without changing the request cache", async () => {
  const metrics = { totalRequests: 2, totalOutputTokens: 5 };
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
    await table
      .removeColumns("vector")
      .aiEmbeddings("text", "vector", { embeddings, metrics })
      .run();
    expect(embed).toHaveBeenCalledTimes(1);
    expect(metrics).toEqual({
      ...emptyTotals,
      totalRequests: 2,
      totalCacheHits: 1,
      totalInputTokens: 3,
      totalOutputTokens: 5,
      totalDurationMs: 2,
    });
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
      totalRequests: 1005,
      totalCacheHits: 1,
      totalInputTokens: 3012,
      totalOutputTokens: 5,
      totalDurationMs: 2008,
    });
  } finally {
    await sdb.close();
  }
});

test("aiEmbeddings adds retries to existing totals without replaying them from cache", async () => {
  const metrics = {
    totalRequests: 9,
    totalRetries: 3,
    totalErrors: 4,
    totalFailures: 1,
    totalInputTokens: 20,
  };
  let calls = 0;
  const embeddings = {
    provider: "ollama",
    model: "recover-on-third-call",
    ollama: {
      embeddingEndpoint: "http://recovery.example",
      async embed() {
        if (++calls < 3) throw new Error("temporary error");
        return { embeddings: [[1, 2]], prompt_eval_count: 7 };
      },
    },
  } as const;
  const sdb = new SimpleDB();
  try {
    const table = sdb.newTable().loadArray([{ text: "one section" }]);
    const queue = () => table.aiEmbeddings("text", "vector", { embeddings, metrics, retry: 2 });
    const queued = queue();
    expect(calls).toBe(0);
    expect(metrics.totalRequests).toBe(9);
    await queued.run();
    expect(metrics).toMatchObject({
      totalRequests: 12,
      totalRetries: 5,
      totalErrors: 6,
      totalFailures: 1,
      totalCacheHits: 0,
      totalInputTokens: 27,
    });
    table.removeColumns("vector");
    await queue().run();
    expect(calls).toBe(3);
    expect(metrics).toMatchObject({
      totalRequests: 12,
      totalRetries: 5,
      totalErrors: 6,
      totalFailures: 1,
      totalCacheHits: 1,
      totalInputTokens: 34,
    });
  } finally {
    await sdb.close();
  }
});

test("concurrent calls share totals and count SDK retries once per SDA attempt", async () => {
  const metrics = { totalRequests: 2, totalRetries: 1, totalErrors: 1, totalFailures: 0 };
  const ready = Promise.withResolvers<void>();
  const attempts = new Map<string, number>();
  vi.mocked(getGeminiEmbedding).mockImplementation(async (input, options) => {
    const attempt = (attempts.get(input) ?? 0) + 1;
    attempts.set(input, attempt);
    await options?.scheduleRequest?.(async () => new Response(null, { status: 503 }));
    if (attempts.size === 2) ready.resolve();
    await ready.promise;
    await options?.scheduleRequest?.(async () => new Response());
    if (input === "permanent" || attempt === 1) throw new Error("unavailable");
    return {
      model: "gemini-embedding-2",
      embedding: [1, 2],
      fromCache: false,
      cacheDurationMs: null,
      durationMs: 4,
      estimatedCost: 0.02,
      promptTokenCount: 8,
      totalTokens: 8,
    };
  });
  const run = async (text: string) => {
    const sdb = new SimpleDB();
    try {
      await sdb
        .newTable()
        .loadArray([{ text }])
        .aiEmbeddings("text", "vector", {
          embeddings: { provider: "gemini", model: "gemini-embedding-2", apiKey: "fake" },
          metrics,
          retry: 1,
          errorColumn: "error",
        })
        .run();
    } finally {
      await sdb.close();
    }
  };
  await Promise.all([run("permanent"), run("recovered")]);
  expect(metrics).toEqual({
    ...emptyTotals,
    totalRequests: 6,
    totalRetries: 3,
    totalErrors: 4,
    totalFailures: 1,
    totalDurationMs: 4,
    totalCost: 0.02,
    totalUncachedCost: 0.02,
    totalInputTokens: 8,
  });
});

test("a retry served from cache adds no provider request or retry", async () => {
  const metrics = {};
  const sdb = new SimpleDB();
  const model = "gemini-embedding-2";
  vi.mocked(getGeminiEmbedding)
    .mockImplementationOnce(async (_, options) => {
      await options?.scheduleRequest?.(async () => new Response());
      throw new Error("temporary error");
    })
    .mockResolvedValueOnce({
      model,
      fromCache: true,
      embedding: [1, 2],
      cacheDurationMs: 1,
      durationMs: 4,
      promptTokenCount: 7,
      totalTokens: 7,
      estimatedCost: 0.01,
    });
  try {
    await sdb
      .newTable()
      .loadArray([{ text: "cached during retry" }])
      .aiEmbeddings("text", "vector", {
        embeddings: { provider: "gemini", model, apiKey: "fake" },
        metrics,
        retry: 1,
      })
      .run();
    expect(metrics).toEqual({
      ...emptyTotals,
      totalRequests: 1,
      totalCacheHits: 1,
      totalErrors: 1,
      totalInputTokens: 7,
      totalCost: 0.01,
      totalDurationMs: 4,
    });
  } finally {
    await sdb.close();
  }
});

test("a cancelled SDK retry still counts the failed provider call that already started", async () => {
  const sdb = new SimpleDB();
  const metrics = {};
  const firstSend = Promise.withResolvers<void>();
  const retry = vi.fn(async () => new Response());
  vi.mocked(getGeminiEmbedding).mockImplementation(async (input, options) => {
    const schedule = options?.scheduleRequest;
    if (!schedule) throw new Error("Missing request scheduler");
    if (input === "temporary") {
      await schedule(async () => new Response(null, { status: 503 }));
      firstSend.resolve();
      // Let the other row stop the pool while the SDK waits to resend.
      await new Promise<void>((resolve) => setImmediate(resolve));
      await schedule(retry);
      throw new Error("Unexpected SDK retry");
    }
    await firstSend.promise;
    await schedule(async () => new Response(null, { status: 400 }));
    throw new Error("Invalid request");
  });
  try {
    await expect(
      sdb
        .newTable()
        .loadArray([{ text: "temporary" }, { text: "invalid" }])
        .aiEmbeddings("text", "vector", {
          embeddings: { provider: "gemini", model: "gemini-embedding-2", apiKey: "fake" },
          metrics,
          concurrency: 2,
        })
        .run(),
    ).rejects.toThrow("Invalid request");
    expect(retry).not.toHaveBeenCalled();
    expect(metrics).toEqual({ ...emptyTotals, totalRequests: 2, totalErrors: 2, totalFailures: 2 });
  } finally {
    await sdb.close();
  }
});
