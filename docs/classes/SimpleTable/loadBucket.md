[**Simple Data Analysis v6.0.33**](../../index.md)

***

[Simple Data Analysis](../../globals.md) / [SimpleTable](../SimpleTable.md) / loadBucket

# Method: loadBucket()

> **loadBucket**(`source`, `options?`): `this`

Defined in: [src/class/SimpleTable.ts:1514](https://github.com/nshiab/simple-data-analysis/blob/v6.0.33/src/class/SimpleTable.ts#L1514)

Loads a file from Google Cloud Storage into the table.
Supported sources are `.csv`, `.csv.gz`, `.json`, `.json.gz`, `.parquet`,
`.geojson`, `.geoparquet`, and `.shp.zip`.

For Parquet, passing `columns` or `conditions` lets DuckDB read the parts
needed for the query directly from the bucket when possible. For CSV and
JSON, the file is downloaded before applying those options.
Set the `BUCKET_PROJECT` and `BUCKET_NAME` environment variables, or pass
`project` and `bucket`.
Pass `options.credentials` to select a service account for this call.
When omitted, authentication uses Google Application Default Credentials,
including a file configured through `GOOGLE_APPLICATION_CREDENTIALS`.

The load is queued and runs in chain order at the next awaited
observer or `run()` call.

## Parameters

### source

`string`

The path and filename of the object within the bucket.

### options?

Bucket and load options.

#### bucket?

`string`

The Google Cloud Storage bucket name. Defaults to `BUCKET_NAME`.

#### columns?

`string`[]

Columns to keep from a CSV, JSON, or Parquet file. Omit the option or pass an empty array to keep all columns.

#### conditions?

`string`

A SQL expression to filter rows from a CSV, JSON, or Parquet file. It can reference columns excluded from `columns`.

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
// DuckDB can fetch less data by skipping unused columns and row groups that cannot match.
await sdb
  .newTable("results")
  .loadBucket("exports/results.parquet", {
    columns: ["name", "value"],
    conditions: "value > 0",
  })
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
