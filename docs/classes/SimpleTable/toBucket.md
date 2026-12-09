[**Simple Data Analysis v6.0.32**](../../index.md)

***

[Simple Data Analysis](../../globals.md) / [SimpleTable](../SimpleTable.md) / toBucket

# Method: toBucket()

> **toBucket**(`destination`, `options?`): `Promise`\<`string`\>

Defined in: [src/class/SimpleTable.ts:1448](https://github.com/nshiab/simple-data-analysis/blob/v6.0.32/src/class/SimpleTable.ts#L1448)

Writes the table to a file and uploads it to a Google Cloud Storage bucket.
Supported destinations are `.csv`, `.csv.gz`, `.json`, `.json.gz`,
`.parquet`, `.geojson`, `.geoparquet`, and `.shp.zip`.

This method uses the `toBucket` function from the
[journalism-google library](https://github.com/nshiab/journalism-google/tree/v2.0.4/docs).
Set the `BUCKET_PROJECT` and `BUCKET_NAME` environment variables, or pass
`project` and `bucket`.
Pass `options.credentials` to select a service account for this call.
When omitted, authentication uses Google Application Default Credentials,
including a file configured through `GOOGLE_APPLICATION_CREDENTIALS`.

## Parameters

### destination

`string`

The path and filename for the object within the bucket.

### options?

Upload options.

#### bucket?

`string`

The Google Cloud Storage bucket name. Defaults to `BUCKET_NAME`.

#### credentials?

`string` \| \{ `email`: `string`; `privateKey`: `string`; \}

A service-account JSON file path or an object with the service account’s `email` and `privateKey`.

#### metadata?

`unknown`

Metadata object passed to `journalism-google` for the uploaded object.

#### overwrite?

`boolean`

If `true`, replaces an existing object. Cannot be combined with `skip`. Defaults to `false`.

#### project?

`string`

The Google Cloud project ID. Defaults to `BUCKET_PROJECT`.

#### skip?

`boolean`

If `true`, skips the upload when the object already exists. Cannot be combined with `overwrite`. Defaults to `false`.

## Returns

`Promise`\<`string`\>

The `gs://` URI of the uploaded object.

## Examples

```ts
// Set BUCKET_PROJECT and BUCKET_NAME and configure Google Application Default Credentials.
const uri = await sdb
  .newTable("results")
  .loadData("results.csv")
  .selectColumns(["name", "value"])
  .toBucket("exports/results.parquet", { overwrite: true });
console.log(uri); // gs://my-bucket/exports/results.parquet
```

```ts
// Export a geometry table as one zipped Shapefile object.
await sdb
  .newTable("districts")
  .loadGeoData("districts.geojson")
  .toBucket("maps/districts.shp.zip", {
    project: "my-project",
    bucket: "my-bucket",
    credentials: "./bucket-service-account.json",
  });
```
