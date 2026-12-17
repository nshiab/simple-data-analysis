import type { EmbeddingIdentity } from "./aiOptions.ts";
import { quoteIdentifier } from "@nshiab/simple-data-analysis-core/helpers";
import type SimpleTable from "../class/SimpleTable.ts";

const METADATA_TABLE = "__sda_embedding_column_metadata";
const METADATA_SCHEMA_VERSION = 1;

type EmbeddingColumnMetadata = {
  identity_json: string;
  dimensions: number;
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
export function embeddingColumnName(columns: string[], requested: string) {
  const fold = (name: string) => name.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
  const folded = fold(requested);
  return columns.find((name) => fold(name) === folded) ?? requested;
}

// Only names present before the operation can still refer to the old vectors.
// A new result, error or score column can reuse a previously removed name.
function pruneMetadata(table: SimpleTable, inputTypes: Record<string, string>) {
  return `DELETE FROM ${quoteIdentifier(METADATA_TABLE)}
    WHERE table_name = ${quoteLiteral(table.name)}
      AND embedding_column NOT IN (${Object.keys(inputTypes).map(quoteLiteral).join(", ")});`;
}

/** Keep identities for retained columns, including in named search results. */
export async function retainEmbeddingMetadata(
  table: SimpleTable,
  inputTypes: Record<string, string>,
  output = table,
) {
  if (!(await table.sdb.getTableNames()).includes(METADATA_TABLE)) return;
  if (table === output) {
    await table.sdb.customQuery(pruneMetadata(table, inputTypes));
    return;
  }
  const metadata = quoteIdentifier(METADATA_TABLE);
  await table.sdb.customQuery(
    `DELETE FROM ${metadata} WHERE table_name = ${quoteLiteral(output.name)};
    INSERT INTO ${metadata}
    SELECT ${quoteLiteral(output.name)}, embedding_column, source_column, identity_json, dimensions, schema_version
    FROM ${metadata} WHERE table_name = ${quoteLiteral(table.name)}
      AND embedding_column IN (${Object.keys(inputTypes).map(quoteLiteral).join(", ")});`,
  );
}

/** External vectors have no stored identity. The caller must choose the same model. */
export async function checkEmbeddingIdentity(
  table: SimpleTable,
  embeddingColumn: string,
  identity: EmbeddingIdentity,
) {
  if (!(await table.sdb.getTableNames()).includes(METADATA_TABLE)) return;
  const rows = (await table.sdb.customQuery(
    `SELECT identity_json, dimensions
    FROM ${quoteIdentifier(METADATA_TABLE)}
    WHERE table_name = ${quoteLiteral(table.name)}
      AND embedding_column = ${quoteLiteral(embeddingColumn)};`,
    { returnData: true },
  )) as EmbeddingColumnMetadata[];
  const row = rows[0];
  if (!row) return undefined;
  // Support both plain identities and those wrapped with file metadata.
  const stored = JSON.parse(row.identity_json) as
    | EmbeddingIdentity
    | { file: boolean; identity?: EmbeddingIdentity };
  const { file, identity: saved } = "file" in stored ? stored : { file: false, identity: stored };
  if (saved && JSON.stringify(saved) !== JSON.stringify(identity)) {
    const modelHint =
      saved.provider !== identity.provider || saved.model !== identity.model
        ? ` The column uses ${saved.provider}/${saved.model} and the query uses ${identity.provider}/${identity.model}.`
        : "";
    const fileHint = file ? " and the original file options" : "";
    throw new Error(
      `The query and "${embeddingColumn}" use different embedding settings.${modelHint} Use matching settings or remove the existing vector column with removeColumns() and rerun aiEmbeddings() with the new settings${fileHint} before searching.`,
    );
  }
  return row.dimensions;
}

async function getDimensions(table: SimpleTable, embeddingColumn: string): Promise<number> {
  const type = (await table.getTypes())[embeddingColumn];
  if (typeof type !== "string") {
    throw new Error(
      `Embedding generation did not create ${quoteIdentifier(embeddingColumn)} in table ${quoteIdentifier(table.name)}.`,
    );
  }
  const fixedSize = type.match(/\[(\d+)\]$/)?.[1];
  if (fixedSize !== undefined) {
    return Number(fixedSize);
  }
  // An all-null generated column has no vector dimensions. Avoid reading it
  // into JavaScript merely to discover that every request failed.
  if (!type.endsWith("[]")) return 0;
  const values = await table.getValues(embeddingColumn);
  const vector = values.find(Array.isArray);
  return vector?.length ?? 0;
}

/** Persist the identity only after explicit aiEmbeddings() generation succeeds. */
export default async function ensureEmbeddingColumn(
  table: SimpleTable,
  inputTypes: Record<string, string>,
  sourceColumn: string,
  embeddingColumn: string,
  identity: EmbeddingIdentity,
  file: boolean,
): Promise<void> {
  const stored = file ? { file, identity } : identity;
  const dimensions = await getDimensions(table, embeddingColumn);
  await ensureMetadataTable(table);
  await table.sdb.customQuery(
    `${pruneMetadata(table, inputTypes)}
    INSERT OR REPLACE INTO ${quoteIdentifier(METADATA_TABLE)}
      (table_name, embedding_column, source_column, identity_json, dimensions, schema_version)
    VALUES (
      ${quoteLiteral(table.name)},
      ${quoteLiteral(embeddingColumn)},
      ${quoteLiteral(sourceColumn)},
      ${quoteLiteral(JSON.stringify(stored))},
      ${dimensions},
      ${METADATA_SCHEMA_VERSION}
    );`,
  );
}
