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

function checkPublicMethodOptions(table: SimpleTable): void {
  const embeddingsTable: SimpleTable = table
    .aiEmbeddings("text", "text_embeddings", {
      embeddings: vertexOptions,
      errorColumn: "embedding_error",
      retry: 2,
      retryCheck: (error) => Promise.resolve(error instanceof Error),
      logProgress: true,
      verbose: true,
    })
    .selectColumns("*");
  const vectorTable: SimpleTable = table
    .aiVectorSimilarity("query", "text_embeddings", 5)
    .selectColumns("*");
  const hybridTable: SimpleTable = table
    .hybridSearch("query", "id", "text", 5, {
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
  table.aiEmbeddings("path", "embedding", { file: { type: "auto", videoMetadata: { fps: 1 } } });
  table.aiEmbeddings("path", "embedding", {
    // @ts-expect-error The positional input column identifies the file.
    file: { column: "path" },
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
  const queryTable: SimpleTable = table.aiQuery("select rows").selectColumns("*");
  const sheetTable: SimpleTable = table.loadSheet("https://example.com/sheet").selectColumns("*");
  const dwTable: SimpleTable = table.loadDatawrapper("chart-id").selectColumns("*");
  const geoDwTable: SimpleTable = table.loadGeoDatawrapper("map-id").selectColumns("*");
  void [embeddingsTable, vectorTable, hybridTable, queryTable, sheetTable, dwTable, geoDwTable];

  void table
    .aiEmbeddings("text", "text_embeddings", {
      embeddings: vertexOptions,
    })
    .run();
  void table
    .hybridSearch("query", "id", "text", 5, {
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
void checkPublicMethodOptions;

function checkPolymorphicBuilderTypes(table: _SpecializedTable): void {
  table.aiEmbeddings("text", "text_embeddings").specializedMethod();
  table.aiVectorSimilarity("query", "text_embeddings", 5).specializedMethod();
  table.hybridSearch("query", "id", "text", 5).specializedMethod();
  table.aiQuery("select rows").specializedMethod();
  table.loadSheet("https://example.com/sheet").specializedMethod();
  table.loadDatawrapper("chart-id").specializedMethod();
  table.loadGeoDatawrapper("map-id").specializedMethod();

  table
    .aiVectorSimilarity("query", "text_embeddings", 5, { outputTable: "vector-output" })
    .specializedMethod();
  table
    .hybridSearch("query", "id", "text", 5, { outputTable: "hybrid-output" })
    .specializedMethod();
  table
    .aiQuery("select rows", {
      outputTable: "query-output",
    })
    .specializedMethod();
}
void checkPolymorphicBuilderTypes;

test("public AI methods preserve provider-specific embedding options", () => {
  expect([environmentOptions, geminiOptions, vertexOptions, ollamaOptions].length).toEqual(4);
});

test("row generation and embeddings accept the same optional metrics", () => {
  type RowOptions = NonNullable<Parameters<SimpleTable["aiRowByRow"]>[3]>;
  type EmbeddingOptions = NonNullable<Parameters<SimpleTable["aiEmbeddings"]>[2]>;
  expectTypeOf<RowOptions["metrics"]>().toEqualTypeOf<EmbeddingOptions["metrics"]>();
  expectTypeOf<RowOptions["metrics"]>().toEqualTypeOf<
    | {
        totalRequests?: number;
        totalCacheHits?: number;
        totalErrors?: number;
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
