import { expect } from "vite-plus/test";
import type SimpleDB from "../../../src/class/SimpleDB.ts";

export default async function expectHnswScan(sdb: SimpleDB, calls: [string, ...unknown[]][]) {
  const searches = calls.filter(([sql]) => sql.includes("array_cosine_distance"));
  expect(searches).toHaveLength(1);
  const plan = await sdb.customQuery(`EXPLAIN (FORMAT JSON) ${searches[0][0]}`, {
    returnData: true,
  });
  expect(plan?.[0].explain_value).toContain("HNSW_INDEX_SCAN");
}
