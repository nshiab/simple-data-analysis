[**Simple Data Analysis v6.0.32**](../../index.md)

***

[Simple Data Analysis](../../globals.md) / [SimpleTable](../SimpleTable.md) / loadBucket

# Method: loadBucket()

> **loadBucket**(`source`, `options?`): `this`

Defined in: [src/class/SimpleTable.ts:1508](https://github.com/nshiab/simple-data-analysis/blob/v6.0.32/src/class/SimpleTable.ts#L1508)

Downloads a file from Google Cloud Storage and loads it into the table.
Supported sources are `.csv`, `.csv.gz`, `.json`, `.json.gz`, `.parquet`,
`.geojson`, `.geoparquet`, and `.shp.zip`.

This method uses the `downloadFromBucket` function from the
[journalism-google library](https://github.com/nshiab/journalism-google/tree/v2.0.4/docs).
Set the `BUCKET_PROJECT` and `BUCKET_NAME` environment variables, or pass
`project` and `bucket`.
Pass `options.credentials` to select a service account for this call.
When omitted, authentication uses Google Application Default Credentials,
including a file configured through `GOOGLE_APPLICATION_CREDENTIALS`.

The download and load are queued and run in chain order at the next awaited
observer or `run()` call.

## Parameters

### source

`string`

The path and filename of the object within the bucket.

### options?

Download options.

#### bucket?

`string`

The Google Cloud Storage bucket name. Defaults to `BUCKET_NAME`.

#### credentials?

`string` \| \{ `email`: `string`; `privateKey`: `string`; \}

A service-account JSON file path or an object with the service account’s `email` and `privateKey`.

#### project?

`string`

The Google Cloud project ID. Defaults to `BUCKET_PROJECT`.

## Returns

`this`

The table, so methods can be chained.

## Examples

```ts
// Set BUCKET_PROJECT and BUCKET_NAME and configure Google Application Default Credentials.
await sdb
  .newTable("results")
  .loadBucket("exports/results.parquet")
  .filter("value > 0")
  .log();
```

```ts
await sdb
  .newTable("districts")
  .loadBucket("maps/districts.shp.zip", {
    project: "my-project",
    bucket: "my-bucket",
    credentials: "./bucket-service-account.json",
  })
  .log();
```
