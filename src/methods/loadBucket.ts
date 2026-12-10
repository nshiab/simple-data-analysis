import { basename, join } from "node:path";
import { queueAsyncBarrier } from "@nshiab/simple-data-analysis-core/helpers";
import classifyBucketFile from "../helpers/classifyBucketFile.ts";
import withTemporaryDirectory from "../helpers/withTemporaryDirectory.ts";
import loadBucketParquet from "./loadBucketParquet.ts";
import type SimpleTable from "../class/SimpleTable.ts";

type LoadBucketOptions = NonNullable<Parameters<SimpleTable["loadBucket"]>[1]>;

export default function loadBucket(
  table: SimpleTable,
  source: string,
  options: LoadBucketOptions = {},
): SimpleTable {
  const file = classifyBucketFile(source);
  const { credentials, ...bucketOptions } = structuredClone(options);
  const { columns, conditions, project, bucket } = bucketOptions;
  const selective = Boolean(columns?.length || conditions?.trim());
  if (selective && file.kind === "geo") {
    throw new Error(
      "The 'columns' and 'conditions' options only apply to CSV, JSON, and Parquet files.",
    );
  }

  queueAsyncBarrier(table, {
    method: "loadBucket()",
    parameters: { source, options: bucketOptions },
    execute: async () => {
      if (
        selective &&
        source.toLowerCase().endsWith(".parquet") &&
        (await loadBucketParquet(table, source, {
          project,
          bucket,
          credentials,
          columns,
          conditions,
        }))
      ) {
        return;
      }

      await withTemporaryDirectory("sda-bucket-download-", async (directory) => {
        const localFile = join(directory, basename(source));
        const { downloadFromBucket } = await import("@nshiab/journalism-google");
        await downloadFromBucket(source, localFile, {
          project,
          bucket,
          ...(credentials === undefined ? {} : { credentials }),
        });

        if (file.kind === "data") {
          table.loadData(localFile, { columns, conditions });
        } else {
          table.loadGeoData(localFile);
        }
        await table.run();
      });
    },
  });
  return table;
}
