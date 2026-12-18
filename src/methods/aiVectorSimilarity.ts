import { type AIMetrics, runSingleAIRequest } from "../helpers/initializeAIMetrics.ts";
import type { SimpleTable } from "../index.ts";
import {
  assertNewColumns,
  mergeOptions,
  queryDB,
  queueAsyncBarrier,
  quoteIdentifier,
} from "@nshiab/simple-data-analysis-core/helpers";
import embeddingColumnName from "../helpers/embeddingColumnName.ts";
import { type EmbeddingOptions, snapshotAIOptions } from "../helpers/aiOptions.ts";

/**
 * Options for embedding a query and finding similar table rows.
 *
 * @example
 * ```ts
 * const options: AIVectorSimilarityOptions = {
 *   embeddings: { provider: "gemini" },
 *   minSimilarity: 0.7,
 * };
 * ```
 */
export type AIVectorSimilarityOptions = {
  /** Options used to embed the query text. */
  embeddings?: EmbeddingOptions;
  /** Creates a vector-similarity index on the stored embedding column. */
  createIndex?: boolean;
  /** Replaces an existing vector-similarity index when creating one. */
  overwriteIndex?: boolean;
  /** Accumulates usage for the query embedding. */
  metrics?: Partial<AIMetrics>;
  /** Writes results to a new table instead of replacing the current table. */
  outputTable?: string;
  /** Logs embedding and index activity when enabled. */
  verbose?: boolean;
  /** Candidate count used while constructing the vector index. */
  efConstruction?: number;
  /** Candidate count used while searching the vector index. */
  efSearch?: number;
  /** Maximum number of graph neighbors retained by the vector index. */
  M?: number;
  /** Minimum cosine similarity required for a row to be returned. */
  minSimilarity?: number;
  /** A custom score column name, or true for "similarity"; false or omitted adds no score. */
  similarityColumn?: string | boolean;
};

export default function aiVectorSimilarity(
  simpleTable: SimpleTable,
  text: string,
  column: string,
  nbResults: number,
  options: AIVectorSimilarityOptions = {},
): SimpleTable {
  options = snapshotAIOptions(options);
  const outputTable =
    options.outputTable === undefined ? simpleTable : simpleTable.sdb.newTable(options.outputTable);
  queueAsyncBarrier(outputTable, {
    method: "aiVectorSimilarity()",
    parameters: { text, column, nbResults, outputTable: options.outputTable },
    execute: async () => {
      const types = await simpleTable.getTypes();
      const similarityColumn =
        options.similarityColumn === true
          ? "similarity"
          : options.similarityColumn === false
            ? undefined
            : options.similarityColumn;
      if (similarityColumn !== undefined) {
        if (typeof similarityColumn !== "string") {
          throw new Error("aiVectorSimilarity() similarityColumn must be a string or boolean.");
        }
        assertNewColumns(types, [similarityColumn], "aiVectorSimilarity()");
      }
      const search = await prepareVectorSearch(simpleTable, types, text, column, nbResults, {
        ...options,
        similarityColumn,
      });
      await search();
    },
  });
  return outputTable;
}

// Check the schema and embed the query before hybrid search changes either index.
export async function prepareVectorSearch(
  simpleTable: SimpleTable,
  types: Record<string, string>,
  text: string,
  requested: string | undefined,
  nbResults: number,
  options: AIVectorSimilarityOptions & { similarityColumn?: string },
) {
  if (typeof requested !== "string" || !requested || requested.includes("\0")) {
    throw new Error(
      "Vector search requires an existing embeddingColumn. Create it with aiEmbeddings() or set vectorSearch: false for BM25 only.",
    );
  }
  const column = embeddingColumnName(Object.keys(types), requested);
  const name = quoteIdentifier(column);
  if (!Object.hasOwn(types, column)) {
    throw new Error(
      `Embedding column ${name} does not exist. Create it with aiEmbeddings() before searching.`,
    );
  }
  const type = types[column];
  const vectorType =
    /^(?:FLOAT|DOUBLE|U?(?:TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT)|DECIMAL\(\d+,\d+\))\[(\d*)\]$/.exec(
      type,
    );
  if (!vectorType) {
    throw new Error(
      `Embedding column ${name} must contain numeric vectors. Found ${type}. Create vectors with aiEmbeddings() before searching.`,
    );
  }
  if (options.createIndex && !/^FLOAT\[\d+\]$/.test(type)) {
    throw new Error(
      `An HNSW index requires a fixed-size FLOAT array. Convert ${name} first or omit createIndex.`,
    );
  }
  const { default: getEmbedding } = await import("../helpers/getEmbedding.ts");
  const { embedding: textEmbedding } = await runSingleAIRequest(options.metrics, (tracking) =>
    getEmbedding(text, {
      ...tracking,
      embeddings: options.embeddings,
      verbose: options.verbose,
    }),
  );

  // Fixed arrays declare their length. DuckDB checks list lengths during the search.
  const dimensions = vectorType[1];
  if (dimensions !== "" && Number(dimensions) !== textEmbedding.length) {
    throw new Error(
      `Embedding column ${name} has ${dimensions} dimensions but the query has ${textEmbedding.length}. Use the same embedding model for both.`,
    );
  }

  if (options.createIndex) {
    simpleTable.createVssIndex(column, {
      overwrite: options.overwriteIndex,
      verbose: options.verbose,
      efConstruction: options.efConstruction,
      efSearch: options.efSearch,
      M: options.M,
    });
    await simpleTable.run();
  }

  const targetVector = `${JSON.stringify(textEmbedding)}::FLOAT[${textEmbedding.length}]`;
  const columnVector = `${name}::FLOAT[${textEmbedding.length}]`;
  const distanceFunction = `array_cosine_distance(${columnVector}, ${targetVector})`;

  const thresholdClause =
    options.minSimilarity !== undefined
      ? `WHERE ${distanceFunction} <= ${1 - options.minSimilarity}`
      : `WHERE ${name} IS NOT NULL`;

  // Projecting the score before LIMIT prevents DuckDB from using an HNSW index.
  const nearest = `SELECT * FROM ${quoteIdentifier(simpleTable.name)}
    ${thresholdClause}
    ORDER BY ${distanceFunction} ASC
    LIMIT ${nbResults}`;
  const { similarityColumn } = options;
  const search =
    similarityColumn === undefined
      ? nearest
      : `SELECT *, (1 - ${distanceFunction}) AS ${quoteIdentifier(similarityColumn)}
         FROM (${nearest}) AS ranked`;

  return async () => {
    await queryDB(
      simpleTable,
      `CREATE OR REPLACE TABLE ${quoteIdentifier(options.outputTable ?? simpleTable.name)} AS ${search};`,
      mergeOptions(simpleTable, {
        table: simpleTable.name,
        method: "aiVectorSimilarity()",
        parameters: {
          text,
          column,
          nbResults,
          minSimilarity: options.minSimilarity,
          similarityColumn: options.similarityColumn, // Include in merged options log
          table: options.outputTable ?? simpleTable.name,
        },
      }),
    );
  };
}
