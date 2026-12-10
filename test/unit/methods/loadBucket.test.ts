import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { rm } from "node:fs/promises";
import { writeFile, copyFile } from "node:fs/promises";
import { downloadFromBucket, getBucketReadAccessToken } from "@nshiab/journalism-google";
import { assertThrows } from "../../helpers/assertions.ts";
import { SimpleDB } from "../../../src/index.ts";

vi.mock("@nshiab/journalism-google", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@nshiab/journalism-google")>();
  return {
    ...actual,
    downloadFromBucket: vi.fn(actual.downloadFromBucket),
    getBucketReadAccessToken: vi.fn(actual.getBucketReadAccessToken),
  };
});

const testBucket = { project: "fixture-project", bucket: "fixture-bucket" };

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(downloadFromBucket).mockClear();
  vi.mocked(getBucketReadAccessToken).mockReset();
});

const bucketProject = process.env["BUCKET_PROJECT"];
const bucketName = process.env["BUCKET_NAME"];
const runLiveBucketTests =
  typeof bucketProject === "string" &&
  bucketProject !== "" &&
  typeof bucketName === "string" &&
  bucketName !== "";

test("loadBucket rejects unsupported sources at call time", async () => {
  const sdb = new SimpleDB();
  try {
    const table = sdb.newTable();
    assertThrows(
      () => table.loadBucket("data.xlsx"),
      Error,
      "Bucket methods do not support the file extension",
    );
  } finally {
    await sdb.close();
  }
});

test.each([
  { name: "rows.csv.gz", contents: gzipSync("id,score\n1,12\n2,7\n") },
  {
    name: "rows.json",
    contents: JSON.stringify([
      { id: 1, score: 12 },
      { id: 2, score: 7 },
    ]),
  },
])("loadBucket filters and selects columns after downloading $name", async ({ name, contents }) => {
  vi.mocked(downloadFromBucket).mockImplementationOnce(async (_source, destination) => {
    await writeFile(destination, contents);
  });
  const sdb = new SimpleDB();
  try {
    const columns = ["score"];
    const table = sdb.newTable().loadBucket(name, { ...testBucket, columns, conditions: "id = 2" });
    columns[0] = "id";
    expect(await table.getData()).toEqual([{ score: 7 }]);
    expect(downloadFromBucket).toHaveBeenCalledOnce();
    expect(downloadFromBucket).toHaveBeenCalledWith(name, expect.any(String), testBucket);
  } finally {
    await sdb.close();
  }
});

test("loadBucket scopes direct Parquet authentication to the scan and cleans up after query failures", async () => {
  const fixtureDir = mkdtempSync(join(tmpdir(), "sda-direct-parquet-"));
  const fixture = join(fixtureDir, "rows.parquet");
  const sdb = new SimpleDB({ logSQL: true });
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const token = "mock-bucket-oauth-token";
  const url = "https://storage.googleapis.com/fixture-bucket/folder%2Frows.parquet";
  const credentials = { email: "bucket@example.invalid", privateKey: "unused-key" };
  vi.mocked(getBucketReadAccessToken).mockResolvedValue(token);
  const head = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(
      async () => new Response(null, { headers: { "x-goog-generation": "1234" } }),
    );
  try {
    await sdb.customQuery(
      `COPY (SELECT * FROM (VALUES (1, 12), (2, 7)) AS data(id, score)) TO '${fixture}' (FORMAT parquet)`,
    );
    const execute = sdb.connection.run.bind(sdb.connection);
    const native = vi.spyOn(sdb.connection, "run").mockImplementation((query, values, types) => {
      if (query.startsWith("CREATE SECRET") || query.startsWith("DROP SECRET")) {
        return execute("SELECT 1");
      }
      return execute(query, values, types);
    });
    const table = sdb.newTable();
    const load = table.loadData.bind(table);
    const scan = vi
      .spyOn(table, "loadData")
      .mockImplementation((_source, options) => load(fixture, options));

    table.loadBucket("folder/rows.parquet", { ...testBucket, columns: ["score"], credentials });
    expect(head).not.toHaveBeenCalled();
    expect(await table.getData()).toEqual([{ score: 12 }, { score: 7 }]);
    expect(scan).toHaveBeenLastCalledWith(`${url}?generation=1234`, {
      fileType: "parquet",
      columns: ["score"],
      conditions: undefined,
    });

    table.loadBucket("folder/rows.parquet", { ...testBucket, conditions: "missing_column = 2" });
    await expect(table.getData()).rejects.toThrow(/missing_column/);
    expect(scan).toHaveBeenLastCalledWith(`${url}?generation=1234`, {
      fileType: "parquet",
      columns: undefined,
      conditions: "missing_column = 2",
    });
    expect(downloadFromBucket).not.toHaveBeenCalled();
    expect(getBucketReadAccessToken).toHaveBeenNthCalledWith(1, {
      project: testBucket.project,
      credentials,
    });
    expect(getBucketReadAccessToken).toHaveBeenNthCalledWith(2, {
      project: testBucket.project,
      credentials: undefined,
    });
    expect(head).toHaveBeenCalledTimes(2);
    expect(head).toHaveBeenCalledWith(url, {
      method: "HEAD",
      headers: { Authorization: `Bearer ${token}` },
      redirect: "error",
    });
    const creates = native.mock.calls.filter(([query]) => query.startsWith("CREATE SECRET"));
    expect(creates).toHaveLength(2);
    expect(creates.map(([, values]) => values)).toEqual([
      [token, url],
      [token, url],
    ]);
    const drops = native.mock.calls.filter(([query]) => query.startsWith("DROP SECRET"));
    expect(drops.map(([query]) => query.split(" ")[2])).toEqual(
      creates.map(([query]) => query.split(" ")[2]),
    );
    expect(log.mock.calls.flat().join("\n")).not.toContain(token);
  } finally {
    await sdb.close();
    await rm(fixtureDir, { recursive: true, force: true });
  }
});

test("loadBucket downloads Parquet with the requested filter when DuckDB's shared cache is enabled", async () => {
  const fixtureDir = mkdtempSync(join(tmpdir(), "sda-cached-parquet-"));
  const fixture = join(fixtureDir, "rows.parquet");
  const sdb = new SimpleDB();
  vi.mocked(getBucketReadAccessToken).mockResolvedValue("unused-token");
  vi.mocked(downloadFromBucket).mockImplementationOnce(async (_source, destination) => {
    await copyFile(fixture, destination);
  });
  try {
    await sdb.customQuery(
      `COPY (SELECT * FROM (VALUES (1, 12), (2, 7)) AS data(id, score)) TO '${fixture}' (FORMAT parquet)`,
    );
    await sdb.customQuery("SET enable_external_file_cache = true");
    const table = sdb.newTable().loadBucket("rows.parquet", {
      ...testBucket,
      columns: ["score"],
      conditions: "id = 2",
    });
    expect(await table.getData()).toEqual([{ score: 7 }]);
    expect(downloadFromBucket).toHaveBeenCalledOnce();
    expect(getBucketReadAccessToken).not.toHaveBeenCalled();
  } finally {
    await sdb.close();
    await rm(fixtureDir, { recursive: true, force: true });
  }
});

describe.skipIf(process.env.CI === "true" || !runLiveBucketTests)(
  "live integration: runLiveBucketTests",
  () => {
    test("loadBucket loads live tabular data", async () => {
      const destination = `simple-data-analysis-tests/${crypto.randomUUID()}.json`;
      const expected = [
        { city: "Montreal", temperature: 31 },
        { city: "Toronto", temperature: 33 },
      ];

      await withLiveBucketObject(destination, JSON.stringify(expected), async () => {
        const sdb = new SimpleDB();
        try {
          expect(
            await sdb
              .newTable("liveBucketData")
              .loadBucket(destination)
              .sort({ city: "asc" })
              .getData(),
          ).toEqual(expected);
        } finally {
          await sdb.close();
        }
      });
    });

    test("loadBucket loads live geospatial data", async () => {
      const destination = `simple-data-analysis-tests/${crypto.randomUUID()}.geojson`;
      const expected = {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            geometry: { type: "Point", coordinates: [-73.5674, 45.5019] },
            properties: { city: "Montreal" },
          },
        ],
      };

      await withLiveBucketObject(destination, JSON.stringify(expected), async () => {
        const sdb = new SimpleDB();
        try {
          expect(
            await sdb.newTable("liveBucketGeoData").loadBucket(destination).getGeoData(),
          ).toEqual(expected);
        } finally {
          await sdb.close();
        }
      });
    });
  },
);

async function withLiveBucketObject(
  destination: string,
  contents: string,
  operation: () => Promise<void>,
): Promise<void> {
  const { deleteFromBucket, toBucket } = await import("@nshiab/journalism-google");
  const localDirectory = mkdtempSync(join(tmpdir(), "sda-bucket-"));
  const localFile = join(localDirectory, "upload.json");
  let uploaded = false;

  try {
    await writeFile(localFile, contents);
    await toBucket(localFile, destination);
    uploaded = true;
    await operation();
  } finally {
    await rm(localDirectory, { recursive: true, force: true });
    if (uploaded) {
      await deleteFromBucket(destination, { try: true });
    }
  }
}
