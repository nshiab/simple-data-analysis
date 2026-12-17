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
      const search = await prepareVectorSearch(
        simpleTable,
        await simpleTable.getTypes(),
        text,
        column,
        nbResults,
        options,
      );
      await search();
      await copyEmbeddingMetadata(simpleTable, outputTable);
    },
  });
  return outputTable;
}

// Complete validation and query embedding before either index is touched in hybrid search.
export async function prepareVectorSearch(
  simpleTable: SimpleTable,
  types: Record<string, string>,
  text: string,
  requested: string | undefined,
  nbResults: number,
  options: AIVectorSimilarityOptions,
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
  const { getEmbeddingIdentity } = await import("@nshiab/journalism-ai");
  const savedDimensions = await checkEmbeddingIdentity(
    simpleTable,
    column,
    getEmbeddingIdentity(resolveEmbeddingOptions(options.embeddings)),
  );
  const dimensions =
    savedDimensions !== undefined && vectorType[1]
      ? Number(vectorType[1])
      : await externalVectorDimensions(simpleTable, column);
  if (savedDimensions !== undefined && savedDimensions !== dimensions) {
    throw new Error(
      `Embedding column ${name} has ${dimensions} dimensions but aiEmbeddings() recorded ${savedDimensions}.`,
    );
  }
  const { default: getEmbedding } = await import("../helpers/getEmbedding.ts");
  const { embedding: textEmbedding } = await getEmbedding(text, {
    embeddings: options.embeddings,
    verbose: options.verbose,
  });

  if (dimensions !== textEmbedding.length) {
    throw new Error(
      `Embedding column ${name} has ${dimensions} dimensions but the query has ${textEmbedding.length}. Use the same embedding model for both.`,
    );
  }

  if (!textEmbedding.every(Number.isFinite) || !textEmbedding.some((value) => value !== 0)) {
    throw new Error("The query embedding must be a nonzero vector of finite numbers.");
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

// Validate untracked vectors in DuckDB in a single pass before sending the query.
// aiEmbeddings() records dimensions on fixed-size columns, so searches on those
// columns can use the index without scanning the vectors first.
async function externalVectorDimensions(table: SimpleTable, column: string): Promise<number> {
  const name = quoteIdentifier(column);
  const rows = await table.sdb.customQuery(
    `SELECT min(size) AS shortest, max(size) AS longest,
       bool_or(norm IS NULL OR NOT isfinite(norm) OR norm = 0) AS invalid
     FROM (
       SELECT len(${name}) AS size,
         try(list_inner_product(${name}::FLOAT[], ${name}::FLOAT[])) AS norm
       FROM ${quoteIdentifier(table.name)} WHERE ${name} IS NOT NULL
     ) AS vectors`,
    { returnData: true },
  );
  const summary = rows?.[0];
  if (!summary?.shortest || summary.shortest !== summary.longest) {
    throw new Error(
      `Embedding column ${name} requires nonempty vectors with consistent dimensions.`,
    );
  }
  if (summary.invalid) {
    throw new Error(
      `Embedding column ${name} requires nonzero vectors of finite numbers without null elements.`,
    );
  }
  return Number(summary.shortest);
}
