import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { inspect } from "node:util";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { askGemini, askOllama, getGeminiEmbedding } from "@nshiab/journalism-ai";
import { downloadFromBucket, getSheetData, pushToSheet, toBucket } from "@nshiab/journalism-google";
import { SimpleDB } from "../../../src/index.ts";

vi.mock("@nshiab/journalism-ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@nshiab/journalism-ai")>()),
  askGemini: vi.fn(),
  askOllama: vi.fn(),
  getGeminiEmbedding: vi.fn(),
}));

vi.mock("@nshiab/journalism-google", () => ({
  downloadFromBucket: vi.fn(),
  getSheetData: vi.fn(),
  pushToSheet: vi.fn(),
  toBucket: vi.fn(),
}));

const accountFile = "./fake-file-service-account.json";
const account = { email: "inline-account@example.invalid", privateKey: "fake-inline-private-key" };
const defaultCredentialFile = "./fake-default-service-account.json";
const sheetUrl = "https://docs.google.com/spreadsheets/d/example/edit#gid=0";
const vertex = {
  provider: "gemini",
  vertex: true,
  model: "mock-model",
  project: "project",
  location: "location",
} as const;

type Credentials = NonNullable<Parameters<typeof askGemini>[1]>["credentials"];

function generationResult(response: unknown) {
  return {
    response,
    fromCache: false,
    cacheDurationMs: null,
    prompt: "",
    systemPrompt: null,
    webSearch: false,
    thinkingLevel: null,
    safetyEnabled: true,
    files: [],
    promptTokenCount: 1,
    outputTokenCount: 1,
    totalTokens: 2,
    tokensPerSecond: 1,
    estimatedCost: null,
    durationMs: 1,
    model: "mock-model",
    thoughts: null,
    thoughtsTokenCount: 0,
  };
}

function accountLabel(credentials: Credentials): "file" | "inline" | "default" {
  const selected = typeof credentials === "object" ? credentials.email : credentials;
  if (selected === accountFile) return "file";
  return selected === account.email ? "inline" : "default";
}

function mockEmbeddings(): void {
  vi.mocked(getGeminiEmbedding).mockImplementation(async (text, options) => {
    await options?.beforeRequest?.();
    await options?.scheduleRequest?.(async () => new Response());
    const label = accountLabel(options?.credentials);
    const closer = label === "file" ? "first" : label === "inline" ? "second" : "third";
    return {
      embedding: text === "query" || text === closer ? [1, 0] : [0, 1],
      model: "mock-model",
      fromCache: false,
      cacheDurationMs: null,
      durationMs: 1,
      promptTokenCount: 1,
      totalTokens: 1,
      estimatedCost: null,
    };
  });
}

function expectNoCredentials(value: unknown): void {
  const printed = inspect(value, { depth: null });
  for (const secret of [accountFile, account.email, account.privateKey]) {
    expect(printed).not.toContain(secret);
  }
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(askOllama).mockRejectedValue(new Error("Unexpected Ollama request"));
  vi.stubEnv("GOOGLE_APPLICATION_CREDENTIALS", defaultCredentialFile);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

test("snapshots credentials for queued Sheets and Bucket loads and keeps them out of metadata", async () => {
  vi.mocked(getSheetData).mockResolvedValue([{ source: "sheet" }]);
  vi.mocked(downloadFromBucket).mockImplementation(async (_source, destination) => {
    await writeFile(destination, JSON.stringify([{ source: "bucket" }]));
  });
  const logs = vi.spyOn(console, "log").mockImplementation(() => {});
  const sdb = new SimpleDB({ logSQL: true });
  try {
    const credentials = { ...account };
    const fromSheet = sdb.newTable("sheet").loadSheet(sheetUrl, {
      credentials,
      skip: 2,
      apiEmailEnvVar: "CUSTOM_GOOGLE_EMAIL",
      apiKeyEnvVar: "CUSTOM_GOOGLE_KEY",
    });
    const bucketOptions = { credentials: accountFile, project: "project", bucket: "bucket" };
    const fromBucket = sdb.newTable("bucket").loadBucket("remote.json", bucketOptions);
    expect(getSheetData).not.toHaveBeenCalled();
    expect(downloadFromBucket).not.toHaveBeenCalled();
    expectNoCredentials([...fromSheet.pendingOps, ...fromBucket.pendingOps]);
    credentials.privateKey = "mutated-key";
    bucketOptions.credentials = "./mutated-file.json";

    expect(await fromSheet.getData()).toEqual([{ source: "sheet" }]);
    expect(await fromBucket.getData()).toEqual([{ source: "bucket" }]);
    expect(getSheetData).toHaveBeenCalledWith(sheetUrl, {
      credentials: account,
      skip: 2,
      apiEmail: "CUSTOM_GOOGLE_EMAIL",
      apiKey: "CUSTOM_GOOGLE_KEY",
    });
    expect(downloadFromBucket).toHaveBeenCalledWith("remote.json", expect.any(String), {
      credentials: accountFile,
      project: "project",
      bucket: "bucket",
    });
    expectNoCredentials(logs.mock.calls);
    expect(process.env.GOOGLE_APPLICATION_CREDENTIALS).toBe(defaultCredentialFile);
  } finally {
    await sdb.close();
  }
});

test("forwards distinct Google export credentials and leaves authentication defaults intact", async () => {
  vi.mocked(pushToSheet).mockResolvedValue(undefined);
  vi.mocked(toBucket).mockResolvedValue("gs://example/result.json");
  vi.mocked(getSheetData).mockResolvedValue([{ id: "1" }]);
  vi.mocked(downloadFromBucket).mockImplementation(async (_source, destination) => {
    await writeFile(destination, JSON.stringify([{ id: 1 }]));
  });

  const sdb = new SimpleDB();
  try {
    const sheetTable = sdb.newTable("sheet_export").loadArray([{ id: 1 }]);
    const bucketTable = sdb.newTable("bucket_export").loadArray([{ id: 2 }]);
    const credentials = { ...account };
    const sheetExport = sheetTable.toSheet(sheetUrl, { credentials: accountFile });
    const bucketExport = bucketTable.toBucket("result.json", { credentials });
    credentials.email = "mutated@example.invalid";
    await Promise.all([sheetExport, bucketExport]);

    await sheetTable.toSheet(sheetUrl);
    await bucketTable.toBucket("result.json");
    await sheetTable.loadSheet(sheetUrl).run();
    await bucketTable.loadBucket("remote.json").run();
    expect(vi.mocked(pushToSheet).mock.calls.map(([, , options]) => options?.credentials)).toEqual([
      accountFile,
      undefined,
    ]);
    expect(vi.mocked(toBucket).mock.calls.map(([, , options]) => options?.credentials)).toEqual([
      account,
      undefined,
    ]);
    expect(vi.mocked(getSheetData).mock.calls[0][1]?.credentials).toBeUndefined();
    expect(vi.mocked(downloadFromBucket).mock.calls[0][2]?.credentials).toBeUndefined();
    expect(process.env.GOOGLE_APPLICATION_CREDENTIALS).toBe(defaultCredentialFile);
  } finally {
    await sdb.close();
  }
});

test("bypasses row caching for explicit Vertex credentials and preserves pacing and Gemini API keys", async () => {
  vi.stubEnv("AI_PROVIDER", "ollama");
  vi.stubEnv("AI_KEY", "fake-environment-api-key");
  vi.mocked(askGemini).mockImplementation(async (_prompt, options) => {
    await options?.beforeRequest?.();
    await options?.scheduleRequest?.(() => Promise.resolve(new Response()));
    const rows = [{ label: accountLabel(options?.credentials) }];
    return generationResult(options?.processResponse ? await options.processResponse(rows) : rows);
  });

  const logs = vi.spyOn(console, "log").mockImplementation(() => {});
  const details = vi.spyOn(console, "dir").mockImplementation(() => {});
  const sdb = new SimpleDB({ logSQL: true });
  try {
    for (const credentials of [accountFile, account]) {
      const table = sdb
        .newTable()
        .loadArray([{ text: "same prompt input" }])
        .aiRowByRow("text", "label", "Return the label.", {
          generation: {
            credentials,
            model: "mock-model",
            project: "project",
            location: "location",
          },
          rateLimitPerMinute: 600,
          verbose: true,
        });
      expectNoCredentials(table.pendingOps);
      expect(await table.getValues("label")).toEqual([accountLabel(credentials)]);
    }

    const calls = vi.mocked(askGemini).mock.calls;
    expect(calls.map(([, options]) => options?.credentials)).toEqual([accountFile, account]);
    expect(calls.map(([, options]) => options?.cache)).toEqual([false, false]);
    expect(calls.every(([, options]) => typeof options?.scheduleRequest === "function")).toBe(true);
    expect(existsSync(".journalism-cache")).toBe(false);
    expectNoCredentials([logs.mock.calls, details.mock.calls]);

    // Exercise the real Journalism AI cache for API-key requests, with a fake HTTP response.
    const ai =
      await vi.importActual<typeof import("@nshiab/journalism-ai")>("@nshiab/journalism-ai");
    vi.mocked(askGemini).mockImplementation(ai.askGemini);
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json({
        candidates: [{ content: { parts: [{ text: '[{"label":"default"}]' }] } }],
      }),
    );
    for (let run = 0; run < 2; run++) {
      const labels = await sdb
        .newTable()
        .loadArray([{ text: "same prompt input" }])
        .aiRowByRow("text", "label", "Return the label.", {
          generation: { provider: "gemini", apiKey: "fake-explicit-api-key", model: "mock-model" },
        })
        .getValues("label");
      expect(labels).toEqual(["default"]);
    }
    expect(calls).toHaveLength(4);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(calls[2][1]?.apiKey).toBe("fake-explicit-api-key");
    expect(calls[2][1]?.credentials).toBeUndefined();
    expect(existsSync(".journalism-cache")).toBe(true);
    expect(process.env.GOOGLE_APPLICATION_CREDENTIALS).toBe(defaultCredentialFile);
    expect(process.env.AI_KEY).toBe("fake-environment-api-key");
    expect(process.env.AI_PROVIDER).toBe("ollama");
  } finally {
    await sdb.close();
  }
});

test("passes credentials from queued aiQuery, aiEmbeddings, and aiVectorSimilarity to the providers", async () => {
  vi.mocked(askGemini).mockResolvedValue(
    generationResult({
      query: 'CREATE OR REPLACE TABLE "queried" AS SELECT 1 AS id',
    }),
  );
  mockEmbeddings();
  const sdb = new SimpleDB();
  try {
    const source = sdb.newTable("source").loadArray([
      { id: 1, text: "first" },
      { id: 2, text: "second" },
    ]);
    const queried = source.aiQuery("Return one id.", {
      generation: { ...vertex, credentials: accountFile },
      outputTable: "queried",
    });
    const credentials = { ...account };
    source.aiEmbeddings("text", "vectors", {
      embeddings: { ...vertex, credentials },
      rateLimitPerMinute: 60_000,
    });
    const results = source.aiVectorSimilarity("query", "vectors", 1, {
      embeddings: { ...vertex, credentials: accountFile },
      outputTable: "results",
    });
    expect(askGemini).not.toHaveBeenCalled();
    expect(getGeminiEmbedding).not.toHaveBeenCalled();
    expectNoCredentials([...source.pendingOps, ...queried.pendingOps, ...results.pendingOps]);
    credentials.email = "mutated@example.invalid";

    expect(await queried.getValues("id")).toEqual([1]);
    expect(await results.getValues("id")).toEqual([2]);
    expect(vi.mocked(askGemini).mock.calls[0][1]?.credentials).toBe(accountFile);
    const calls = vi.mocked(getGeminiEmbedding).mock.calls;
    expect(calls.map(([text, options]) => [text, options?.credentials])).toEqual([
      ["first", account],
      ["second", account],
      ["query", accountFile],
    ]);
    expect(typeof calls[0][1]?.scheduleRequest).toBe("function");
  } finally {
    await sdb.close();
  }
});

test("credentialed file embeddings allow direct search without exposing or re-embedding paths", async () => {
  mockEmbeddings();
  const sdb = new SimpleDB();
  try {
    const embeddings = { ...vertex, credentials: account };
    const table = sdb.newTable().loadArray([{ id: 1, path: "notes.txt" }]);
    await table.aiEmbeddings("path", "path_embeddings", { file: true, embeddings }).run();
    await expect(
      table
        .aiEmbeddings("path", "PATH_EMBEDDINGS", {
          file: true,
          embeddings: { ...vertex, credentials: accountFile },
        })
        .run(),
    ).rejects.toThrow(/aiEmbeddings\(\).*"PATH_EMBEDDINGS".*removeColumns/);
    expect(getGeminiEmbedding).toHaveBeenCalledTimes(1);
    expect(await sdb.getTableNames()).not.toContain("__sda_embedding_column_metadata");
    expect(
      await table
        .hybridSearch("query", "id", "path", 1, {
          embeddingColumn: "path_embeddings",
          bm25: false,
          embeddings,
        })
        .getValues("id"),
    ).toEqual([1]);
    expect(
      await table.aiVectorSimilarity("query", "path_embeddings", 1, { embeddings }).getValues("id"),
    ).toEqual([1]);
    expect(vi.mocked(getGeminiEmbedding).mock.calls.map(([input]) => input)).toEqual([
      "notes.txt",
      "query",
      "query",
    ]);
  } finally {
    await sdb.close();
  }
});

test("hybrid search only embeds the query when switching service accounts", async () => {
  mockEmbeddings();
  const sdb = new SimpleDB({ logSQL: true });
  const logs = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    const source = sdb.newTable("hybrid_input").loadArray(
      [
        { id: 1, text: "first", text_embeddings: [0, 1] },
        { id: 2, text: "second", text_embeddings: [0, 1] },
        { id: 3, text: "third", text_embeddings: [1, 0] },
      ],
      { columnTypes: { text_embeddings: "FLOAT[2]" } },
    );
    for (const [credentials, id] of [
      [accountFile, 1],
      [account, 2],
      [undefined, 3],
    ] as const) {
      const results = source.hybridSearch("query", "id", "text", 1, {
        outputTable: `results_${id}`,
        embeddingColumn: "text_embeddings",
        embeddings: { ...vertex, credentials },
        bm25: false,
      });
      expectNoCredentials(results.pendingOps);
      expect(await results.getValues("id")).toEqual([3]);
    }
    expect(
      vi
        .mocked(getGeminiEmbedding)
        .mock.calls.map(([input, options]) => [input, options?.credentials]),
    ).toEqual([
      ["query", accountFile],
      ["query", account],
      ["query", undefined],
    ]);
    expect(existsSync(".sda-cache")).toBe(false);
    expectNoCredentials(logs.mock.calls);
    expect(await sdb.getTableNames()).not.toContain("__sda_embedding_column_metadata");
  } finally {
    await sdb.close();
  }
});

test("runs concurrent RAG requests on one table with separate retrieval and generation accounts", async () => {
  mockEmbeddings();
  vi.mocked(askGemini).mockImplementation((prompt, options) => {
    const retrieved = /text:\n\n(\w+)/.exec(prompt)?.[1];
    return Promise.resolve(generationResult(`${retrieved}:${accountLabel(options?.credentials)}`));
  });
  const sdb = new SimpleDB();
  try {
    const source = sdb.newTable("rag_input").loadArray([
      { id: 1, text: "first" },
      { id: 2, text: "second" },
    ]);
    await source
      .aiEmbeddings("text", "first_vector", { embeddings: { ...vertex, credentials: accountFile } })
      .aiEmbeddings("text", "second_vector", { embeddings: { ...vertex, credentials: account } })
      .run();
    const inlineGeneration = { ...account };
    const first = source.aiRAG("query", "id", "text", 1, {
      embeddingColumn: "first_vector",
      generation: { ...vertex, credentials: inlineGeneration },
      embeddings: { ...vertex, credentials: accountFile },
      bm25: false,
    });
    const second = source.aiRAG("query", "id", "text", 1, {
      embeddingColumn: "second_vector",
      generation: { ...vertex, credentials: accountFile },
      embeddings: { ...vertex, credentials: account },
      bm25: false,
    });
    inlineGeneration.email = "mutated@example.invalid";

    expect(await Promise.all([first, second])).toEqual(["first:inline", "second:file"]);
    expect(vi.mocked(askGemini).mock.calls.map(([, options]) => options?.credentials)).toEqual(
      expect.arrayContaining([account, accountFile]),
    );
    expect(process.env.GOOGLE_APPLICATION_CREDENTIALS).toBe(defaultCredentialFile);
  } finally {
    await sdb.close();
  }
});

test("cleans up a RAG result handle when the embedding provider fails before creating it", async () => {
  vi.mocked(getGeminiEmbedding).mockRejectedValueOnce(new Error("mock embedding failure"));
  const sdb = new SimpleDB();
  try {
    const source = sdb
      .newTable("rag_source")
      .loadArray([{ id: 1, text: "first", vector: [1, 0] }], {
        columnTypes: { vector: "FLOAT[2]" },
      });
    await expect(
      source.aiRAG("query", "id", "text", 1, {
        embeddingColumn: "vector",
        embeddings: { ...vertex, credentials: account },
        bm25: false,
      }),
    ).rejects.toThrow("mock embedding failure");

    expect(sdb.getTables().map(({ name }) => name)).toEqual(["rag_source"]);
    expect(await sdb.getTableNames()).not.toContainEqual(
      expect.stringMatching(/^_sda_rag_search_results_/),
    );
    expect(askGemini).not.toHaveBeenCalled();
    expect(getGeminiEmbedding).toHaveBeenCalledTimes(1);
  } finally {
    await sdb.close();
  }
});
