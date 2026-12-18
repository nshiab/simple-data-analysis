[**Simple Data Analysis v6.0.41**](../../index.md)

***

[Simple Data Analysis](../../globals.md) / [SimpleTable](../SimpleTable.md) / createVssIndex

# Method: createVssIndex()

> **createVssIndex**(`column`, `options?`): `this`

Defined in: [simple-data-analysis-core/src/class/SimpleTable.ts:1167](https://github.com/nshiab/simple-data-analysis-core/blob/v2.1.38/src/class/SimpleTable.ts#L1167)

Creates a vector similarity search (VSS) index on a specified column using DuckDB's [VSS extension](https://duckdb.org/docs/stable/extensions/vss).

Each vector column can have its own index. Repeated calls for the same column reuse its index and settings.
The index definitions are recorded in [indexes](../SimpleTable.md#indexes).

## Parameters

### column

`string`

A column of fixed-size `FLOAT` arrays containing vector embeddings.

### options?

An optional object with configuration options:

#### efConstruction?

`number`

The number of candidate vertices to consider during index construction. Higher values result in more accurate indexes but increase build time. Defaults to 128.

#### efSearch?

`number`

The number of candidates considered during HNSW search. Higher values can improve recall but increase search time. Defaults to 512 when building a new index. Reusing an index preserves its setting.

#### M?

`number`

The maximum number of neighbors to keep for each vertex in the graph. Higher values result in more accurate indexes but increase build time and memory usage. Defaults to 16.

#### overwrite?

`boolean`

If `true`, rebuilds only this column's index with the supplied settings. Defaults to `false`.

#### verbose?

`boolean`

If `true`, logs VSS index creation status. Defaults to `false`.

## Returns

`this`

The table, so methods can be chained.

## Examples

```ts
await table
  .createVssIndex("audioVector")
  .createVssIndex("textVector")
  .log();
```

```ts
// Recreate an existing index
await table.createVssIndex("embedding_column", {
  overwrite: true,
}).log();
```

```ts
// Create index with verbose logging
await table.createVssIndex("embedding_column", {
  verbose: true,
}).log();
// Logs: 'Creating VSS index on "embedding_column" column...'
// Logs: "VSS index created successfully."
```

```ts
// Create index with custom HNSW parameters for higher accuracy
await table.createVssIndex("embedding_column", {
  efConstruction: 256,
  efSearch: 1024,
  M: 32,
}).log();
```

## Inherited from

`SimpleTableCore.createVssIndex`
