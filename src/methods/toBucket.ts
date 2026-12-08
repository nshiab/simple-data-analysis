import { basename, join } from "node:path";
import classifyBucketFile from "../helpers/classifyBucketFile.ts";
import withTemporaryDirectory from "../helpers/withTemporaryDirectory.ts";
import type SimpleTable from "../class/SimpleTable.ts";

type ToBucketOptions = NonNullable<Parameters<SimpleTable["toBucket"]>[1]>;

export default async function toBucket(
  table: SimpleTable,
  destination: string,
  options: ToBucketOptions = {},
): Promise<string> {
  options = structuredClone(options);
  const file = classifyBucketFile(destination);
  assertOptions(options);

  return await withTemporaryDirectory("sda-bucket-upload-", async (directory) => {
    let localFile = join(directory, basename(destination));

    if (file.kind === "data") {
      if (file.compressed) {
        localFile = localFile.slice(0, -".gz".length);
        await table.writeData(localFile, { compression: true });
        localFile += ".gz";
      } else {
        await table.writeData(localFile);
      }
    } else {
      await table.writeGeoData(localFile);
    }

    const { toBucket: uploadToBucket } = await import("@nshiab/journalism-google");
    const { credentials } = options;
    return await uploadToBucket(localFile, destination, {
      project: options.project,
      bucket: options.bucket,
      ...(credentials === undefined ? {} : { credentials }),
      overwrite: options.overwrite,
      skip: options.skip,
      metadata: options.metadata,
    });
  });
}

function assertOptions(
  options: ToBucketOptions,
): asserts options is ToBucketOptions & { metadata?: { [key: string]: unknown } } {
  if (
    options.metadata !== undefined &&
    (options.metadata === null ||
      typeof options.metadata !== "object" ||
      Array.isArray(options.metadata))
  ) {
    throw new Error("Bucket metadata must be an object.");
  }
  if (options.skip === true && options.overwrite === true) {
    throw new Error("Cannot use both skip and overwrite. Choose one existing-object behavior.");
  }
}
