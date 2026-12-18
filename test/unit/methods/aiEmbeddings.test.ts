import { test, expect } from "vite-plus/test";
// Ollama's default client captures fetch on import. Load it before the Gemini tests stub fetch.
import "ollama";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { rm } from "node:fs/promises";
import { afterEach, vi } from "vite-plus/test";
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

import createAIEnrichmentFixture from "../helpers/createAIEnrichmentFixture.ts";
import delayVertexAuthentication from "../helpers/delayVertexAuthentication.ts";
import { assertRejects } from "../../helpers/assertions.ts";
import SimpleDB from "../../../src/class/SimpleDB.ts";
import type SimpleTable from "../../../src/class/SimpleTable.ts";
import { existsSync, rmSync } from "node:fs";
import { FakeOllamaEmbeddingClient } from "../helpers/fakeEmbeddingClients.ts";
import {
  geminiEmbeddingOptions,
  hasGoogleEmbeddingCredentials,
} from "../helpers/realEmbeddingOptions.ts";

async function cacheIndexedEmbeddings(
  table: SimpleTable,
  client: FakeOllamaEmbeddingClient,
  metrics: { totalRequests?: number },
): Promise<void> {
  await table.cache(async () => {
    table.loadArray([
      { id: "a", text: "alpha" },
      { id: "b", text: "beta" },
    ]);
    await table
      .aiEmbeddings("text", "text_embeddings", {
        embeddings: {
          provider: "ollama",
          model: "cache-index-model",
          ollama: client,
          cache: false,
        },
        metrics,
        createIndex: true,
      })
      .createFtsIndex("id", "text")
      .run();
  });
}

for (const provider of ["gemini", "ollama"] as const) {
  for (const flags of [
    {},
    { verbose: true },
    { logProgress: true },
    { verbose: true, logProgress: true },
  ]) {
    const { verbose = false, logProgress = false } = flags;
    test(`aiEmbeddings ${provider} retries, cache hits and failures (verbose=${verbose}, logProgress=${logProgress})`, async () => {
      const sdb = new SimpleDB();
      const model = provider === "gemini" ? "gemini-embedding-2" : "logging-test";
      const vector = [31415, 27182];
      // Return an invalid vector once, succeed on retry, then fail all remaining attempts.
      let attempts = 0;
      const embed = () => (++attempts === 2 ? vector : []);
      const text = `private input ${verbose} ${logProgress}`;
      const table = sdb.newTable().loadArray([{ text }, { text }, { text: "permanent failure" }]);
      const metrics = {};
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      vi.stubGlobal("fetch", async () =>
        Response.json({
          embedding: { values: embed() },
          usageMetadata: { promptTokenCount: 10, totalTokenCount: 10 },
        }),
      );
      try {
        const returned = table.aiEmbeddings("text", "vector", {
          ...flags,
          retry: 1,
          errorColumn: "error",
          metrics,
          embeddings:
            provider === "gemini"
              ? { provider, model, vertex: true, apiKey: "secret-key" }
              : {
                  provider,
                  model,
                  ollama: {
                    embeddingEndpoint: "http://logging.local:11434",
                    embed: async () => ({ embeddings: [embed()], prompt_eval_count: 10 }),
                  },
                },
        });
        expect(returned).toBe(table);
        expect(attempts).toBe(0);
        expect(await returned.getValues("vector")).toEqual([vector, vector, null]);
        expect(await table.getValues("error")).toEqual([null, null, expect.any(String)]);
        expect(attempts).toBe(4);
        expect(metrics).toMatchObject({
          totalRequests: 4,
          totalCacheHits: 1,
          totalRetries: 2,
          totalErrors: 3,
          totalFailures: 1,
        });
        const messages = log.mock.calls.filter(([value]) => typeof value === "string");
        expect(messages).toEqual(
          logProgress ? [1, 2, 3].map((i) => [`Processed ${i} of 3 requests.`]) : [],
        );
        const results = log.mock.calls.filter(([value]) => typeof value !== "string");
        expect(results).toHaveLength(verbose ? 2 : 0);
        if (verbose) {
          const measurement: unknown = expect.any(Number);
          const usage = {
            model,
            dimensions: 2,
            promptTokenCount: 10,
            totalTokens: 10,
            durationMs: measurement,
            ...(provider === "gemini" && { estimatedCost: measurement }),
          };
          const fresh = results[0][0] as Record<string, unknown>;
          expect(fresh).toMatchObject({ ...usage, fromCache: false, cacheDurationMs: null });
          expect(results[1][0]).toMatchObject({
            ...fresh,
            fromCache: true,
            cacheDurationMs: measurement,
          });
        }
        expect(JSON.stringify(log.mock.calls)).not.toMatch(/private input|secret-key|31415,27182/);
      } finally {
        vi.unstubAllGlobals();
        await sdb.close();
      }
    });
  }
}

test("aiEmbeddings never overwrites a compatible vector, even on a cache hit or a model change", async () => {
  const sdb = new SimpleDB();
  const client = new FakeOllamaEmbeddingClient("http://indexed.local:11434", [1, 0]);
  const embeddings = {
    provider: "ollama",
    model: "model-a",
    ollama: client,
  } as const;
  try {
    const table = sdb.newTable("indexed_embeddings").loadArray([{ text: "alpha", other: "beta" }]);
    await table.aiEmbeddings("text", "vector", { embeddings, createIndex: true }).run();
    expect(client.requests).toBe(1);
    const indexes = () =>
      sdb.customQuery(
        "SELECT index_name FROM duckdb_indexes() WHERE table_name = 'indexed_embeddings'",
        { returnData: true },
      );
    const originalIndexes = await indexes();
    expect(originalIndexes).toHaveLength(1);

    for (const [input, settings] of [
      ["text", embeddings],
      ["text", { ...embeddings, contextWindow: 8192 }],
      ["text", { ...embeddings, model: "model-b" }],
      ["other", embeddings],
    ] as const) {
      const metrics = {};
      await expect(
        table
          .aiEmbeddings(input, "VECTOR", {
            embeddings: settings,
            metrics,
            retry: 2,
            errorColumn: "error",
            createIndex: true,
          })
          .run(),
      ).rejects.toThrow(/aiEmbeddings\(\).*"VECTOR".*removeColumns\(\)/);
      expect(metrics).toEqual({});
    }
    expect(client.requests).toBe(1);
    expect(await sdb.getTableNames()).not.toContain("__sda_embedding_column_metadata");
    expect(await indexes()).toEqual(originalIndexes);
    expect(table.indexes).toMatchObject([{ kind: "vss", column: "vector" }]);
    expect(await table.getData()).toEqual([{ text: "alpha", other: "beta", vector: [1, 0] }]);
  } finally {
    await sdb.close();
  }
});

test("aiEmbeddings checks both output names against the current schema before dispatch", async () => {
  const sdb = new SimpleDB();
  const client = new FakeOllamaEmbeddingClient("http://names.local:11434", [1, 0]);
  const embeddings = { provider: "ollama", model: "names", ollama: client, cache: false } as const;
  try {
    const table = sdb
      .newTable("names")
      .loadArray([{ text: "alpha", external: [9, 9] }], { columnTypes: { external: "FLOAT[2]" } })
      .addColumn("error", "varchar", "'earlier failure'");
    for (const [column, errorColumn, message] of [
      ["vector", "ERROR", /"ERROR".*removeColumns/],
      ["external", "failure", /"external".*removeColumns/],
      ["text", "failure", /"text".*removeColumns/],
      ["vector", "VECTOR", /"vector".*"VECTOR".*distinct/],
    ] as const) {
      await expect(
        table.aiEmbeddings("text", column, { embeddings, retry: 2, errorColumn }).run(),
      ).rejects.toThrow(message);
    }
    expect(client.requests).toBe(0);
    expect(await table.getData()).toEqual([
      { text: "alpha", external: [9, 9], error: "earlier failure" },
    ]);
    expect(await sdb.getTableNames()).not.toContain("__sda_embedding_column_metadata");
    await table.aiEmbeddings("text", "É", { embeddings, errorColumn: "é" }).run();
    expect(await table.getValues("É")).toEqual([[1, 0]]);
    expect(await table.getValues("é")).toEqual([null]);
  } finally {
    await sdb.close();
  }
});

for (const cache of [false, true]) {
  test(`aiEmbeddings refreshes changed text with cache=${cache}`, async () => {
    const directory = mkdtempSync(tmpdir() + "/" + "sda-test-");
    const originalDirectory = process.cwd();
    const sdb = new SimpleDB();
    try {
      process.chdir(directory);
      const table = sdb.newTable("refresh_text");
      const inputs: string[] = [];
      const client = {
        embeddingEndpoint: "http://refresh.local:11434",
        embed: (request: { input: unknown }) => {
          const text = String(request.input);
          inputs.push(text);
          return Promise.resolve({
            embeddings: [text === "changed" ? [0, 1] : [1, 0]],
          });
        },
      };
      const options = {
        embeddings: {
          provider: "ollama" as const,
          model: "refresh-model",
          ollama: client,
          cache,
        },
      };
      await table
        .loadArray([{ text: "alpha" }, { text: "beta" }])
        .aiEmbeddings("text", "vec", { ...options, createIndex: true })
        .run();
      expect(table.indexes).toMatchObject([{ kind: "vss", options: { efSearch: 512 } }]);
      expect(inputs).toEqual(["alpha", "beta"]);
      await table.replace("text", { alpha: "changed" }).run();
      inputs.length = 0;
      await table.removeColumns("vec").aiEmbeddings("text", "vec", options).run();
      expect(inputs).toEqual(cache ? ["changed"] : ["changed", "beta"]);
      expect(await table.getValues("vec")).toEqual([
        [0, 1],
        [1, 0],
      ]);
      expect(table.indexes.filter(({ kind }) => kind === "vss")).toEqual([]);
      inputs.length = 0;
      await table
        .removeColumns("vec")
        .aiEmbeddings("text", "vec", { ...options, createIndex: true })
        .run();
      expect(inputs).toEqual(cache ? [] : ["changed", "beta"]);
      expect(table.indexes.filter(({ kind }) => kind === "vss").length).toEqual(1);
    } finally {
      await sdb.close();
      process.chdir(originalDirectory);
      await rm(directory, { recursive: true });
    }
  });
}

test("aiEmbeddings preserves geometry columns when generating and refreshing", async () => {
  const sdb = new SimpleDB();
  try {
    const table = sdb.newTable("geometry_embeddings");
    const geometry = { type: "Point", coordinates: [-73.5, 45.5] };
    await table
      .loadArray([{ text: "alpha", geometry }], {
        columnTypes: { geometry: "GEOMETRY('EPSG:4326')" },
      })
      .run();
    const client = new FakeOllamaEmbeddingClient("http://geometry.local:11434", [1, 0]);
    for (let i = 0; i < 2; i++) {
      if (i === 1) table.removeColumns("vec");
      await table
        .aiEmbeddings("text", "vec", {
          embeddings: {
            provider: "ollama",
            model: "geometry-model",
            ollama: client,
            cache: false,
          },
        })
        .run();
      expect((await table.getTypes()).geometry).toEqual("GEOMETRY('EPSG:4326')");
      expect(
        await sdb.customQuery(`SELECT ST_AsText(geometry) AS wkt FROM "${table.name}"`, {
          returnData: true,
        }),
      ).toEqual([{ wkt: "POINT (-73.5 45.5)" }]);
    }
    expect(client.requests).toEqual(2);
  } finally {
    await sdb.close();
  }
});

test("aiEmbeddings recreates removed vectors and the physical index after reopening", async () => {
  const file = "vectors.db";
  const first = new SimpleDB({ file });
  const firstClient = new FakeOllamaEmbeddingClient("http://reopened.local:11434", [1, 0]);
  try {
    await first
      .newTable("persistent_embeddings")
      .loadArray([{ text: "alpha" }])
      .aiEmbeddings("text", "vec", {
        embeddings: { provider: "ollama", model: "model-a", ollama: firstClient, cache: false },
        createIndex: true,
      })
      .run();
  } finally {
    await first.close();
  }

  const sdb = new SimpleDB({ file });
  const secondClient = new FakeOllamaEmbeddingClient("http://reopened.local:11434", [0, 1, 0]);
  const embeddings = {
    provider: "ollama",
    model: "model-b",
    ollama: secondClient,
    cache: false,
  } as const;
  try {
    const table = await sdb.getTable("persistent_embeddings");
    await expect(table.aiEmbeddings("text", "VEC", { embeddings }).run()).rejects.toThrow(
      /"VEC".*removeColumns/,
    );
    expect(secondClient.requests).toBe(0);
    await table
      .removeColumns("vec")
      .aiEmbeddings("text", "VEC", { embeddings, createIndex: true })
      .run();
    expect(await table.getValues("VEC")).toEqual([[0, 1, 0]]);
    expect(table.indexes).toMatchObject([{ kind: "vss", column: "VEC" }]);
    expect(
      await sdb.customQuery(
        "SELECT index_name FROM duckdb_indexes() WHERE table_name = 'persistent_embeddings'",
        { returnData: true },
      ),
    ).toEqual([{ index_name: table.indexes[0].name }]);
    expect(await sdb.getTableNames()).not.toContain("__sda_embedding_column_metadata");
    await expect(
      table
        .aiVectorSimilarity("query", "vec", 1, {
          embeddings: { ...embeddings, model: "model-a", ollama: firstClient },
        })
        .run(),
    ).rejects.toThrow(/3 dimensions.*query.*2/);
    expect(secondClient.requests).toBe(1);
    expect(
      await table.aiVectorSimilarity("query", "vec", 1, { embeddings }).getValues("text"),
    ).toEqual(["alpha"]);
    expect(secondClient.requests).toBe(2);
  } finally {
    await sdb.close();
  }
});

test("a renamed vector uses the selected column even if a legacy metadata table exists", async () => {
  const sdb = new SimpleDB();
  const settings = (model: string, vector: number[]) => ({
    provider: "ollama" as const,
    model,
    ollama: new FakeOllamaEmbeddingClient("http://rename.local", vector),
    cache: false,
  });
  const first = settings("first-model", [1, 0]);
  const second = settings("second-model", [0, 1]);
  try {
    await sdb.customQuery(
      "CREATE TABLE __sda_embedding_column_metadata AS SELECT 'untouched' AS marker",
    );
    const table = sdb.newTable("items").loadArray([{ text: "alpha" }]);
    const results = table
      .aiEmbeddings("text", "first", { embeddings: first })
      .aiEmbeddings("text", "second", { embeddings: second })
      .removeColumns("first")
      .renameColumns({ second: "first" })
      .aiVectorSimilarity("query", "first", 1, {
        embeddings: second,
        similarityColumn: true,
        outputTable: "matches",
      });
    expect(await results.getData()).toEqual([{ text: "alpha", first: [0, 1], similarity: 1 }]);
    expect(first.ollama.requests).toBe(1);
    expect(second.ollama.requests).toBe(2);
    expect(
      await sdb.customQuery("SELECT * FROM __sda_embedding_column_metadata", { returnData: true }),
    ).toEqual([{ marker: "untouched" }]);
  } finally {
    await sdb.close();
  }
});

test("aiEmbeddings preserves a VSS definition created with different column casing", async () => {
  const sdb = new SimpleDB();
  try {
    const table = sdb
      .newTable("mixed_case_index")
      .loadArray([{ text: "alpha", vector: [1, 0] }], { columnTypes: { vector: "FLOAT[2]" } })
      .createVssIndex("VECTOR");
    await table
      .aiEmbeddings("text", "other_vector", {
        embeddings: {
          provider: "ollama",
          model: "model-a",
          ollama: new FakeOllamaEmbeddingClient("http://mixed-case.local:11434", [0, 1]),
          cache: false,
        },
      })
      .run();

    expect(table.indexes).toMatchObject([{ kind: "vss", column: "VECTOR" }]);
    expect(await table.getValues("other_vector")).toEqual([[0, 1]]);
  } finally {
    await sdb.close();
  }
});

test("stale VSS cleanup preserves unrelated structured index definitions", async () => {
  const sdb = new SimpleDB();
  const table = sdb.newTable("mixed_indexes");
  table.loadArray([
    { id: "a", text: "alpha" },
    { id: "b", text: "beta" },
  ]);
  table.createFtsIndex("id", "text");
  await table.run();

  await table
    .aiEmbeddings("text", "text_embeddings", {
      embeddings: {
        provider: "ollama",
        model: "model-a",
        ollama: new FakeOllamaEmbeddingClient("http://mixed.local:11434", [1, 0]),
        cache: false,
      },
      createIndex: true,
    })
    .run();
  expect(table.indexes.map(({ kind }) => kind).sort()).toEqual(["fts", "vss"]);

  await table
    .removeColumns("text_embeddings")
    .aiEmbeddings("text", "text_embeddings", {
      embeddings: {
        provider: "ollama",
        model: "model-b",
        ollama: new FakeOllamaEmbeddingClient("http://mixed.local:11434", [0, 1]),
        cache: false,
      },
    })
    .run();

  expect(table.indexes.map(({ kind }) => kind)).toEqual(["fts"]);
  await sdb.close();
});

test("DuckDB cache restores FTS and rebuilds HNSW from structured definitions", async () => {
  if (existsSync("./.sda-cache")) {
    rmSync("./.sda-cache", { recursive: true });
  }

  try {
    const firstDb = new SimpleDB();
    const firstTable = firstDb.newTable("indexed_cache");
    const firstClient = new FakeOllamaEmbeddingClient("http://indexed-cache.local:11434", [1, 0]);
    const metrics = { totalRequests: 0 };
    await cacheIndexedEmbeddings(firstTable, firstClient, metrics);
    expect(firstClient.requests).toEqual(2);
    expect(metrics.totalRequests).toBe(2);
    const initialMetrics = { ...metrics };
    await firstDb.close();

    const cachedDb = new SimpleDB();
    const cachedTable = cachedDb.newTable("indexed_cache");
    const cachedClient = new FakeOllamaEmbeddingClient("http://indexed-cache.local:11434", [0, 1]);
    await cacheIndexedEmbeddings(cachedTable, cachedClient, metrics);

    expect(cachedClient.requests).toEqual(0);
    expect(metrics).toEqual(initialMetrics);
    expect(cachedTable.indexes.map(({ kind }) => kind).sort()).toEqual(["fts", "vss"]);
    const physicalVssIndexes = (await cachedDb.customQuery(
      `SELECT index_name FROM duckdb_indexes()
      WHERE table_name = 'indexed_cache'
        AND index_name LIKE 'vss_cosine_index_%';`,
      { returnData: true },
    )) as { index_name: string }[];
    const physicalFtsSchemas = (await cachedDb.customQuery(
      `SELECT schema_name FROM duckdb_schemas()
      WHERE schema_name LIKE 'fts_main_indexed_cache%';`,
      { returnData: true },
    )) as { schema_name: string }[];
    expect(physicalVssIndexes.length).toEqual(1);
    expect(physicalFtsSchemas.length).toEqual(1);
    await cachedDb.close();
  } finally {
    if (existsSync("./.sda-cache")) {
      rmSync("./.sda-cache", { recursive: true });
    }
  }
});

test("failed initial generation can be retried and restores cache logging", async () => {
  const sdb = new SimpleDB();
  const table = sdb.newTable("failed_embeddings");
  table.loadArray([
    { id: "a", text: "alpha" },
    { id: "b", text: "beta" },
  ]);
  const failingClient = {
    embeddingEndpoint: "http://failure.local:11434",
    embed: () => Promise.reject(new Error("embedding failed")),
  };
  await assertRejects(
    () =>
      table
        .aiEmbeddings("text", "text_embeddings", {
          embeddings: {
            provider: "ollama",
            model: "model-b",
            ollama: failingClient,
          },
          verbose: true,
        })
        .run(),
    Error,
    "embedding failed",
  );
  expect(sdb.cacheVerbose).toEqual(false);

  const retryClient = new FakeOllamaEmbeddingClient("http://failure.local:11434", [1, 0]);
  await table
    .aiEmbeddings("text", "text_embeddings", {
      embeddings: {
        provider: "ollama",
        model: "model-a",
        ollama: retryClient,
        cache: false,
      },
    })
    .run();
  expect(retryClient.requests).toEqual(2);
  await sdb.close();
});

for (const provider of ["gemini", "ollama"] as const) {
  const configured =
    provider === "gemini"
      ? hasGoogleEmbeddingCredentials
      : process.env.AI_EMBEDDINGS_PROVIDER === "ollama";
  test.skipIf(process.env.CI === "true" || !configured)(
    `live ${provider} embeddings preserve rows and produce finite vectors`,
    async () => {
      const sdb = new SimpleDB();
      const input = [{ food: "pizza" }, { food: "salad" }];
      try {
        const rows = await sdb
          .newTable("foods")
          .loadArray(input)
          .aiEmbeddings("food", "embedding", {
            embeddings: provider === "gemini" ? geminiEmbeddingOptions : { provider, cache: false },
            concurrency: 2,
          })
          .getData();
        expect(rows.map(({ food }) => ({ food }))).toEqual(input);
        let dimensions: number | undefined;
        for (const row of rows) {
          const vector = row.embedding;
          if (!Array.isArray(vector)) throw new Error("Expected an embedding array");
          expect(vector.length).toBeGreaterThan(0);
          expect(
            vector.every((value: unknown) => typeof value === "number" && Number.isFinite(value)),
          ).toEqual(true);
          dimensions ??= vector.length;
          expect(vector.length).toEqual(dimensions);
        }
      } finally {
        await sdb.close();
      }
    },
  );
}

test("aiEmbeddings preserves SQL values and independent vectors across transfer batches", async () => {
  const { sdb, table, assertPreserved } = await createAIEnrichmentFixture();
  try {
    for (const [column, dimensions] of [
      ["first", 2],
      ["second", 3],
      ["first", 4],
      ["second", 2],
    ] as const) {
      let requests = 0;
      const client = {
        embeddingEndpoint: "http://lossless.local:11434",
        embed: (request: { input: unknown }) => {
          requests++;
          const id = Number(String(request.input).slice(4));
          return Promise.resolve({
            embeddings: [[id, ...Array<number>(dimensions - 1).fill(1)]],
          });
        },
      };
      if (await table.hasColumn(column)) table.removeColumns(column);
      await table
        .aiEmbeddings("text", column, {
          embeddings: {
            provider: "ollama",
            model: "lossless-test",
            ollama: client,
            cache: false,
          },
          concurrency: 3,
        })
        .run();
      expect(requests).toEqual(1003);
      const outputs = column === "first" && dimensions === 2 ? ["first"] : ["first", "second"];
      await assertPreserved(outputs);
      expect((await table.getTypes())[column]).toEqual(`FLOAT[${dimensions}]`);
      for (const output of outputs) {
        expect(
          await sdb.customQuery(
            `SELECT count(*) AS valid FROM enriched
          WHERE ${output}[1] = i AND array_cosine_similarity(${output}, ${output}) > 0.999`,
            { returnData: true },
          ),
        ).toEqual([{ valid: 1003 }]);
      }
    }
  } finally {
    await sdb.close();
  }
});

for (const failure of ["generation", "staging"]) {
  test(`aiEmbeddings preserves original data after late ${failure} failure`, async () => {
    const { sdb, table, assertPreserved } = await createAIEnrichmentFixture();
    let requests = 0;
    try {
      const client = {
        embeddingEndpoint: "http://failure.local:11434",
        embed: () => {
          requests++;
          if (requests > 1000 && failure === "generation") {
            throw new Error("late provider failure");
          }
          return Promise.resolve({
            embeddings: [requests > 1000 ? [1, 2, 3] : [1, 2]],
          });
        },
      };
      await assertRejects(
        () =>
          table
            .aiEmbeddings("text", "new_vector", {
              embeddings: {
                provider: "ollama",
                model: "lossless-test",
                ollama: client,
                cache: false,
              },
            })
            .run(),
        Error,
        failure === "generation" ? "late provider failure" : "changed type",
      );
      expect(requests > 1000).toEqual(true);
      await assertPreserved();
    } finally {
      await sdb.close();
    }
  });
}

for (const target of ["input", "output"] as const) {
  test(`aiEmbeddings rejects geometry ${target} before provider requests`, async () => {
    const { sdb, table, assertPreserved } = await createAIEnrichmentFixture(2);
    const client = new FakeOllamaEmbeddingClient("http://geometry.local:11434", [1, 0]);
    try {
      await assertRejects(
        () =>
          table
            .aiEmbeddings(
              target === "input" ? "UNKNOWN_CRS" : "text",
              target === "output" ? "PROJECTED" : "vectors",
              {
                embeddings: {
                  provider: "ollama",
                  model: "geometry-test",
                  ollama: client,
                  cache: false,
                },
              },
            )
            .run(),
        Error,
        target === "input" ? "cannot be an input or output" : "already exists",
      );
      expect(client.requests).toEqual(0);
      await assertPreserved();
    } finally {
      await sdb.close();
    }
  });
}

test("aiEmbeddings refills slots, bounds concurrency, and matches out-of-order results", async () => {
  const sdb = new SimpleDB();
  const table = sdb.newTable("refill");
  await table.loadArray([0, 1, 2, 3].map((i) => ({ text: String(i) }))).run();
  const release = Promise.withResolvers<void>();
  const third = Promise.withResolvers<void>();
  let active = 0;
  let peak = 0;
  const starts: number[] = [];
  const pending = table
    .aiEmbeddings("text", "vector", {
      concurrency: 2,
      embeddings: {
        provider: "ollama",
        model: "refill",
        cache: false,
        ollama: {
          embeddingEndpoint: "http://refill.local:11434",
          embed: async ({ input }) => {
            const id = Number(input);
            starts.push(id);
            peak = Math.max(peak, ++active);
            if (id === 0) await release.promise;
            if (id === 2) third.resolve();
            active--;
            return { embeddings: [[id, 1]] };
          },
        },
      },
    })
    .run();
  try {
    await third.promise;
    expect(starts.slice(0, 3)).toEqual([0, 1, 2]);
    expect(peak).toEqual(2);
    release.resolve();
    await pending;
    expect(await table.getValues("vector")).toEqual([
      [0, 1],
      [1, 1],
      [2, 1],
      [3, 1],
    ]);
  } finally {
    release.resolve();
    await pending;
    await sdb.close();
  }
});

test("aiEmbeddings drains failures without retries or new tasks and cleans staging", async () => {
  const sdb = new SimpleDB();
  const table = sdb.newTable("failure_drain");
  await table.loadArray([0, 1, 2, 3].map((i) => ({ text: String(i) }))).run();
  const fail = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  const starts: string[] = [];
  let settled = false;
  const pending = table
    .aiEmbeddings("text", "vector", {
      concurrency: 2,
      embeddings: {
        provider: "ollama",
        model: "drain",
        cache: false,
        ollama: {
          embeddingEndpoint: "http://drain.local:11434",
          embed: async ({ input }) => {
            if (typeof input !== "string") throw new Error("Expected text");
            starts.push(input);
            if (input === "0") {
              await fail.promise;
              throw new Error("first failure");
            }
            second.resolve();
            await release.promise;
            throw new Error("late failure");
          },
        },
      },
    })
    .run();
  const observed = pending.then(
    () => {
      settled = true;
    },
    (error: unknown) => {
      settled = true;
      return error;
    },
  );
  try {
    await second.promise;
    fail.resolve();
    // Yield the event loop; the sibling's explicit gate remains closed.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(settled).toEqual(false);
    expect(starts).toEqual(["0", "1"]);
    release.resolve();
    const error = await observed;
    expect(error instanceof Error && error.message).toEqual("first failure");
    expect(await table.getValues("text")).toEqual(["0", "1", "2", "3"]);
    expect(await table.hasColumn("vector")).toEqual(false);
    expect(
      await sdb.customQuery(
        "SELECT count(*) AS n FROM duckdb_tables() WHERE starts_with(table_name, '__sda_source_') OR starts_with(table_name, '__sda_generated_') OR starts_with(table_name, '__sda_batch_')",
        { returnData: true },
      ),
    ).toEqual([{ n: 0 }]);
  } finally {
    fail.resolve();
    release.resolve();
    await observed;
    await sdb.close();
  }
});

test("aiEmbeddings validates scheduling before reading rows or changing indexes", async () => {
  const sdb = new SimpleDB();
  const table = sdb.newTable("validation");
  const client = new FakeOllamaEmbeddingClient("http://validation.local:11434", [1, 0]);
  const embeddings = {
    provider: "ollama" as const,
    model: "validation",
    cache: false,
    ollama: client,
  };
  try {
    await table
      .loadArray([{ text: "hello" }])
      .aiEmbeddings("text", "vector", {
        embeddings,
        createIndex: true,
      })
      .run();
    const indexes = () =>
      sdb.customQuery("SELECT index_name FROM duckdb_indexes() WHERE table_name = 'validation'", {
        returnData: true,
      });
    const originalIndexes = await indexes();
    const noReads = vi.spyOn(table, "getRowCount").mockImplementation(() => {
      throw new Error("must not read rows");
    });
    for (const options of [
      ...[0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1].map((concurrency) => ({
        concurrency,
      })),
      ...[0, -1, NaN, Infinity].map((rateLimitPerMinute) => ({
        rateLimitPerMinute,
      })),
      ...[-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1].map((retry) => ({ retry })),
    ]) {
      await assertRejects(
        () => table.aiEmbeddings("text", "vector", { embeddings, ...options }).run(),
        Error,
        "concurrency" in options
          ? "concurrency"
          : "retry" in options
            ? "retry"
            : "rateLimitPerMinute",
      );
    }
    expect(noReads.mock.calls.length).toEqual(0);
    expect(client.requests).toEqual(1);
    expect(await sdb.getTableNames()).not.toContain("__sda_embedding_column_metadata");
    expect(await indexes()).toEqual(originalIndexes);
  } finally {
    await sdb.close();
  }
});

test("aiEmbeddings spaces Vertex HTTP sends after concurrent authentication", async () => {
  const authenticate = delayVertexAuthentication();
  const starts: number[] = [];
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
    starts.push(performance.now());
    return Response.json({ embedding: { values: [1, 2] } });
  });
  const sdb = new SimpleDB();
  try {
    const metrics = {};
    const options = {
      embeddings: {
        provider: "gemini",
        vertex: true,
        model: "gemini-embedding-2",
        project: "offline-test",
        location: "global",
        cache: true,
      },
      concurrency: 2,
      rateLimitPerMinute: 1_200,
      metrics,
    } as const;
    const table = sdb.newTable().loadArray([{ text: "First" }, { text: "Second" }]);
    await table
      .aiEmbeddings("text", "vector", options)
      .aiEmbeddings("text", "cached", options)
      .run();

    expect(authenticate).toHaveBeenCalledTimes(2);
    expect(starts).toHaveLength(2);
    expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(45);
    expect(metrics).toMatchObject({ totalRequests: 2, totalCacheHits: 2, totalErrors: 0 });
  } finally {
    authenticate.mockRestore();
    fetch.mockRestore();
    await sdb.close();
  }
}, 5_000);

test("aiEmbeddings excludes cancelled Gemini sends from request and error counts", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
    await new Promise<void>((resolve) => setImmediate(resolve));
    throw new Error("provider failed");
  });
  const sdb = new SimpleDB();
  try {
    const metrics = {};
    const table = sdb.newTable().loadArray([{ text: "First" }, { text: "Second" }]);
    await expect(
      table
        .aiEmbeddings("text", "vector", {
          embeddings: {
            provider: "gemini",
            apiKey: "fake-key",
            model: "gemini-embedding-2",
            cache: false,
          },
          concurrency: 2,
          rateLimitPerMinute: 60,
          metrics,
        })
        .run(),
    ).rejects.toThrow("provider failed");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(metrics).toMatchObject({
      totalRequests: 1,
      totalRetries: 0,
      totalErrors: 1,
      totalFailures: 1,
    });
  } finally {
    fetch.mockRestore();
    await sdb.close();
  }
});

test("aiEmbeddings bypasses cached requests and paces misses across transfer batches", async () => {
  const directory = mkdtempSync(tmpdir() + "/" + "sda-test-");
  const originalDirectory = process.cwd();
  process.chdir(directory);
  const sdb = new SimpleDB();
  const table = sdb.newTable("pacing");
  const starts: number[] = [];
  const inputs: string[] = [];
  const embeddings = {
    provider: "ollama" as const,
    model: "pacing",
    cache: true,
    ollama: {
      embeddingEndpoint: "http://pacing.local:11434",
      embed: ({ input }: { input: unknown }) => {
        starts.push(Date.now());
        if (typeof input !== "string") throw new Error("Expected text");
        inputs.push(input);
        return Promise.resolve({ embeddings: [[1, 0]] });
      },
    },
  };
  try {
    await table
      .loadArray(Array.from({ length: 1003 }, (_, i) => ({ i, text: String(i) })))
      .aiEmbeddings("text", "vector", { embeddings, concurrency: 3 })
      .run();
    await sdb.customQuery(
      "UPDATE pacing SET text = concat('changed-', text) WHERE i IN (0, 999, 1000, 1002)",
    );
    starts.length = 0;
    inputs.length = 0;
    vi.useFakeTimers({ now: 0, toFake: ["Date", "setTimeout", "clearTimeout"] });
    const logs: string[] = [];
    const capture = vi
      .spyOn(console, "log")
      .mockImplementation((message: unknown) => logs.push(String(message)));
    let done = false;
    const metrics = {};
    const pending = table
      .removeColumns("vector")
      .aiEmbeddings("text", "vector", {
        embeddings,
        concurrency: 3,
        metrics,
        rateLimitPerMinute: 1200,
        logProgress: true,
      })
      .run();
    const observed = pending.finally(() => {
      done = true;
    });
    while (!done) {
      await new Promise<void>((resolve) => setImmediate(resolve));
      if (vi.getTimerCount()) await vi.advanceTimersToNextTimerAsync();
    }
    await observed;
    expect(inputs).toEqual(["changed-0", "changed-999", "changed-1000", "changed-1002"]);
    expect(starts).toEqual([0, 50, 100, 150]);
    expect(metrics).toMatchObject({ totalRequests: 4, totalCacheHits: 999, totalErrors: 0 });
    expect(Date.now()).toEqual(150);
    expect(capture.mock.calls.length).toEqual(1003);
    expect(logs).toEqual(
      Array.from({ length: 1003 }, (_, i) => `Processed ${i + 1} of 1003 requests.`),
    );
  } finally {
    await sdb.close();
    process.chdir(originalDirectory);
    rmSync(directory, { recursive: true });
  }
});

test("aiEmbeddings rejects a missing model before handling row errors", async () => {
  const sdb = new SimpleDB();
  const client = new FakeOllamaEmbeddingClient("http://model.local", [1, 0]);
  vi.stubEnv("AI_EMBEDDINGS_MODEL", undefined);
  try {
    const table = sdb.newTable().loadArray([{ text: "alpha" }]);
    await expect(
      table
        .aiEmbeddings("text", "vector", {
          embeddings: { provider: "ollama", ollama: client },
          errorColumn: "error",
        })
        .run(),
    ).rejects.toThrow(/AI_EMBEDDINGS_MODEL/);
    expect(client.requests).toBe(0);
    expect(await table.getColumns()).toEqual(["text"]);
  } finally {
    vi.unstubAllEnvs();
    await sdb.close();
  }
});

test("aiEmbeddings preserves empty-input behavior and validates options without dispatch", async () => {
  const sdb = new SimpleDB();
  const table = sdb.newTable("empty_input");
  const client = new FakeOllamaEmbeddingClient("http://empty.local:11434", [1, 0]);
  const embeddings = {
    provider: "ollama" as const,
    model: "empty",
    cache: false,
    ollama: client,
  };
  try {
    await table.loadArray([{ text: "hello" }]).run();
    await sdb.customQuery("DELETE FROM empty_input");
    await expect(table.aiEmbeddings("text", "TEXT", { embeddings }).run()).rejects.toThrow(
      /aiEmbeddings\(\).*"TEXT".*removeColumns/,
    );
    await assertRejects(
      () => table.aiEmbeddings("text", "vector", { embeddings, concurrency: 0 }).run(),
      Error,
      "concurrency",
    );
    await assertRejects(
      () =>
        table
          .aiEmbeddings("text", "vector", {
            embeddings,
            rateLimitPerMinute: 0,
          })
          .run(),
      Error,
      "rateLimitPerMinute",
    );
    await assertRejects(
      () => table.aiEmbeddings("text", "vector", { embeddings }).run(),
      Error,
      "aiEmbeddings() cannot create an embedding column on an empty table",
    );
    expect(client.requests).toEqual(0);
  } finally {
    await sdb.close();
  }
});

test("aiEmbeddings stores per-row errors and nulls without losing successful vectors", async () => {
  const sdb = new SimpleDB();
  const table = sdb.newTable("embedding_errors");
  let requests = 0;
  try {
    await table
      .loadArray([
        { text: "good", error: "old error" },
        { text: "bad", error: "old error" },
        { text: "undefined", error: "old error" },
        { text: null, error: "old error" },
        { text: "last", error: "old error" },
      ])
      .aiEmbeddings("text", "vector", {
        errorColumn: "embedding_error",
        concurrency: 3,
        embeddings: {
          provider: "ollama",
          model: "errors",
          cache: false,
          ollama: {
            embeddingEndpoint: "http://errors.local:11434",
            embed: ({ input }) => {
              requests++;
              if (input === "bad") {
                return Promise.reject("provider rejected input");
              }
              if (input === "undefined") return Promise.reject(undefined);
              return Promise.resolve({
                embeddings: [input === "good" ? [1, 0] : [0, 1]],
              });
            },
          },
        },
      })
      .run();
    expect(requests).toEqual(4);
    expect(await table.getValues("vector")).toEqual([[1, 0], null, null, null, [0, 1]]);
    expect(await table.getValues("error")).toEqual(Array<string>(5).fill("old error"));
    expect(await table.getValues("embedding_error")).toEqual([
      null,
      "provider rejected input",
      "undefined",
      'The column "text" must be a string. Found null instead.',
      null,
    ]);
    expect((await table.getTypes()).vector).toEqual("FLOAT[2]");
  } finally {
    await sdb.close();
  }
});

for (const failures of ["first-batch", "last-batch", "all"] as const) {
  test(`aiEmbeddings retains null vectors and errors across ${failures} failures`, async () => {
    const { sdb, table, assertPreserved } = await createAIEnrichmentFixture();
    let requests = 0;
    let fail = true;
    const logs: string[] = [];
    const capture = vi
      .spyOn(console, "log")
      .mockImplementation((message: unknown) => logs.push(String(message)));
    const noFullReads = vi.spyOn(table, "getValues").mockImplementation(() => {
      throw new Error("must not buffer the output column");
    });
    const embeddings = {
      provider: "ollama" as const,
      model: "transfer-errors",
      cache: false,
      ollama: {
        embeddingEndpoint: "http://transfer-errors.local:11434",
        embed: ({ input }: { input: unknown }) => {
          requests++;
          const id = Number(String(input).slice(4));
          if (
            fail &&
            (failures === "all" || (failures === "first-batch" ? id < 1000 : id >= 1000))
          ) {
            return Promise.reject(new Error("unavailable"));
          }
          return Promise.resolve({ embeddings: [[id, 1]] });
        },
      },
    };
    try {
      await table
        .aiEmbeddings("text", "vector", {
          embeddings,
          concurrency: 3,
          errorColumn: "error",
          logProgress: true,
        })
        .run();
      const failed = failures === "all" ? 1003 : failures === "first-batch" ? 1000 : 3;
      expect(requests).toEqual(1003);
      expect(
        await sdb.customQuery(
          "SELECT count(*) FILTER (WHERE vector IS NULL AND error = 'unavailable') AS failed, count(*) FILTER (WHERE vector IS NOT NULL AND error IS NULL) AS succeeded FROM enriched",
          { returnData: true },
        ),
      ).toEqual([{ failed, succeeded: 1003 - failed }]);
      expect(logs).toEqual(
        Array.from({ length: 1003 }, (_, i) => `Processed ${i + 1} of 1003 requests.`),
      );
      expect(capture.mock.calls.length).toEqual(1003);
      expect(noFullReads.mock.calls.length).toEqual(0);
      await assertPreserved(["vector", "error"]);
      if (failures === "all") {
        fail = false;
        await expect(table.aiEmbeddings("text", "vector", { embeddings }).run()).rejects.toThrow(
          /"vector".*removeColumns/,
        );
        expect(requests).toBe(1003);
        await table
          .removeColumns(["vector", "error"])
          .aiEmbeddings("text", "vector", {
            embeddings,
            errorColumn: "error",
            concurrency: 3,
          })
          .run();
        expect((await table.getTypes()).vector).toEqual("FLOAT[2]");
        expect(
          await sdb.customQuery(
            "SELECT count(*) AS n FROM enriched WHERE vector IS NOT NULL AND error IS NULL",
            { returnData: true },
          ),
        ).toEqual([{ n: 1003 }]);
        await assertPreserved(["vector", "error"]);
      }
    } finally {
      await sdb.close();
    }
  });
}

test("aiEmbeddings paces retries and reports completion once per row", async () => {
  const sdb = new SimpleDB();
  const table = sdb.newTable("embedding_retries");
  await table.loadArray([{ text: "transient" }, { text: "permanent" }]).run();
  const starts: number[] = [];
  const checks: unknown[] = [];
  const logs: string[] = [];
  const transient = new Error("transient");
  const permanent = new Error("permanent");
  let attempts = 0;
  try {
    vi.useFakeTimers({ now: 0, toFake: ["Date", "setTimeout", "clearTimeout"] });
    const capture = vi
      .spyOn(console, "log")
      .mockImplementation((message: unknown) => logs.push(String(message)));
    let done = false;
    const pending = table
      .aiEmbeddings("text", "vector", {
        retry: 2,
        errorColumn: "error",
        logProgress: true,
        rateLimitPerMinute: 600,
        retryCheck: (error) => {
          checks.push(error);
          return Promise.resolve(error === transient);
        },
        embeddings: {
          provider: "ollama",
          model: "retry",
          cache: false,
          ollama: {
            embeddingEndpoint: "http://retry.local:11434",
            embed: ({ input }) => {
              starts.push(Date.now());
              if (input === "permanent") return Promise.reject(permanent);
              if (++attempts === 1) return Promise.reject(transient);
              return Promise.resolve({ embeddings: [[1, 0]] });
            },
          },
        },
      })
      .run()
      .then(
        () => ({ error: undefined }),
        (error: unknown) => ({ error }),
      )
      .finally(() => {
        done = true;
      });
    while (!done) {
      await new Promise<void>((resolve) => setImmediate(resolve));
      if (vi.getTimerCount()) await vi.advanceTimersToNextTimerAsync();
    }
    expect((await pending).error).toEqual(undefined);
    expect(starts).toEqual([0, 100, 200]);
    expect(checks).toEqual([transient, permanent]);
    expect(capture.mock.calls.length).toEqual(2);
    expect(logs).toEqual(["Processed 1 of 2 requests.", "Processed 2 of 2 requests."]);
    expect(await table.getValues("vector")).toEqual([[1, 0], null]);
    expect(await table.getValues("error")).toEqual([null, "permanent"]);
  } finally {
    await sdb.close();
  }
});

for (const errorColumn of [undefined, "error"]) {
  test(`aiEmbeddings exhausts retries with errorColumn=${errorColumn}`, async () => {
    const sdb = new SimpleDB();
    const table = sdb.newTable("retry_exhaustion");
    const metrics = {};
    await table.loadArray([{ text: "a" }, { text: "b" }]).run();
    let requests = 0;
    try {
      const pending = () =>
        table
          .aiEmbeddings("text", "vector", {
            retry: 2,
            metrics,
            errorColumn,
            embeddings: {
              provider: "ollama",
              model: "exhaustion",
              cache: false,
              ollama: {
                embeddingEndpoint: "http://exhaustion.local:11434",
                embed: () => {
                  requests++;
                  return Promise.reject(new Error("unavailable"));
                },
              },
            },
          })
          .run();
      if (errorColumn === undefined) {
        await assertRejects(pending, Error, "unavailable");
        expect(requests).toEqual(3);
        expect(metrics).toMatchObject({
          totalRequests: 3,
          totalRetries: 2,
          totalErrors: 3,
          totalFailures: 1,
        });
        expect(await table.hasColumn("vector")).toEqual(false);
        expect(await table.getValues("text")).toEqual(["a", "b"]);
      } else {
        await pending();
        expect(requests).toEqual(6);
        expect(metrics).toMatchObject({
          totalRequests: 6,
          totalRetries: 4,
          totalErrors: 6,
          totalFailures: 2,
        });
        expect(await table.getValues("vector")).toEqual([null, null]);
        expect(await table.getValues("error")).toEqual(["unavailable", "unavailable"]);
      }
    } finally {
      await sdb.close();
    }
  });
}

test("aiEmbeddings errorColumn does not swallow retry-policy or staging failures", async () => {
  for (const failure of ["policy", "staging"] as const) {
    const { sdb, table, assertPreserved } = await createAIEnrichmentFixture();
    let requests = 0;
    try {
      await assertRejects(
        () =>
          table
            .aiEmbeddings("text", "vector", {
              errorColumn: "error",
              retry: 1,
              retryCheck: () => {
                throw new Error("policy failed");
              },
              embeddings: {
                provider: "ollama",
                model: "fatal",
                cache: false,
                ollama: {
                  embeddingEndpoint: "http://fatal.local:11434",
                  embed: () => {
                    requests++;
                    if (failure === "policy") {
                      return Promise.reject(new Error("provider failed"));
                    }
                    return Promise.resolve({
                      embeddings: [requests > 1000 ? [1, 0, 0] : [1, 0]],
                    });
                  },
                },
              },
            })
            .run(),
        Error,
        failure === "policy" ? "policy failed" : "changed type",
      );
      await assertPreserved();
    } finally {
      await sdb.close();
    }
  }
});
