import { describe, expect, test, vi } from "vite-plus/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { rm } from "node:fs/promises";
import createAIEnrichmentFixture from "../helpers/createAIEnrichmentFixture.ts";
import expectHnswScan from "../helpers/expectHnswScan.ts";
import { assertRejects } from "../../helpers/assertions.ts";
import SimpleDB from "../../../src/class/SimpleDB.ts";
import { existsSync, rmSync } from "node:fs";
import {
  FakeGeminiEmbeddingFetch,
  FakeOllamaEmbeddingClient,
} from "../helpers/fakeEmbeddingClients.ts";
import {
  geminiEmbeddingOptions,
  hasGoogleEmbeddingCredentials,
} from "../helpers/realEmbeddingOptions.ts";

// Bound concurrent authentication and embedding requests for the 335-recipe fixture.
const geminiSearchOptions = {
  embeddings: geminiEmbeddingOptions,
  embeddingColumn: "vector",
} as const;
const ollamaEmbeddings = {
  provider: "ollama",
  cache: false,
} as const;

function clearEmbeddingCaches(): void {
  for (const path of ["./.sda-cache", "./.journalism-cache"]) {
    if (existsSync(path)) {
      rmSync(path, { recursive: true });
    }
  }
}

for (const name of ["ranking_probe", "ranking$probe", "Ranking_Épreuve"]) {
  for (const vectorSearch of [false, true]) {
    test(`hybridSearch preserves FTS table name ${name} (vectorSearch=${vectorSearch})`, async () => {
      const sdb = new SimpleDB();
      try {
        const table = sdb.newTable(name);
        await table
          .loadArray(
            [
              { id: "a", text: "zebra", vector: [1, 0] },
              { id: "b", text: "other", vector: [0, 1] },
            ],
            { columnTypes: { vector: "FLOAT[2]" } },
          )
          .run();

        const result = table.hybridSearch("zebra", "id", "text", 1, {
          bm25: true,
          embeddingColumn: "vector",
          vectorSearch,
          outputTable: "result",
          embeddings: {
            provider: "ollama",
            model: "fts-table-name-test",
            cache: false,
            ollama: new FakeOllamaEmbeddingClient("http://fts.local:11434", [1, 0]),
          },
        });

        const rows = await result.getData();
        expect(rows.map((row) => row.id)).toEqual(["a"]);
      } finally {
        await sdb.close();
      }
    });
  }
}

test.each([false, true])(
  "hybridSearch preserves user tables named like search results (registered %s)",
  async (registered) => {
    const sdb = new SimpleDB();
    try {
      const names = ["items_vector_search_results", "items_bm25_search_results"];
      for (const name of names) {
        await sdb.customQuery(`CREATE TABLE ${name} AS SELECT '${name}' AS marker`);
        if (registered) await sdb.getTable(name);
      }
      const table = sdb.newTable("items").loadArray([{ id: 1, text: "alpha", vector: [1, 0] }], {
        columnTypes: { vector: "FLOAT[2]" },
      });
      const hits = table.hybridSearch("alpha", "id", "text", 1, {
        embeddingColumn: "vector",
        embeddings: {
          ...ollamaEmbeddings,
          model: "test",
          ollama: new FakeOllamaEmbeddingClient("http://search.local", [1, 0]),
        },
      });
      expect(await hits.getValues("id")).toEqual([1]);
      for (const name of names) {
        const existing = await sdb.getTable(name);
        expect(await existing.getData()).toEqual([{ marker: name }]);
      }
    } finally {
      await sdb.close();
    }
  },
);

test("hybridSearch returns finite and NaN vector scores together", async () => {
  const sdb = new SimpleDB();
  try {
    const table = sdb.newTable("items").loadArray(
      [
        { id: 1, vector: [1, 0] },
        { id: 2, vector: [0, 0] },
      ],
      { columnTypes: { vector: "FLOAT[2]" } },
    );
    const hits = table.hybridSearch("alpha", "id", "text", 2, {
      embeddingColumn: "vector",
      bm25: false,
      vectorSimilarityColumn: "similarity",
      embeddings: {
        ...ollamaEmbeddings,
        model: "test",
        ollama: new FakeOllamaEmbeddingClient("http://search.local", [1, 0]),
      },
    });
    expect(await hits.getValues("similarity")).toEqual([1, "NaN"]);
    expect((await hits.getTypes()).similarity).toBe("DOUBLE");
  } finally {
    await sdb.close();
  }
});

test("hybridSearch logs row and query dimensions but only counts stored-row requests", async () => {
  const sdb = new SimpleDB();
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    const client = new FakeOllamaEmbeddingClient("http://logging.local:11434", [31415, 27182]);
    const table = sdb.newTable().loadArray([{ id: 1, text: "private document" }]);
    const embeddings = { ...ollamaEmbeddings, model: "logging-test", ollama: client };
    const result = table
      .aiEmbeddings("text", "vector", { embeddings, logProgress: true, verbose: true })
      .hybridSearch("query", "id", "text", 1, {
        bm25: false,
        verbose: true,
        embeddingColumn: "vector",
        embeddings,
      });
    expect(await result.getValues("id")).toEqual([1]);
    expect(client.requests).toBe(2);
    const details = log.mock.calls.filter(([value]) => typeof value === "object");
    expect(details).toMatchObject([[{ dimensions: 2 }], [{ dimensions: 2 }]]);
    const progress = log.mock.calls.filter(([value]) => String(value).startsWith("Processed"));
    expect(progress).toEqual([["Processed 1 of 1 requests."]]);
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/31415|27182|private document/);
  } finally {
    log.mockRestore();
    await sdb.close();
  }
});

test("hybridSearch runs vector-only searches without loading VSS or FTS", async () => {
  const sdb = new SimpleDB();
  try {
    const table = sdb.newTable("items");
    await table
      .loadArray([{ id: 1, text: "alpha", vector: [1, 0] }], {
        columnTypes: { vector: "FLOAT[2]" },
      })
      .run();
    await sdb.customQuery(
      "SET autoload_known_extensions=false; SET autoinstall_known_extensions=false;",
    );
    const ids = await table
      .hybridSearch("alpha", "id", "text", 1, {
        embeddingColumn: "vector",
        bm25: false,
        embeddings: {
          ...ollamaEmbeddings,
          model: "test-model",
          ollama: new FakeOllamaEmbeddingClient("http://similarity.local:11434", [1, 0]),
        },
        outputTable: "hits",
      })
      .getValues("id");
    expect(ids).toEqual([1]);
    expect(
      await sdb.customQuery(
        "SELECT extension_name FROM duckdb_extensions() WHERE extension_name IN ('vss', 'fts') AND loaded",
        { returnData: true },
      ),
    ).toEqual([]);
  } finally {
    await sdb.close();
  }
});

test("hybridSearch keeps the HNSW scan when returning filtered vector scores", async () => {
  const sdb = new SimpleDB();
  try {
    const table = sdb.newTable("items");
    await table
      .loadArray([
        { id: 1, text: "other" },
        { id: 2, text: "related" },
        { id: 3, text: "match" },
      ])
      .run();
    const client = new FakeOllamaEmbeddingClient("http://similarity.local:11434", [1, 0]);
    vi.spyOn(client, "embed")
      .mockResolvedValueOnce({ embeddings: [[0, 1]] })
      .mockResolvedValueOnce({ embeddings: [[0.6, 0.8]] });
    const run = vi.spyOn(sdb.connection, "run");
    const rows = await table
      .aiEmbeddings("text", "vector", {
        embeddings: { ...ollamaEmbeddings, model: "test-model", ollama: client },
      })
      .hybridSearch("match", "id", "text", 3, {
        embeddingColumn: "vector",
        bm25: false,
        createIndex: true,
        embeddings: { ...ollamaEmbeddings, model: "test-model", ollama: client },
        vectorMinSimilarity: 0.5,
        vectorSimilarityColumn: "score",
        outputTable: "hits",
      })
      .getData({ columns: ["id", "score"] });
    expect(rows).toEqual([
      { id: 3, score: 1 },
      { id: 2, score: 0.6 },
    ]);
    await expectHnswScan(sdb, run.mock.calls);
    expect(table.indexes).toMatchObject([{ kind: "vss", options: { efSearch: 512 } }]);
  } finally {
    await sdb.close();
  }
});

test("hybridSearch preserves geometry columns and only caches the query", async () => {
  const directory = mkdtempSync(tmpdir() + "/" + "sda-test-");
  const originalDirectory = process.cwd();
  try {
    process.chdir(directory);
    const geometry = { type: "Point", coordinates: [-73.5, 45.5] };
    for (const cached of [false, true]) {
      const sdb = new SimpleDB();
      try {
        const table = sdb.newTable("geometry_search");
        await table
          .loadArray([{ id: "a", text: "alpha", geometry, vector: [1, 0] }], {
            columnTypes: { vector: "FLOAT[2]", geometry: "GEOMETRY('EPSG:4326')" },
          })
          .run();
        const client = new FakeOllamaEmbeddingClient("http://geometry.local:11434", [1, 0]);
        const result = table.hybridSearch("query", "id", "text", 1, {
          embeddingColumn: "vector",
          embeddings: {
            provider: "ollama",
            model: "geometry-model",
            ollama: client,
          },
          outputTable: "results",
        });
        await result.run();
        expect((await result.getTypes()).geometry).toEqual("GEOMETRY('EPSG:4326')");
        expect(
          await sdb.customQuery(`SELECT ST_AsText(geometry) AS wkt FROM "${result.name}"`, {
            returnData: true,
          }),
        ).toEqual([{ wkt: "POINT (-73.5 45.5)" }]);
        expect(client.requests).toEqual(cached ? 0 : 1);
        expect(existsSync("./.sda-cache")).toEqual(false);
      } finally {
        await sdb.close();
      }
    }
  } finally {
    process.chdir(originalDirectory);
    await rm(directory, { recursive: true });
  }
});

test("hybridSearch trusts existing embeddings after text changes and reopening", async () => {
  const directory = mkdtempSync(tmpdir() + "/" + "sda-test-");
  let sdb = new SimpleDB({ file: `${directory}/embeddings.db` });
  try {
    let table = sdb.newTable("texts");
    const client = new FakeOllamaEmbeddingClient("http://trust.local:11434", [1, 0]);
    const embeddings = {
      provider: "ollama" as const,
      model: "trust-model",
      ollama: client,
      cache: false,
    };
    await table
      .loadArray([{ id: "a", text: "alpha" }])
      .aiEmbeddings("text", "text_embeddings", { embeddings })
      .run();
    await table.replace("text", { alpha: "changed" }).run();
    for (const reopen of [false, true]) {
      if (reopen) {
        await sdb.close();
        sdb = new SimpleDB({ file: `${directory}/embeddings.db` });
        table = await sdb.getTable("texts");
      }
      const before = client.requests;
      expect(await sdb.getTableNames()).not.toContain("__sda_embedding_column_metadata");
      await table
        .hybridSearch("query", "id", "text", 1, {
          embeddingColumn: "text_embeddings",
          embeddings: reopen ? { ...embeddings, model: "other-model" } : embeddings,
          bm25: false,
          outputTable: reopen ? "reopened_results" : "results",
        })
        .run();
      // Only the query is embedded; the existing document vector is trusted.
      expect(client.requests - before).toEqual(1);
      expect(await table.getData()).toEqual([
        {
          id: "a",
          text: "changed",
          text_embeddings: [1, 0],
        },
      ]);
    }
  } finally {
    await sdb.close();
    await rm(directory, { recursive: true });
  }
});

test("hybridSearch leaves the vector index intact on a dimension mismatch", async () => {
  const sdb = new SimpleDB();
  try {
    const client = new FakeOllamaEmbeddingClient("http://indexed.local:11434", [1, 0]);
    const embeddings = {
      provider: "ollama",
      model: "first",
      cache: false,
      ollama: client,
    } as const;
    const table = sdb.newTable().loadArray([{ id: 1, text: "bridge repairs" }]);
    await table.aiEmbeddings("text", "text_embeddings", { embeddings, createIndex: true }).run();
    const indexes = await sdb.customQuery("SELECT index_name FROM duckdb_indexes()", {
      returnData: true,
    });
    expect(indexes).toHaveLength(1);
    await expect(
      table
        .hybridSearch("bridge", "id", "text", 1, {
          embeddingColumn: "text_embeddings",
          embeddings: {
            ...embeddings,
            model: "second",
            ollama: new FakeOllamaEmbeddingClient("http://indexed.local:11434", [1, 0, 0]),
          },
        })
        .run(),
    ).rejects.toThrow(/2 dimensions.*query.*3/);
    expect(client.requests).toBe(1);
    expect(
      await sdb.customQuery("SELECT index_name FROM duckdb_indexes()", { returnData: true }),
    ).toEqual(indexes);
  } finally {
    await sdb.close();
  }
});

test("hybridSearch embeds only the query when the selected provider changes", async () => {
  const sdb = new SimpleDB();
  const table = sdb.newTable("provider_change");
  table.loadArray([
    { id: "a", text: "alpha" },
    { id: "b", text: "beta" },
  ]);

  const ollamaClient = new FakeOllamaEmbeddingClient("http://ollama.local:11434", [1, 0]);
  const ollamaResults = table
    .aiEmbeddings("text", "text_embeddings", {
      embeddings: {
        provider: "ollama",
        model: "same-model-label",
        ollama: ollamaClient,
        cache: false,
      },
    })
    .hybridSearch("alpha", "id", "text", 1, {
      embeddingColumn: "text_embeddings",
      embeddings: {
        provider: "ollama",
        model: "same-model-label",
        ollama: ollamaClient,
        cache: false,
      },
      bm25: false,
      outputTable: "ollama_results",
    })
    .selectColumns("id");
  await ollamaResults.run();
  expect(ollamaClient.requests).toEqual(3);

  const originalFetch = globalThis.fetch;
  const geminiFetch = new FakeGeminiEmbeddingFetch([0, 1]);
  globalThis.fetch = geminiFetch.fetch;
  try {
    const matches = table.hybridSearch("alpha", "id", "text", 1, {
      embeddingColumn: "text_embeddings",
      embeddings: {
        provider: "gemini",
        model: "same-model-label",
        apiKey: "fake-key",
        cache: false,
      },
      bm25: false,
      outputTable: "gemini_results",
    });
    expect(await matches.getRowCount()).toBe(1);
  } finally {
    globalThis.fetch = originalFetch;
  }
  expect(geminiFetch.requests).toEqual(1);
  expect(await table.getValues("text_embeddings")).toEqual([
    [1, 0],
    [1, 0],
  ]);

  await sdb.close();
});

describe.skipIf(process.env.CI === "true" || !hasGoogleEmbeddingCredentials)(
  "live integration: hasGoogleEmbeddingCredentials",
  () => {
    clearEmbeddingCaches();

    test("should perform hybrid search and return a table", async () => {
      const sdb = new SimpleDB();
      const table = sdb.newTable("data");
      table.loadData("test/data/files/recipes.parquet");
      table.removeDuplicates({ on: "Dish" });
      table.removeMissing({ columns: "Recipe" });
      table.aiEmbeddings("Recipe", "vector", {
        embeddings: geminiEmbeddingOptions,
        concurrency: 8,
      });

      const originalNbRows = await table.getRowCount();

      await table
        .hybridSearch("buttery pastry for breakfast", "Dish", "Recipe", 10, {
          ...geminiSearchOptions,
          verbose: true,
        })
        .run();
      const results = table;

      // Should return the same table instance when no outputTable is specified
      expect(results).toEqual(table);

      // Table should be modified to contain only the search results
      const nbRows = await table.getRowCount();
      expect(nbRows <= 10).toEqual(true);
      expect(nbRows < originalNbRows).toEqual(true);

      // Verify it has the expected columns
      const columns = await table.getColumns();
      expect(columns.includes("Dish")).toEqual(true);
      expect(columns.includes("Recipe")).toEqual(true);

      await sdb.close();
    });

    test("should perform hybrid search with cached embeddings", async () => {
      const sdb = new SimpleDB();
      const table = sdb.newTable("data");
      table.loadData("test/data/files/recipes.parquet");
      table.removeDuplicates({ on: "Dish" });
      table.removeMissing({ columns: "Recipe" });
      table.aiEmbeddings("Recipe", "vector", {
        embeddings: { ...geminiEmbeddingOptions, cache: true },
        concurrency: 8,
      });

      const nbRows = await table
        .hybridSearch("spicy vegan lunch", "Dish", "Recipe", 5, {
          ...geminiSearchOptions,
          embeddings: { ...geminiEmbeddingOptions, cache: true },
        })
        .getRowCount();
      expect(nbRows <= 5).toEqual(true);

      await sdb.close();
    });

    test("should perform hybrid search with custom output table", async () => {
      const sdb = new SimpleDB();
      const table = sdb.newTable("data");
      table.loadData("test/data/files/recipes.parquet");
      table.removeDuplicates({ on: "Dish" });
      table.removeMissing({ columns: "Recipe" });
      table.aiEmbeddings("Recipe", "vector", {
        embeddings: geminiEmbeddingOptions,
        concurrency: 8,
      });

      await table
        .hybridSearch("italian cuisine", "Dish", "Recipe", 5, {
          ...geminiSearchOptions,
          outputTable: "italian_search_results",
        })
        .run();
      const results = await sdb.getTable("italian_search_results");

      // Verify the output table name
      expect(results.name).toEqual("italian_search_results");

      // Verify original table is unchanged
      const originalNbRows = await table.getRowCount();
      expect(originalNbRows > 5).toEqual(true);

      await sdb.close();
    });

    test("should perform hybrid search with custom BM25 parameters", async () => {
      const sdb = new SimpleDB();
      const table = sdb.newTable("data");
      table.loadData("test/data/files/recipes.parquet");
      table.removeDuplicates({ on: "Dish" });
      table.removeMissing({ columns: "Recipe" });
      table.aiEmbeddings("Recipe", "vector", {
        embeddings: geminiEmbeddingOptions,
        concurrency: 8,
      });

      const nbRows = await table
        .hybridSearch("french cuisine", "Dish", "Recipe", 5, {
          ...geminiSearchOptions,
          stemmer: "french",
          k: 1.5,
          b: 0.8,
        })
        .getRowCount();
      expect(nbRows <= 5).toEqual(true);

      await sdb.close();
    });

    test("should perform hybrid search with index creation", async () => {
      const sdb = new SimpleDB();
      const table = sdb.newTable("data");
      table.loadData("test/data/files/recipes.parquet");
      table.removeDuplicates({ on: "Dish" });
      table.removeMissing({ columns: "Recipe" });
      table.aiEmbeddings("Recipe", "vector", {
        embeddings: geminiEmbeddingOptions,
        concurrency: 8,
      });

      const nbRows = await table
        .hybridSearch("dessert", "Dish", "Recipe", 3, {
          ...geminiSearchOptions,
          createIndex: true,
          verbose: true,
        })
        .getRowCount();
      expect(nbRows <= 3).toEqual(true);

      await sdb.close();
    });

    test("should perform hybrid search with conjunctive option", async () => {
      const sdb = new SimpleDB();
      const table = sdb.newTable("data");
      table.loadData("test/data/files/recipes.parquet");
      table.removeDuplicates({ on: "Dish" });
      table.removeMissing({ columns: "Recipe" });
      table.aiEmbeddings("Recipe", "vector", {
        embeddings: geminiEmbeddingOptions,
        concurrency: 8,
      });

      // Run without conjunctive option
      // This will only affect the BM25 part of the search
      await table
        .hybridSearch("fennel garlic", "Dish", "Recipe", 10, {
          ...geminiSearchOptions,
          outputTable: "results_conjunctive_false",
        })
        .log();

      // Run with conjunctive option
      // This will only affect the BM25 part of the search
      const nbRows = await table
        .hybridSearch("fennel garlic", "Dish", "Recipe", 10, {
          ...geminiSearchOptions,
          conjunctive: true,
          outputTable: "results_conjunctive_true",
        })
        .getRowCount();
      expect(nbRows > 0).toEqual(true);

      await sdb.close();
    });

    test("should perform hybrid search with FTS options", async () => {
      const sdb = new SimpleDB();
      const table = sdb.newTable("data");
      table.loadData("test/data/files/recipes.parquet");
      table.removeDuplicates({ on: "Dish" });
      table.removeMissing({ columns: "Recipe" });
      table.aiEmbeddings("Recipe", "vector", {
        embeddings: geminiEmbeddingOptions,
        concurrency: 8,
      });

      const nbRows = await table
        .hybridSearch("pasta", "Dish", "Recipe", 5, {
          ...geminiSearchOptions,
          stopwords: "english",
          stemmer: "english",
          lower: true,
          stripAccents: true,
          verbose: true,
        })
        .getRowCount();
      expect(nbRows <= 5).toEqual(true);

      await sdb.close();
    });
  },
);
describe.skipIf(process.env.CI === "true" || !(process.env["AI_EMBEDDINGS_PROVIDER"] === "ollama"))(
  "live integration: process.env['AI_EMBEDDINGS_PROVIDER'] === 'ollama'",
  () => {
    clearEmbeddingCaches();

    test("should perform hybrid search and return a table", async () => {
      const sdb = new SimpleDB();
      const table = sdb.newTable("data");
      table.loadData("test/data/files/recipes.parquet");
      table.removeDuplicates({ on: "Dish" });
      table.removeMissing({ columns: "Recipe" });
      table.aiEmbeddings("Recipe", "vector", { embeddings: ollamaEmbeddings });

      const originalNbRows = await table.getRowCount();

      await table
        .hybridSearch("buttery pastry for breakfast", "Dish", "Recipe", 10, {
          embeddingColumn: "vector",
          embeddings: ollamaEmbeddings,
          verbose: true,
        })
        .run();
      const results = table;

      // Should return the same table instance when no outputTable is specified
      expect(results).toEqual(table);

      // Table should be modified to contain only the search results
      const nbRows = await table.getRowCount();
      expect(nbRows <= 10).toEqual(true);
      expect(nbRows < originalNbRows).toEqual(true);

      // Verify it has the expected columns
      const columns = await table.getColumns();
      expect(columns.includes("Dish")).toEqual(true);
      expect(columns.includes("Recipe")).toEqual(true);

      await sdb.close();
    });

    test("should perform hybrid search with cached embeddings", async () => {
      const sdb = new SimpleDB();
      const table = sdb.newTable("data");
      table.loadData("test/data/files/recipes.parquet");
      table.removeDuplicates({ on: "Dish" });
      table.removeMissing({ columns: "Recipe" });
      table.aiEmbeddings("Recipe", "vector", { embeddings: { ...ollamaEmbeddings, cache: true } });

      const nbRows = await table
        .hybridSearch("spicy vegan lunch", "Dish", "Recipe", 5, {
          embeddingColumn: "vector",
          embeddings: { ...ollamaEmbeddings, cache: true },
        })
        .getRowCount();
      expect(nbRows <= 5).toEqual(true);

      await sdb.close();
    });

    test("should perform hybrid search with custom output table", async () => {
      const sdb = new SimpleDB();
      const table = sdb.newTable("data");
      table.loadData("test/data/files/recipes.parquet");
      table.removeDuplicates({ on: "Dish" });
      table.removeMissing({ columns: "Recipe" });
      table.aiEmbeddings("Recipe", "vector", { embeddings: ollamaEmbeddings });

      await table
        .hybridSearch("italian cuisine", "Dish", "Recipe", 5, {
          embeddingColumn: "vector",
          embeddings: ollamaEmbeddings,
          outputTable: "italian_search_results",
        })
        .run();
      const results = await sdb.getTable("italian_search_results");

      // Verify the output table name
      expect(results.name).toEqual("italian_search_results");

      // Verify original table is unchanged
      const originalNbRows = await table.getRowCount();
      expect(originalNbRows > 5).toEqual(true);

      await sdb.close();
    });

    test("should perform hybrid search with custom BM25 parameters", async () => {
      const sdb = new SimpleDB();
      const table = sdb.newTable("data");
      table.loadData("test/data/files/recipes.parquet");
      table.removeDuplicates({ on: "Dish" });
      table.removeMissing({ columns: "Recipe" });
      table.aiEmbeddings("Recipe", "vector", { embeddings: ollamaEmbeddings });

      const nbRows = await table
        .hybridSearch("french cuisine", "Dish", "Recipe", 5, {
          embeddingColumn: "vector",
          embeddings: ollamaEmbeddings,
          stemmer: "french",
          k: 1.5,
          b: 0.8,
        })
        .getRowCount();
      expect(nbRows <= 5).toEqual(true);

      await sdb.close();
    });

    test("should perform hybrid search with index creation", async () => {
      const sdb = new SimpleDB();
      const table = sdb.newTable("data");
      table.loadData("test/data/files/recipes.parquet");
      table.removeDuplicates({ on: "Dish" });
      table.removeMissing({ columns: "Recipe" });
      table.aiEmbeddings("Recipe", "vector", { embeddings: ollamaEmbeddings });

      const nbRows = await table
        .hybridSearch("dessert", "Dish", "Recipe", 3, {
          embeddingColumn: "vector",
          embeddings: ollamaEmbeddings,
          createIndex: true,
          verbose: true,
        })
        .getRowCount();
      expect(nbRows <= 3).toEqual(true);

      await sdb.close();
    });

    test("should perform hybrid search with only BM25", async () => {
      const sdb = new SimpleDB();
      const table = sdb.newTable("data");
      table.loadData("test/data/files/recipes.parquet");
      table.removeDuplicates({ on: "Dish" });
      table.removeMissing({ columns: "Recipe" });

      const nbRows = await table
        .hybridSearch("dessert", "Dish", "Recipe", 5, {
          embeddings: ollamaEmbeddings,
          vectorSearch: false, // Disable vector search
          bm25: true, // Enable only BM25
          verbose: true,
        })
        .getRowCount();
      expect(nbRows <= 5).toEqual(true);

      await sdb.close();
    });

    test("should perform hybrid search with only vector search", async () => {
      const sdb = new SimpleDB();
      const table = sdb.newTable("data");
      table.loadData("test/data/files/recipes.parquet");
      table.removeDuplicates({ on: "Dish" });
      table.removeMissing({ columns: "Recipe" });
      table.aiEmbeddings("Recipe", "vector", { embeddings: ollamaEmbeddings });

      const nbRows = await table
        .hybridSearch("healthy breakfast", "Dish", "Recipe", 5, {
          embeddingColumn: "vector",
          embeddings: ollamaEmbeddings,
          vectorSearch: true, // Enable only vector search
          bm25: false, // Disable BM25
          verbose: true,
        })
        .getRowCount();
      expect(nbRows <= 5).toEqual(true);

      await sdb.close();
    });

    test("should throw error when both search methods are disabled", async () => {
      const sdb = new SimpleDB();
      const table = sdb.newTable("data");
      table.loadData("test/data/files/recipes.parquet");
      table.removeDuplicates({ on: "Dish" });
      table.removeMissing({ columns: "Recipe" });

      let errorThrown = false;
      try {
        await table
          .hybridSearch("test", "Dish", "Recipe", 5, {
            embeddings: ollamaEmbeddings,
            vectorSearch: false,
            bm25: false,
          })
          .run();
      } catch (error) {
        errorThrown = true;
        expect(
          (error as Error).message.includes("At least one search method must be enabled"),
        ).toEqual(true);
      }

      expect(errorThrown).toEqual(true);

      await sdb.run();
      await sdb.close();
    });
    test("should perform hybrid search with conjunctive option", async () => {
      const sdb = new SimpleDB();
      const table = sdb.newTable("data");
      table.loadData("test/data/files/recipes.parquet");
      table.removeDuplicates({ on: "Dish" });
      table.removeMissing({ columns: "Recipe" });
      table.aiEmbeddings("Recipe", "vector", { embeddings: ollamaEmbeddings });

      // Run without conjunctive option
      // This will only affect the BM25 part of the search
      const resultsConjunctiveFalse = await table
        .hybridSearch("fennel garlic", "Dish", "Recipe", 10, {
          embeddingColumn: "vector",
          embeddings: ollamaEmbeddings,
          outputTable: "results_conjunctive_false",
        })
        .getRowCount();

      // Run with conjunctive option
      // This will only affect the BM25 part of the search
      const resultsConjunctiveTrue = await table
        .hybridSearch("fennel garlic", "Dish", "Recipe", 10, {
          embeddingColumn: "vector",
          embeddings: ollamaEmbeddings,
          conjunctive: true,
          outputTable: "results_conjunctive_true",
        })
        .getRowCount();

      expect(resultsConjunctiveFalse > 0 && resultsConjunctiveTrue > 0).toEqual(true);

      await sdb.close();
    });

    test("should perform hybrid search with custom BM25 options", async () => {
      const sdb = new SimpleDB();
      const table = sdb.newTable("data");
      table.loadData("test/data/files/recipes.parquet");
      table.removeDuplicates({ on: "Dish" });
      table.removeMissing({ columns: "Recipe" });
      table.aiEmbeddings("Recipe", "vector", { embeddings: ollamaEmbeddings });

      const nbRows = await table
        .hybridSearch("italian food", "Dish", "Recipe", 5, {
          embeddingColumn: "vector",
          stemmer: "none",
          lower: false,
          stripAccents: false,
          embeddings: ollamaEmbeddings,
          verbose: true,
          outputTable: "custom_bm25_results",
        })
        .getRowCount();
      expect(nbRows > 0).toEqual(true);
      expect(nbRows <= 5).toEqual(true);

      await sdb.close();
    });

    test("should perform hybrid search with stopwords", async () => {
      const sdb = new SimpleDB();
      const table = sdb.newTable("data");
      table.loadData("test/data/files/recipes.parquet");
      table.removeDuplicates({ on: "Dish" });
      table.removeMissing({ columns: "Recipe" });
      table.aiEmbeddings("Recipe", "vector", { embeddings: ollamaEmbeddings });

      const nbRows = await table
        .hybridSearch("the a for with dish", "Dish", "Recipe", 5, {
          embeddingColumn: "vector",
          stopwords: "english",
          embeddings: ollamaEmbeddings,
          verbose: true,
          outputTable: "stopwords_results",
        })
        .getRowCount();
      expect(nbRows <= 5).toEqual(true);

      await sdb.close();
    });
  },
);

for (const mode of ["bm25", "vector", "fused"] as const) {
  for (const withScores of [false, true]) {
    for (const inPlace of [false, true]) {
      test(`hybridSearch preserves ${mode} rank (scores=${withScores}, inPlace=${inPlace})`, async () => {
        const sdb = new SimpleDB();
        try {
          const table = sdb.newTable("ranking");
          await table
            .loadArray([
              { id: "low's", text: "zebra " + "unrelated ".repeat(100) },
              { id: "high", text: "zebra" },
              { id: "vector", text: "semantic match" },
              ...Array.from({ length: 8 }, (_, i) => ({ id: `noise${i}`, text: "other topic" })),
            ])
            .run();
          const embeddings = {
            provider: "ollama",
            model: "ranking-test",
            cache: false,
            ollama: {
              embeddingEndpoint: "http://ranking.local:11434",
              embed({ input }: { input: unknown }) {
                if (typeof input !== "string") throw new Error("Expected text");
                const vector =
                  input === "zebra"
                    ? [1, 0]
                    : input === "semantic match"
                      ? [0.9, 0.1]
                      : input.startsWith("zebra ")
                        ? [0.8, 0.2]
                        : [0, 1];
                return Promise.resolve({ embeddings: [vector] });
              },
            },
          } as const;
          if (mode !== "bm25") await table.aiEmbeddings("text", "vector", { embeddings }).run();
          const result = table.hybridSearch("zebra", "id", "text", 3, {
            vectorSearch: mode !== "bm25",
            bm25: mode !== "vector",
            vectorMinSimilarity: 0.5,
            embeddingColumn: "vector",
            embeddings,
            ...(inPlace ? {} : { outputTable: "ranked" }),
            ...(withScores
              ? {
                  bm25ScoreColumn: "bm25_score",
                  vectorSimilarityColumn: "vector_score",
                }
              : {}),
          });
          const data = await result.getData();
          expect(data.map((row) => row.id)).toEqual(
            mode === "bm25"
              ? ["high", "low's"]
              : mode === "vector"
                ? ["high", "vector", "low's"]
                : ["high", "low's", "vector"],
          );
          if (withScores) {
            expect(data[0].vector_score).toEqual(mode === "bm25" ? null : 1);
            expect(data[0].bm25_score === null).toEqual(mode === "vector");
            if (mode === "fused") expect(data[2].bm25_score).toEqual(null);
            if (mode !== "bm25") {
              expect(data.find((row) => row.id === "low's")?.vector_score).toEqual(0.9701);
            }
          }
          expect(await table.getRowCount()).toEqual(inPlace ? data.length : 11);
        } finally {
          await sdb.close();
        }
      });
    }
  }
}

test("hybridSearch preserves numeric IDs and empty score schemas", async () => {
  const sdb = new SimpleDB();
  try {
    const table = sdb.newTable("numeric_ranking");
    await table
      .loadArray([
        { id: 1, text: "zebra " + "unrelated ".repeat(100) },
        { id: 2, text: "zebra" },
        ...Array.from({ length: 8 }, (_, i) => ({ id: i + 3, text: "other topic" })),
      ])
      .run();
    const ranked = table.hybridSearch("zebra", "id", "text", 2, {
      vectorSearch: false,
      outputTable: "numeric_results",
    });
    expect(await ranked.getValues("id")).toEqual([2, 1]);
    const empty = table.hybridSearch("nonexistent", "id", "text", 2, {
      vectorSearch: false,
      outputTable: "empty_results",
      bm25ScoreColumn: "bm25_score",
      vectorSimilarityColumn: "vector_score",
    });
    expect(await empty.getData()).toEqual([]);
    const types = await empty.getTypes();
    expect(types.bm25_score).toEqual("DOUBLE");
    expect(types.vector_score).toEqual("DOUBLE");
  } finally {
    await sdb.close();
  }
});

test("hybridSearch preserves fusion tie order independently of score columns", async () => {
  const sdb = new SimpleDB();
  try {
    const table = sdb.newTable("tied_ranking");
    await table
      .loadArray([
        { id: "high", text: "zebra" },
        { id: "low", text: "zebra " + "unrelated ".repeat(100) },
        ...Array.from({ length: 8 }, (_, i) => ({ id: `noise${i}`, text: "other topic" })),
      ])
      .run();
    const embeddings = {
      provider: "ollama",
      model: "ties-test",
      cache: false,
      ollama: {
        embeddingEndpoint: "http://ranking.local:11434",
        embed({ input }: { input: unknown }) {
          if (typeof input !== "string") throw new Error("Expected text");
          return Promise.resolve({
            embeddings: [
              input === "zebra" ? [0.8, 0.2] : input.startsWith("zebra ") ? [1, 0] : [0, 1],
            ],
          });
        },
      },
    } as const;
    await table.aiEmbeddings("text", "text_embeddings", { embeddings }).run();
    for (const withScores of [false, true]) {
      const results = table.hybridSearch("zebra query", "id", "text", 2, {
        outputTable: `ties_${withScores}`,
        embeddingColumn: "text_embeddings",
        embeddings,
        ...(withScores
          ? {
              bm25ScoreColumn: "bm25_score",
              vectorSimilarityColumn: "vector_score",
            }
          : {}),
      });
      // The reversed search lists tie under RRF; preserve the fusion's
      // stable vector-first tie order, rather than source or BM25 order.
      expect(await results.getValues("id")).toEqual(["low", "high"]);
      expect(await results.getColumns()).toEqual([
        "id",
        "text",
        "text_embeddings",
        ...(withScores ? ["vector_score", "bm25_score"] : []),
      ]);
    }
  } finally {
    await sdb.close();
  }
});

test("hybridSearch checks both scores before embedding, indexing or writing a named table", async () => {
  const sdb = new SimpleDB();
  try {
    const client = new FakeOllamaEmbeddingClient("http://scores.local", [1, 0]);
    await sdb.customQuery("CREATE TABLE hits AS SELECT 42 AS marker");
    const table = sdb
      .newTable("items")
      .loadArray([{ id: 1, text: "zebra", vector: [1, 0], value: 3 }], {
        columnTypes: { vector: "FLOAT[2]" },
      })
      .renameColumns({ value: "Quality" });
    for (const [options, error] of [
      [
        { bm25ScoreColumn: "QUALITY", outputTable: "hits" },
        /hybridSearch\(\).*"QUALITY".*removeColumns/,
      ],
      [{ bm25ScoreColumn: "vector", bm25: false }, /"vector".*already exists/],
      [{ vectorSimilarityColumn: "TEXT", vectorSearch: false }, /"TEXT".*already exists/],
      [
        { bm25ScoreColumn: "Score", vectorSimilarityColumn: "score" },
        /"score".*"Score".*same column/,
      ],
      [{ bm25ScoreColumn: "" }, /invalid column name/],
      [{ vectorSimilarityColumn: "bad\0name" }, /invalid column name/],
    ] as const) {
      await expect(
        table
          .hybridSearch("zebra", "id", "text", 1, {
            embeddingColumn: "vector",
            embeddings: { ...ollamaEmbeddings, model: "test", ollama: client },
            createIndex: true,
            ...options,
          })
          .run(),
      ).rejects.toThrow(error);
    }
    expect(client.requests).toBe(0);
    expect(table.indexes).toEqual([]);
    expect(await sdb.customQuery("SELECT * FROM hits", { returnData: true })).toEqual([
      { marker: 42 },
    ]);
  } finally {
    await sdb.close();
  }
});

test("BM25 ranks by relevance while preserving an unrelated score field", async () => {
  const sdb = new SimpleDB();
  try {
    const table = sdb.newTable("items").loadArray([
      { id: 1, text: "orange", score: 99 },
      { id: 2, text: "apple", score: 1 },
    ]);
    const hits = table.hybridSearch("apple", "id", "text", 1, {
      vectorSearch: false,
      outputTable: "hits",
    });
    expect(await hits.getData()).toEqual([{ id: 2, text: "apple", score: 1 }]);
  } finally {
    await sdb.close();
  }
});

for (const mode of ["disabled", "reused", "generated", "regenerated"] as const) {
  test("hybridSearch preserves exact geometry across CRS with vector search " + mode, async () => {
    const { sdb, table, assertGeometry, assertPreserved } = await createAIEnrichmentFixture(12);
    const client = new FakeOllamaEmbeddingClient("http://geometry.local:11434", [1, 0]);
    const embeddings = {
      provider: "ollama",
      model: "geometry-search",
      ollama: client,
      cache: false,
    } as const;
    try {
      if (mode === "reused" || mode === "regenerated") {
        await table
          .aiEmbeddings("text", "text_embeddings", {
            embeddings: {
              ...embeddings,
              model: mode === "reused" ? embeddings.model : "old-model",
            },
          })
          .run();
      }
      const before = client.requests;
      if (mode === "regenerated") table.removeColumns("text_embeddings");
      if (mode === "generated" || mode === "regenerated") {
        await table.aiEmbeddings("text", "text_embeddings", { embeddings }).run();
      }

      const result = table.hybridSearch("row", "i", "text", 3, {
        embeddingColumn: "text_embeddings",
        embeddings,
        vectorSearch: mode !== "disabled",
        outputTable: "geometry_results",
      });
      await result.run();
      expect((await result.getRowCount()) > 0).toEqual(true);
      await assertGeometry(result);

      expect(client.requests - before).toEqual(
        mode === "disabled" ? 0 : mode === "reused" ? 1 : 13,
      );
      await assertGeometry();
      await assertPreserved(mode === "disabled" ? [] : ["text_embeddings"]);
    } finally {
      await sdb.close();
    }
  });
}

test("hybridSearch rejects a geometry embedding-column collision before provider requests", async () => {
  const { sdb, table, assertPreserved } = await createAIEnrichmentFixture(2);
  const client = new FakeOllamaEmbeddingClient("http://geometry.local:11434", [1, 0]);
  const embeddings = {
    provider: "ollama",
    model: "geometry-search",
    ollama: client,
    cache: false,
  } as const;
  try {
    await sdb.customQuery("ALTER TABLE enriched ADD COLUMN text_embeddings GEOMETRY('EPSG:3857')");

    await assertRejects(
      () =>
        table
          .hybridSearch("row", "i", "text", 3, { embeddingColumn: "text_embeddings", embeddings })
          .run(),
      Error,
      "must contain numeric vectors",
    );
    expect(client.requests).toEqual(0);

    expect((await table.getTypes()).text_embeddings).toEqual("GEOMETRY('EPSG:3857')");
    await assertPreserved(["text_embeddings"]);
  } finally {
    await sdb.close();
  }
});

for (const mode of ["bm25", "vector"] as const) {
  test(`hybridSearch ${mode} thresholds filter results and preserve empty score columns`, async () => {
    const sdb = new SimpleDB();
    try {
      const table = sdb
        .newTable("thresholds")
        .loadArray([
          { id: "match", text: "zebra" },
          { id: "weaker", text: "zebra unrelated" },
          ...Array.from({ length: 8 }, (_, i) => ({ id: `noise${i}`, text: "other topic" })),
        ]);
      const base = {
        embeddingColumn: "vector",
        vectorSearch: mode === "vector",
        bm25: mode === "bm25",
        bm25ScoreColumn: "bm25_score",
        vectorSimilarityColumn: "vector_score",
        embeddings: {
          provider: "ollama",
          model: "thresholds",
          cache: false,
          ollama: {
            embeddingEndpoint: "http://thresholds.local:11434",
            embed({ input }: { input: unknown }) {
              if (typeof input !== "string") throw new Error("Expected text");
              return Promise.resolve({ embeddings: [input === "zebra" ? [1, 0] : [0.8, 0.2]] });
            },
          },
        },
      } as const;
      if (base.vectorSearch)
        await table.aiEmbeddings("text", "vector", { embeddings: base.embeddings }).run();
      const ranked = table.hybridSearch("zebra", "id", "text", 10, {
        ...base,
        outputTable: "ranked",
        vectorMinSimilarity: 0.99,
      });
      const rows = await ranked.getData();
      expect(rows.map((row) => row.id)).toEqual(
        mode === "vector" ? ["match"] : ["match", "weaker"],
      );
      if (mode === "vector") expect(rows[0].vector_score).toEqual(1);
      else {
        for (const row of rows) expect(row.bm25_score).toBeGreaterThan(0);
      }
      const empty = table.hybridSearch(
        mode === "vector" ? "no exact match" : "zebra",
        "id",
        "text",
        10,
        {
          ...base,
          outputTable: "empty",
          bm25MinScore: 1000,
          vectorMinSimilarity: 0.99999,
          embeddings: {
            ...base.embeddings,
            ollama: {
              ...base.embeddings.ollama,
              embed() {
                return Promise.resolve({ embeddings: [[0, 1]] });
              },
            },
          },
        },
      );
      // Change the query vector only: stored vectors remain [1,0] / [0.8,0.2].
      expect(await empty.getData()).toEqual([]);
      const types = await empty.getTypes();
      expect(types.bm25_score).toEqual("DOUBLE");
      expect(types.vector_score).toEqual("DOUBLE");
    } finally {
      await sdb.close();
    }
  });
}

test("search never infers a vector column and validates the schema before any model or index work", async () => {
  const sdb = new SimpleDB();
  try {
    const client = new FakeOllamaEmbeddingClient("http://invalid.local", [1, 0]);
    const embeddings = { ...ollamaEmbeddings, model: "test", ollama: client };
    const table = sdb.newTable("invalid");
    await sdb.customQuery(`CREATE TABLE invalid AS SELECT * FROM (VALUES
      (1, 'alpha', [1,0]::FLOAT[2], [1, 0]),
      (2, 'beta', [0,1]::FLOAT[2], [0, 1, 2])
    ) t(id, text, text_embeddings, ragged)`);
    await expect(
      // @ts-expect-error JavaScript callers can omit the required option.
      table.hybridSearch("alpha", "id", "text", 1, { embeddings }).run(),
    ).rejects.toThrow(/embeddingColumn.*aiEmbeddings/);
    for (const [embeddingColumn, error] of [
      ["missing", /"missing".*aiEmbeddings/],
      ["text", /"text".*numeric vectors/],
      ["", /embeddingColumn.*aiEmbeddings/],
    ] as const) {
      await expect(
        table.hybridSearch("alpha", "id", "text", 1, { embeddingColumn, embeddings }).run(),
      ).rejects.toThrow(error);
    }
    await expect(
      table.hybridSearch("alpha", "id", "text", 1, { vectorSearch: false, bm25: false }).run(),
    ).rejects.toThrow(/At least one search method/);
    await expect(
      table
        .hybridSearch("alpha", "id", "text", 1, {
          embeddingColumn: "ragged",
          embeddings,
          createIndex: true,
        })
        .run(),
    ).rejects.toThrow(/fixed-size FLOAT array/);
    expect(client.requests).toBe(0);
    expect(table.indexes).toEqual([]);
    expect(await table.getColumns()).toEqual(["id", "text", "text_embeddings", "ragged"]);
  } finally {
    await sdb.close();
  }
});

test("a query dimension mismatch leaves stored vectors intact and builds neither index", async () => {
  const sdb = new SimpleDB();
  try {
    const client = new FakeOllamaEmbeddingClient("http://dimensions.local", [1, 0, 0]);
    const table = sdb.newTable().loadArray([{ id: 1, text: "alpha", vector: [1, 0] }], {
      columnTypes: { vector: "FLOAT[2]" },
    });
    await expect(
      table
        .hybridSearch("alpha", "id", "text", 1, {
          embeddingColumn: "vector",
          embeddings: { ...ollamaEmbeddings, model: "test", ollama: client },
          createIndex: true,
        })
        .run(),
    ).rejects.toThrow(/"vector".*2 dimensions.*query.*3/);
    expect(client.requests).toBe(1);
    expect(table.indexes).toEqual([]);
    expect(await table.getValues("vector")).toEqual([[1, 0]]);
    expect(await sdb.getTableNames()).not.toContain("__sda_embedding_column_metadata");
  } finally {
    await sdb.close();
  }
});

test("hybridSearch reads external lists without changing their type or storing metadata", async () => {
  const sdb = new SimpleDB();
  try {
    const client = new FakeOllamaEmbeddingClient("http://lists.local", [1, 0]);
    const table = sdb.newTable("external_vectors");
    await sdb.customQuery(`CREATE TABLE external_vectors AS SELECT * FROM (VALUES
      (1, 'alpha', [0, 1]),
      (2, 'beta', [1, 0]),
      (3, 'gamma', NULL)
    ) t(id, text, "audio ""vector")`);
    const result = table.hybridSearch("alpha", "id", "text", 3, {
      embeddingColumn: 'Audio "vector',
      embeddings: { ...ollamaEmbeddings, model: "test", ollama: client },
      bm25: false,
      outputTable: "hits",
    });
    expect(await result.getValues("id")).toEqual([2, 1]);
    expect((await table.getTypes())['audio "vector']).toBe("INTEGER[]");
    expect(await sdb.getTableNames()).not.toContain("__sda_embedding_column_metadata");
    expect(client.requests).toBe(1);
  } finally {
    await sdb.close();
  }
});

test("hybridSearch keeps and reuses each column's HNSW index when switching vectors", async () => {
  const sdb = new SimpleDB();
  try {
    const client = new FakeOllamaEmbeddingClient("http://indexes.local", [1, 0]);
    const embeddings = { ...ollamaEmbeddings, model: "test", ollama: client };
    const table = sdb.newTable("indexed");
    await sdb.customQuery(`CREATE TABLE indexed AS SELECT * FROM (VALUES
      (1, 'alpha', [1,0]::FLOAT[2], [0,1]::FLOAT[2]),
      (2, 'beta', [0,1]::FLOAT[2], [1,0]::FLOAT[2]),
      (3, 'missing', NULL, NULL)
    ) t(id, text, firstVector, secondVector)`);
    const run = vi.spyOn(sdb.connection, "run");
    const both = ["firstVector", "secondVector"];
    for (const [embeddingColumn, createIndex, indexedColumns, ranking] of [
      ["firstVector", true, ["firstVector"], [1, 2]],
      ["FIRSTVECTOR", true, ["firstVector"], [1, 2]],
      ["secondVector", false, ["firstVector"], [2, 1]],
      ["secondVector", true, both, [2, 1]],
      ["firstVector", true, both, [1, 2]],
      ["SECONDVECTOR", true, both, [2, 1]],
    ] as const) {
      run.mockClear();
      const result = table.hybridSearch("alpha", "id", "text", 3, {
        embeddings,
        embeddingColumn,
        bm25: false,
        createIndex,
        outputTable: "matches",
      });
      expect(await result.getValues("id")).toEqual(ranking);
      expect(table.indexes).toMatchObject(
        indexedColumns.map((column) => ({ kind: "vss", column })),
      );
      expect(run.mock.calls.some(([sql]) => sql.includes("DROP INDEX"))).toBe(false);
      if (createIndex) await expectHnswScan(sdb, run.mock.calls);
      await result.removeTable();
    }
  } finally {
    await sdb.close();
  }
});

test.each([false, true])(
  "DuckDB rejects ragged lists without leaving search results (BM25 %s)",
  async (bm25) => {
    const sdb = new SimpleDB();
    try {
      const client = new FakeOllamaEmbeddingClient("http://lists.local", [1, 0]);
      const table = sdb.newTable("lists");
      await sdb.customQuery(`CREATE TABLE lists AS SELECT * FROM (VALUES
      (1, 'alpha', [1,0]), (2, 'beta', [0,1,2])
    ) t(id, text, vector)`);
      await expect(
        table
          .hybridSearch("alpha", "id", "text", 1, {
            embeddingColumn: "vector",
            embeddings: { ...ollamaEmbeddings, model: "test", ollama: client },
            bm25,
          })
          .run(),
      ).rejects.toThrow(/Cannot cast list.*length/i);
      expect(client.requests).toBe(1);
      expect(await table.getRowCount()).toBe(2);
      expect(await sdb.getTableNames()).toEqual(["lists"]);
      expect(sdb.getTables().map(({ name }) => name)).toEqual(["lists"]);
    } finally {
      await sdb.close();
    }
  },
);

test("BM25 follows the selected text and ID across searches on the same source", async () => {
  const sdb = new SimpleDB();
  try {
    const table = sdb.newTable("clips").loadArray([
      { id: 1, clipId: "a", transcript: "apple", caption: "pear" },
      { id: 2, clipId: "b", transcript: "pear", caption: "apple" },
      { id: 3, clipId: "c", transcript: "plum", caption: "plum" },
    ]);
    const search = (id: string, text: string) =>
      table
        .hybridSearch("apple", id, text, 3, {
          vectorSearch: false,
          outputTable: `matches_${id}_${text}`,
        })
        .getValues(id);
    expect(await search("id", "transcript")).toEqual([1]);
    expect(await search("id", "caption")).toEqual([2]);
    expect(await search("clipId", "caption")).toEqual(["b"]);
  } finally {
    await sdb.close();
  }
});

test("vector and hybrid search share query metrics and BM25 alone adds no usage", async () => {
  const sdb = new SimpleDB();
  try {
    const table = sdb.newTable().loadArray([{ id: 1, text: "zebra", vector: [1, 0] }], {
      columnTypes: { vector: "FLOAT[2]" },
    });
    const ollama = new FakeOllamaEmbeddingClient("http://metrics.local:11434", [1, 0]);
    const embeddings = {
      provider: "ollama",
      model: "shared-metrics",
      ollama,
      cache: true,
    } as const;
    const metrics = {};
    await table
      .aiVectorSimilarity("zebra", "vector", 1, { embeddings, metrics, outputTable: "similar" })
      .run();
    expect(metrics).toMatchObject({ totalRequests: 1, totalCacheHits: 0, totalErrors: 0 });
    await table
      .hybridSearch("zebra", "id", "text", 1, {
        embeddingColumn: "vector",
        embeddings,
        metrics,
        outputTable: "combined",
      })
      .run();
    expect(ollama.requests).toBe(1);
    expect(metrics).toMatchObject({ totalRequests: 1, totalCacheHits: 1, totalErrors: 0 });
    const totals = { ...metrics };
    await table.hybridSearch("zebra", "id", "text", 1, { vectorSearch: false, metrics }).run();
    expect(metrics).toEqual(totals);
  } finally {
    await sdb.close();
  }
});
