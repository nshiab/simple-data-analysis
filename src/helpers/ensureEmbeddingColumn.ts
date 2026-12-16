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

async function readCompatibleMetadata(
  table: SimpleTable,
  embeddingColumn: string,
  identity: EmbeddingIdentity,
) {
  const rows = (await table.sdb.customQuery(
    `SELECT source_column, identity_json, dimensions, schema_version
    FROM ${quoteIdentifier(METADATA_TABLE)}
    WHERE table_name = ${quoteLiteral(table.name)}
      AND embedding_column = ${quoteLiteral(embeddingColumn)};`,
    { returnData: true },
  )) as EmbeddingColumnMetadata[];
  const row = rows[0];
  if (!row) return undefined;
  // Plain text columns store the identity directly. File and service-account
  // columns also carry flags that constrain how search can reuse them.
  const stored = JSON.parse(row.identity_json) as
    | EmbeddingIdentity
    | { file: boolean; identity?: EmbeddingIdentity; reusable?: boolean };
  const {
    file,
    identity: saved,
    reusable = true,
  } = "file" in stored ? stored : { file: false, identity: stored };
  if (saved && JSON.stringify(saved) !== JSON.stringify(identity)) {
    const modelHint =
      saved.provider !== identity.provider || saved.model !== identity.model
        ? ` The column uses ${saved.provider}/${saved.model} and the query uses ${identity.provider}/${identity.model}.`
        : "";
    const fileHint = file ? " and the original file options" : "";
    throw new Error(
      `The query and "${embeddingColumn}" use different embedding settings.${modelHint} Use matching settings or rerun aiEmbeddings() with the new settings${fileHint} before searching.`,
    );
  }
  return { ...row, file, reusable: reusable && saved !== undefined };
}

/** Direct vector searches also accept externally supplied vectors without metadata. */
export async function checkEmbeddingIdentity(
  table: SimpleTable,
  embeddingColumn: string,
  identity: EmbeddingIdentity,
): Promise<void> {
  if (!(await table.sdb.getTableNames()).includes(METADATA_TABLE)) return;
  await readCompatibleMetadata(table, embeddingColumn, identity);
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
 * Reuses compatible vectors during search. Only an explicit aiEmbeddings()
 * call may replace a column with a different known embedding identity.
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
 * @param options Distinguishes explicit refreshes, file inputs and isolated service-account requests.
 * @returns Whether the existing vectors were reused or regenerated.
 * @internal
 */
export default async function ensureEmbeddingColumn(
  table: SimpleTable,
  sourceColumn: string,
  embeddingColumn: string,
  identity: EmbeddingIdentity,
  generate: () => Promise<void>,
  options: { reuseExisting?: boolean; hasCredentials?: boolean; file?: boolean } = {},
): Promise<"reused" | "generated"> {
  const { hasCredentials = false, file = false } = options;
  await ensureMetadataTable(table);

  const columnExists = await table.hasColumn(embeddingColumn);
  const metadata =
    columnExists && options.reuseExisting !== false
      ? await readCompatibleMetadata(table, embeddingColumn, identity)
      : undefined;
  if (metadata) {
    if (
      !hasCredentials &&
      metadata.reusable &&
      metadata.schema_version === METADATA_SCHEMA_VERSION &&
      metadata.source_column === sourceColumn &&
      metadata.dimensions === (await getDimensions(table, embeddingColumn))
    ) {
      return "reused";
    }
    if (metadata.file && (hasCredentials || !metadata.reusable)) {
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
  // The canonical identity contains no credentials. Keep it for mismatch
  // checks, but never reuse document vectors across service accounts.
  const stored = file || hasCredentials ? { file, identity, reusable: !hasCredentials } : identity;
  const dimensions = await getDimensions(table, embeddingColumn);
  await writeMetadata(table, sourceColumn, embeddingColumn, JSON.stringify(stored), dimensions);
  return "generated";
}
