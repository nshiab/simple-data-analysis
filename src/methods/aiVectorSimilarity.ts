import resolveEmbeddingOptions from "../helpers/resolveEmbeddingOptions.ts";
import type { SimpleTable } from "../index.ts";
import {
  mergeOptions,
  queryDB,
  queueAsyncBarrier,
  quoteIdentifier,
} from "@nshiab/simple-data-analysis-core/helpers";
import {
  checkEmbeddingIdentity,
  copyEmbeddingMetadata,
  embeddingColumnName,
} from "../helpers/ensureEmbeddingColumn.ts";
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
      const { getEmbeddingIdentity } = await import("@nshiab/journalism-ai");
      const actualColumn = await embeddingColumnName(simpleTable, column);
      await checkEmbeddingIdentity(
        simpleTable,
        actualColumn,
        getEmbeddingIdentity(resolveEmbeddingOptions(options.embeddings)),
      );
      await runAIVectorSimilarity(simpleTable, text, actualColumn, nbResults, options);
      await copyEmbeddingMetadata(simpleTable, outputTable);
    },
  });
  return outputTable;
}

/** @internal */
export async function runAIVectorSimilarity(
  simpleTable: SimpleTable,
  text: string,
  column: string,
  nbResults: number,
  options: AIVectorSimilarityOptions,
): Promise<void> {
  const types = await simpleTable.getTypes();
  const similarityColumn =
    options.similarityColumn === true
      ? "similarity"
      : options.similarityColumn === false
        ? undefined
        : options.similarityColumn;
  if (similarityColumn !== undefined) {
    if (
      typeof similarityColumn !== "string" ||
      similarityColumn.length === 0 ||
      similarityColumn.includes("\0")
    ) {
      throw new Error(
        "aiVectorSimilarity() output column names must be nonempty strings without null characters.",
      );
    }
    // DuckDB folds ASCII letters only, including in quoted identifiers.
    const folded = similarityColumn.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
    if (
      Object.keys(types).some(
        (name) => name.replace(/[A-Z]/g, (letter) => letter.toLowerCase()) === folded,
      )
    ) {
      throw new Error(
        `aiVectorSimilarity() cannot create ${quoteIdentifier(
          similarityColumn,
        )} because that column already exists. Remove it first or choose a different name.`,
      );
    }
  }

  const { default: getEmbedding } = await import("../helpers/getEmbedding.ts");
  const { embedding: textEmbedding } = await getEmbedding(text, {
    embeddings: options.embeddings,
    verbose: options.verbose,
  });

  if (types[column] !== `FLOAT[${textEmbedding.length}]`) {
    await simpleTable.sdb.customQuery(
      `ALTER TABLE "${simpleTable.name}" ADD COLUMN "${column}_fixed_floatType" FLOAT[${textEmbedding.length}];
      UPDATE "${simpleTable.name}" SET "${column}_fixed_floatType" = "${column}"::FLOAT[${textEmbedding.length}];
      ALTER TABLE "${simpleTable.name}" DROP COLUMN "${column}";
      ALTER TABLE "${simpleTable.name}" RENAME COLUMN "${column}_fixed_floatType" TO "${column}";`,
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
  }

  const targetVector = `${JSON.stringify(textEmbedding)}::FLOAT[${textEmbedding.length}]`;
  const columnVector = `"${column}"::FLOAT[${textEmbedding.length}]`;
  const distanceFunction = `array_cosine_distance(${columnVector}, ${targetVector})`;

  const thresholdClause =
    options.minSimilarity !== undefined
      ? `WHERE ${distanceFunction} <= ${1 - options.minSimilarity}`
      : "";

  // Projecting the score before LIMIT prevents DuckDB from using an HNSW index.
  const nearest = `SELECT * FROM ${quoteIdentifier(simpleTable.name)}
    ${thresholdClause}
    ORDER BY ${distanceFunction} ASC
    LIMIT ${nbResults}`;
  const search =
    similarityColumn === undefined
      ? nearest
      : `SELECT *, (1 - ${distanceFunction}) AS ${quoteIdentifier(similarityColumn)}
         FROM (${nearest}) AS ranked`;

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
}
