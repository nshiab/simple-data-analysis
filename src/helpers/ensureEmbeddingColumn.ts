import type { EmbeddingIdentity } from "./aiOptions.ts";
import { quoteIdentifier } from "@nshiab/simple-data-analysis-core/helpers";
import type SimpleTable from "../class/SimpleTable.ts";

const METADATA_TABLE = "__sda_embedding_column_metadata";
const METADATA_SCHEMA_VERSION = 1;

type EmbeddingColumnMetadata = {
  source_column: string;
  identity_json: string;
  dimensions: number;
  schema_version: number;
};

function quoteLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

async function ensureMetadataTable(table: SimpleTable): Promise<void> {
  await table.sdb.customQuery(
    `CREATE TABLE IF NOT EXISTS ${quoteIdentifier(METADATA_TABLE)} (
      table_name VARCHAR NOT NULL,
      embedding_column VARCHAR NOT NULL,
      source_column VARCHAR NOT NULL,
      identity_json VARCHAR NOT NULL,
      dimensions INTEGER NOT NULL,
      schema_version INTEGER NOT NULL,
      PRIMARY KEY (table_name, embedding_column)
    );`,
  );
}

/** DuckDB compares identifiers without regard to ASCII case, even in quotes. */
export async function embeddingColumnName(table: SimpleTable, requested: string) {
  const fold = (name: string) => name.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
  const folded = fold(requested);
  return (await table.getColumns()).find((name) => fold(name) === folded) ?? requested;
}

/** Both search methods project every source column into named result tables. */
export async function copyEmbeddingMetadata(table: SimpleTable, output: SimpleTable) {
  if (table === output || !(await table.sdb.getTableNames()).includes(METADATA_TABLE)) return;
  const metadata = quoteIdentifier(METADATA_TABLE);
  await table.sdb.customQuery(
    `DELETE FROM ${metadata} WHERE table_name = ${quoteLiteral(output.name)};
    INSERT INTO ${metadata}
    SELECT ${quoteLiteral(output.name)}, embedding_column, source_column, identity_json, dimensions, schema_version
    FROM ${metadata} WHERE table_name = ${quoteLiteral(table.name)};`,
  );
}

async function readMetadata(table: SimpleTable, embeddingColumn: string) {
  const rows = (await table.sdb.customQuery(
    `SELECT source_column, identity_json, dimensions, schema_version
    FROM ${quoteIdentifier(METADATA_TABLE)}
    WHERE table_name = ${quoteLiteral(table.name)}
      AND embedding_column = ${quoteLiteral(embeddingColumn)};`,
    { returnData: true },
  )) as EmbeddingColumnMetadata[];
  const row = rows[0];
  if (!row) return undefined;
  // Text columns keep their original identity format. A file marker survives
  // reopening the database without storing paths, clip settings or credentials.
  const stored = JSON.parse(row.identity_json) as {
    file?: boolean;
    identity?: EmbeddingIdentity;
  } | null;
  const file = stored?.file === true;
  return {
    ...row,
    file,
    identity_json: file ? JSON.stringify(stored.identity) : row.identity_json,
  };
}

/** Direct vector searches also accept externally supplied vectors without metadata. */
export async function checkEmbeddingIdentity(
  table: SimpleTable,
  embeddingColumn: string,
  identity: EmbeddingIdentity,
): Promise<void> {
  if (!(await table.sdb.getTableNames()).includes(METADATA_TABLE)) return;
  const metadata = await readMetadata(table, embeddingColumn);
  if (metadata?.identity_json && metadata.identity_json !== JSON.stringify(identity)) {
    throw new Error(
      `The query and "${embeddingColumn}" use different embedding settings. Use matching settings or rerun aiEmbeddings() to rebuild the column.`,
    );
  }
}

async function deleteMetadata(table: SimpleTable, embeddingColumn: string): Promise<void> {
  await table.sdb.customQuery(
    `DELETE FROM ${quoteIdentifier(METADATA_TABLE)}
    WHERE table_name = ${quoteLiteral(table.name)}
      AND embedding_column = ${quoteLiteral(embeddingColumn)};`,
  );
}

async function getDimensions(table: SimpleTable, embeddingColumn: string): Promise<number> {
  const type = (await table.getTypes())[embeddingColumn];
  const fixedSize = type?.match(/\[(\d+)\]$/)?.[1];
  if (fixedSize !== undefined) {
    return Number(fixedSize);
  }
  // An all-null generated column has no vector dimensions. Avoid reading it
  // into JavaScript merely to discover that every request failed.
  if (!type?.endsWith("[]")) return 0;
  const values = await table.getValues(embeddingColumn);
  const vector = values.find(Array.isArray);
  return vector?.length ?? 0;
}

async function dropManagedVssIndexes(table: SimpleTable): Promise<void> {
  const indexes = (await table.sdb.customQuery(
    `SELECT index_name FROM duckdb_indexes()
    WHERE table_name = ${quoteLiteral(table.name)};`,
    { returnData: true },
  )) as { index_name: string }[];
  const managedIndexes = indexes.filter(({ index_name }) =>
    index_name.startsWith("vss_cosine_index_"),
  );
  for (const { index_name } of managedIndexes) {
    await table.sdb.customQuery(`DROP INDEX IF EXISTS ${quoteIdentifier(index_name)};`);
  }
  // Table replacement can remove physical indexes while leaving their
  // registered definitions behind. Clear those definitions as well.
  const dropped = new Set(managedIndexes.map(({ index_name }) => index_name));
  table.indexes = table.indexes.filter((index) => !dropped.has(index.name) && index.kind !== "vss");
}

async function writeMetadata(
  table: SimpleTable,
  sourceColumn: string,
  embeddingColumn: string,
  identityJson: string,
  dimensions: number,
): Promise<void> {
  await table.sdb.customQuery(
    `INSERT OR REPLACE INTO ${quoteIdentifier(METADATA_TABLE)}
      (table_name, embedding_column, source_column, identity_json, dimensions, schema_version)
    VALUES (
      ${quoteLiteral(table.name)},
      ${quoteLiteral(embeddingColumn)},
      ${quoteLiteral(sourceColumn)},
      ${quoteLiteral(identityJson)},
      ${dimensions},
      ${METADATA_SCHEMA_VERSION}
    );`,
  );
}

/**
 * Ensures that an SDA-managed embedding column exists in the requested vector
 * space, regenerating legacy or incompatible vectors before recording their
 * provenance.
 *
 * @example
 * ```ts
 * await ensureEmbeddingColumn(table, "text", "text_embeddings", identity, async () => {
 *   await generateEmbeddings();
 * });
 * ```
 *
 * @param table Table that owns the source and embedding columns.
 * @param sourceColumn Text or file path column used to generate the vectors.
 * @param embeddingColumn SDA-managed vector column.
 * @param identity Canonical upstream embedding identity for the request.
 * @param generate Regenerates the managed column when reuse is unsafe.
 * @param options Controls whether compatible existing vectors may be reused and whether their provenance is recorded.
 * @returns Whether the existing vectors were reused or regenerated.
 * @internal
 */
export default async function ensureEmbeddingColumn(
  table: SimpleTable,
  sourceColumn: string,
  embeddingColumn: string,
  identity: EmbeddingIdentity,
  generate: () => Promise<void>,
  options: { reuseExisting?: boolean; recordProvenance?: boolean; file?: boolean } = {},
): Promise<"reused" | "generated"> {
  const recordProvenance = options.recordProvenance !== false;
  const identityJson = JSON.stringify(identity);
  await ensureMetadataTable(table);

  const columnExists = await table.hasColumn(embeddingColumn);
  const metadata = columnExists ? await readMetadata(table, embeddingColumn) : undefined;
  if (options.reuseExisting !== false && metadata) {
    if (
      recordProvenance &&
      metadata.schema_version === METADATA_SCHEMA_VERSION &&
      metadata.source_column === sourceColumn &&
      metadata.identity_json === identityJson &&
      metadata.dimensions === (await getDimensions(table, embeddingColumn))
    ) {
      return "reused";
    }
    if (metadata.file && (!recordProvenance || !metadata.identity_json)) {
      throw new Error(
        "File embeddings without reusable provider settings require an explicit search. Use aiVectorSimilarity() with the original embedding settings.",
      );
    }
    if (metadata.file) {
      throw new Error(
        `Cannot regenerate "${embeddingColumn}" from file paths as text. Rerun aiEmbeddings() with the original file options and the requested embedding settings before searching.`,
      );
    }
  }

  // The replacement is staged. Retain the existing vectors' identity if generation fails.
  if (columnExists) {
    await dropManagedVssIndexes(table);
  }

  await generate();
  if (!(await table.hasColumn(embeddingColumn))) {
    throw new Error(
      `Embedding generation did not create ${quoteIdentifier(
        embeddingColumn,
      )} in table ${quoteIdentifier(table.name)}.`,
    );
  }
  if (recordProvenance || options.file) {
    const dimensions = await getDimensions(table, embeddingColumn);
    const stored = options.file
      ? JSON.stringify({ file: true, identity: recordProvenance ? identity : undefined })
      : identityJson;
    await writeMetadata(table, sourceColumn, embeddingColumn, stored, dimensions);
  } else {
    await deleteMetadata(table, embeddingColumn);
  }
  return "generated";
}
