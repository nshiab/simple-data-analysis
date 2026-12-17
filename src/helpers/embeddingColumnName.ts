import { foldIdentifier } from "@nshiab/simple-data-analysis-core/helpers";

/** DuckDB compares identifiers without regard to ASCII case, even in quotes. */
export default function embeddingColumnName(columns: string[], requested: string) {
  const folded = foldIdentifier(requested);
  return columns.find((name) => foldIdentifier(name) === folded) ?? requested;
}
