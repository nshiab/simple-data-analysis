/** DuckDB compares identifiers without regard to ASCII case, even in quotes. */
export default function embeddingColumnName(columns: string[], requested: string) {
  const fold = (name: string) => name.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
  const folded = fold(requested);
  return columns.find((name) => fold(name) === folded) ?? requested;
}
