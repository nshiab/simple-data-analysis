import { test, expect, expectTypeOf } from "vite-plus/test";
import { readFile } from "node:fs/promises";

import SimpleTable from "../../../src/class/SimpleTable.ts";

class _SpecializedTable extends SimpleTable {
  specializedMethod(): this {
    return this;
  }
}

const environmentOptions = {
  model: "environment-model",
  cache: true,
};
const geminiOptions = {
  provider: "gemini",
  model: "gemini-model",
  apiKey: "key",
} as const;
const vertexOptions = {
  provider: "gemini",
  vertex: true,
  model: "vertex-model",
  project: "project",
  location: "location",
} as const;
const ollamaOptions = {
  provider: "ollama",
  model: "ollama-model",
  contextWindow: 8_192,
} as const;

function _checkPublicMethodOptions(table: SimpleTable): void {
  const _embeddingsTable: SimpleTable = table
    .aiEmbeddings("text", "text_embeddings", {
      embeddings: vertexOptions,
      errorColumn: "embedding_error",
      retry: 2,
      retryCheck: (error) => Promise.resolve(error instanceof Error),
      logProgress: true,
      verbose: true,
    })
    .selectColumns("*");
  const _vectorTable: SimpleTable = table
    .aiVectorSimilarity("query", "text_embeddings", 5)
    .selectColumns("*");
  const _hybridTable: SimpleTable = table
    .hybridSearch("query", "id", "text", 5, {
      embeddingColumn: "text_embeddings",
      embeddings: ollamaOptions,
    })
    .selectColumns("*");
  table.aiRowByRow("text", "label", "Classify", {
    processResponse: async (response) => response,
  });
  table.aiRowByRow(["path", "title"], "summary", "Describe the video", {
    file: { column: "path", type: "video", videoMetadata: { endOffset: "5s", fps: 0.5 } },
    generation: { provider: undefined, vertex: true },
  });
  table.aiRowByRow("path", "summary", "Describe the file", {
    file: { column: "path" },
  });
  table.aiEmbeddings("path", "embedding", { file: true });
  table.aiEmbeddings("text", "embedding", {
    embeddings: {
      provider: "gemini",
      // @ts-expect-error Logging belongs to SDA's top-level options.
      verbose: true,
    },
  });
  table.aiEmbeddings("text", "embedding", {
    embeddings: {
      provider: "ollama",
      ollama: {
        embeddingEndpoint: "http://local.test",
        async embed({ input }) {
          expectTypeOf(input).toEqualTypeOf<
            | string
            | string[]
            | { image: string }
            | { audio: string }
            | { video: string }
            | { pdf: string }
          >();
          if (typeof input !== "string") throw new Error("Expected text");
          return { embeddings: [[input.length]] };
        },
      },
    },
  });
  table.aiEmbeddings("path", "embedding", { file: { type: "auto", videoMetadata: { fps: 1 } } });
  table.aiEmbeddings("path", "embedding", {
    file: true,
    embeddings: {
      provider: "ollama",
      ollama: {
        embeddingEndpoint: "http://local.test",
        async embed({ input }) {
          expectTypeOf(input).toEqualTypeOf<
            | string
            | string[]
            | { image: string }
            | { audio: string }
            | { video: string }
            | { pdf: string }
          >();
          return { embeddings: [[1]], prompt_eval_count: 2, total_duration: 500_000 };
        },
      },
    },
  });
  table.aiEmbeddings("path", "embedding", {
    // @ts-expect-error The positional input column identifies the file.
    file: { column: "path" },
  });
  table.aiEmbeddings("path", "embedding", {
    // @ts-expect-error Explicit file types still use the positional column.
    file: { type: "image", column: "path" },
  });
  table.aiEmbeddings("path", "embedding", {
    // @ts-expect-error File types are media categories, not extensions.
    file: { type: "png" },
  });
  table.aiEmbeddings("path", "embedding", {
    // @ts-expect-error Frame sampling rates must be numbers.
    file: { type: "video", videoMetadata: { fps: "2" } },
  });
  table.aiRowByRow("text", "label", "Classify", {
    // @ts-expect-error An explicit Gemini provider cannot use Ollama's context window.
    generation: { provider: "gemini", contextWindow: 8_192 },
  });
  table.aiRowByRow("text", "label", "Classify", {
    // @ts-expect-error Validation now uses the single processResponse callback.
    test: () => {},
  });
  table.aiRowByRow("text", "label", "Classify", {
    generation: {
      provider: "gemini",
      // @ts-expect-error Row processing belongs in the top-level callback.
      processResponse: (response: unknown) => response,
    },
  });
  table.aiQuery("select rows", {
    generation: {
      provider: "ollama",
      // @ts-expect-error SDA owns the SQL response processing.
      processResponse: (response: unknown) => response,
    },
  });
  const _queryTable: SimpleTable = table.aiQuery("select rows").selectColumns("*");
  const _sheetTable: SimpleTable = table.loadSheet("https://example.com/sheet").selectColumns("*");
  const _dwTable: SimpleTable = table.loadDatawrapper("chart-id").selectColumns("*");
  const _geoDwTable: SimpleTable = table.loadGeoDatawrapper("map-id").selectColumns("*");

  void table
    .aiEmbeddings("text", "text_embeddings", {
      embeddings: vertexOptions,
    })
    .run();
  void table
    .hybridSearch("query", "id", "text", 5, {
      embeddingColumn: "text_embeddings",
      embeddings: ollamaOptions,
    })
    .run();
  void table
    .aiEmbeddings("text", "text_embeddings", {
      embeddings: {
        provider: "ollama",
        // @ts-expect-error SDA methods preserve upstream provider restrictions.
        apiKey: "key",
      },
    })
    .run();
  void table
    .hybridSearch("query", "id", "text", 5, {
      embeddingColumn: "text_embeddings",
      embeddings: {
        provider: "gemini",
        // @ts-expect-error SDA methods preserve upstream provider restrictions.
        contextWindow: 8_192,
      },
    })
    .run();
  void table
    .aiEmbeddings("text", "text_embeddings", {
      // @ts-expect-error Environment-selected requests expose common fields only.
      embeddings: {
        contextWindow: 8_192,
      },
    })
    .run();
}

function _checkPolymorphicBuilderTypes(table: _SpecializedTable): void {
  table.aiEmbeddings("text", "text_embeddings").specializedMethod();
  table.aiVectorSimilarity("query", "text_embeddings", 5).specializedMethod();
  table.hybridSearch("query", "id", "text", 5, { vectorSearch: false }).specializedMethod();
  // @ts-expect-error Vector retrieval requires an explicit existing column.
  table.hybridSearch("query", "id", "text", 5);
  // @ts-expect-error aiRAG defaults to vector retrieval too.
  void table.aiRAG("query", "id", "text", 5, {});
  void table.aiRAG("query", "id", "text", 5, { vectorSearch: false });
  table.hybridSearch("query", "id", "text", 5, {
    embeddingColumn: "vector",
    // @ts-expect-error Document concurrency belongs to aiEmbeddings().
    embeddingsConcurrency: 5,
  });
  table.aiQuery("select rows").specializedMethod();
  table.loadSheet("https://example.com/sheet").specializedMethod();
  table.loadDatawrapper("chart-id").specializedMethod();
  table.loadGeoDatawrapper("map-id").specializedMethod();

  table
    .aiVectorSimilarity("query", "text_embeddings", 5, { outputTable: "vector-output" })
    .specializedMethod();
  table
    .hybridSearch("query", "id", "text", 5, {
      embeddingColumn: "vector",
      outputTable: "hybrid-output",
    })
    .specializedMethod();
  table
    .aiQuery("select rows", {
      outputTable: "query-output",
    })
    .specializedMethod();
}

test("public AI methods preserve provider-specific embedding options", () => {
  expect([environmentOptions, geminiOptions, vertexOptions, ollamaOptions].length).toEqual(4);
});

test("all AI methods accept the same optional metrics", () => {
  type RowOptions = NonNullable<Parameters<SimpleTable["aiRowByRow"]>[3]>;
  type EmbeddingOptions = NonNullable<Parameters<SimpleTable["aiEmbeddings"]>[2]>;
  type VectorOptions = NonNullable<Parameters<SimpleTable["aiVectorSimilarity"]>[3]>;
  type HybridOptions = Parameters<SimpleTable["hybridSearch"]>[4];
  type RAGOptions = Parameters<SimpleTable["aiRAG"]>[4];
  type QueryOptions = NonNullable<Parameters<SimpleTable["aiQuery"]>[1]>;
  expectTypeOf<RowOptions["metrics"]>().toEqualTypeOf<EmbeddingOptions["metrics"]>();
  expectTypeOf<RowOptions["metrics"]>().toEqualTypeOf<VectorOptions["metrics"]>();
  expectTypeOf<RowOptions["metrics"]>().toEqualTypeOf<HybridOptions["metrics"]>();
  expectTypeOf<RowOptions["metrics"]>().toEqualTypeOf<RAGOptions["metrics"]>();
  expectTypeOf<RowOptions["metrics"]>().toEqualTypeOf<QueryOptions["metrics"]>();
  expectTypeOf<RowOptions["metrics"]>().toEqualTypeOf<
    | {
        totalRequests?: number;
        totalCacheHits?: number;
        totalRetries?: number;
        totalErrors?: number;
        totalFailures?: number;
        totalInputTokens?: number;
        totalOutputTokens?: number;
        totalCost?: number;
        totalUncachedCost?: number;
        totalDurationMs?: number;
      }
    | undefined
  >();
});

test("the public index does not export type aliases", async () => {
  const indexSource = await readFile(new URL("../../../src/index.ts", import.meta.url), "utf8");
  expect(/\bexport\s+type\b/.test(indexSource)).toEqual(false);
});
