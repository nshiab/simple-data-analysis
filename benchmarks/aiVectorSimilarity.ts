/**
 * Run with node benchmarks/aiVectorSimilarity.ts [efSearch]. Compare scored searches on
 * identical synthetic data, excluding index construction and provider latency.
 */
import { strict as assert } from "node:assert";
import SimpleDB from "../src/class/SimpleDB.ts";
import type SimpleTable from "../src/class/SimpleTable.ts";

const rows = 50_000;
const dimensions = 64;
const queries = 101;
const k = 10;
const efSearch = process.argv[2] === undefined ? undefined : Number(process.argv[2]);
if (efSearch !== undefined && (!Number.isSafeInteger(efSearch) || efSearch < 1)) {
  throw new Error("efSearch must be a positive integer.");
}
const sdb = new SimpleDB();

async function search(table: SimpleTable, vector: number[], createIndex = false) {
  const start = performance.now();
  const result = table.aiVectorSimilarity("query", "v", k, {
    embeddings: {
      provider: "ollama",
      model: "benchmark",
      cache: false,
      ollama: {
        embeddingEndpoint: "http://benchmark.invalid",
        embed: async () => ({ embeddings: [vector] }),
      },
    },
    outputTable: "hits",
    similarityColumn: true,
    createIndex,
    efSearch,
  });
  const hits = await result.getData({ columns: ["id", "similarity"] });
  const ms = performance.now() - start;
  await result.removeTable();
  assert.equal(hits.length, k);
  const scores = hits.map((hit) => Number(hit.similarity));
  assert.deepEqual(
    scores,
    scores.toSorted((a, b) => b - a),
  );
  return { ms, ids: new Set(hits.map((hit) => hit.id)) };
}

try {
  await sdb.customQuery(`SET threads=1;
    SELECT setseed(0.42);
    CREATE TABLE vectors AS SELECT i AS id,
      list_transform(range(${dimensions}), lambda x: random() * 2 - 1)::FLOAT[${dimensions}] AS v
      FROM range(${rows + queries + 1}) t(i);
    CREATE TABLE baseline AS SELECT * FROM vectors WHERE id < ${rows};
    CREATE TABLE indexed AS FROM baseline;`);
  const baseline = sdb.newTable("baseline");
  const indexed = sdb.newTable("indexed");
  const vectors = (await sdb
    .newTable("vectors")
    .filter(`id >= ${rows}`)
    .getValues("v")) as number[][];
  await search(baseline, vectors[0]);
  // Build the index through the public AI method during the untimed warm-up.
  await search(indexed, vectors[0], true);

  const exactMs: number[] = [];
  const indexedMs: number[] = [];
  let matches = 0;
  for (let i = 1; i <= queries; i++) {
    const first = await search(i % 2 ? baseline : indexed, vectors[i]);
    const second = await search(i % 2 ? indexed : baseline, vectors[i]);
    const [exact, approximate] = i % 2 ? [first, second] : [second, first];
    exactMs.push(exact.ms);
    indexedMs.push(approximate.ms);
    for (const id of exact.ids) {
      if (approximate.ids.has(id)) matches++;
    }
  }
  const median = (values: number[]) =>
    values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
  console.log({
    rows,
    dimensions,
    queries,
    k,
    efSearch: indexed.indexes.find((index) => index.kind === "vss")?.options.efSearch,
    exactMedianMs: median(exactMs),
    indexedMedianMs: median(indexedMs),
    recallAtK: matches / (queries * k),
  });
} finally {
  await sdb.close();
}
