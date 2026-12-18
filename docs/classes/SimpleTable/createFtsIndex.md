[**Simple Data Analysis v6.0.41**](../../index.md)

***

[Simple Data Analysis](../../globals.md) / [SimpleTable](../SimpleTable.md) / createFtsIndex

# Method: createFtsIndex()

> **createFtsIndex**(`idColumn`, `textColumn`, `options?`): `this`

Defined in: [simple-data-analysis-core/src/class/SimpleTable.ts:1071](https://github.com/nshiab/simple-data-analysis-core/blob/v2.1.38/src/class/SimpleTable.ts#L1071)

Creates a full-text search (FTS) index on a specified text column using DuckDB's [FTS extension](https://duckdb.org/docs/stable/core_extensions/full_text_search).

This method reuses an existing index. The [indexes](../SimpleTable.md#indexes) entry tracks
renames of the ID and text columns. Removing or converting either column
drops the index. [bm25](bm25.md) creates a new index on demand.
After editing indexed values or changing which rows the table contains,
use `overwrite: true` to rebuild the index.

## Parameters

### idColumn

`string`

The column containing the document identifiers.

### textColumn

`string`

The name of one text column to search. The `*` wildcard is not supported.

### options?

An optional object with configuration options:

#### ignore?

`string`

The regular expression of patterns to be ignored. Defaults to "(\\.|[^a-z])+".

#### lower?

`boolean`

A boolean indicating whether to convert all text to lowercase. Defaults to true.

#### overwrite?

`boolean`

A boolean indicating whether to overwrite the existing FTS index. Defaults to false.

#### stemmer?

`"arabic"` \| `"basque"` \| `"catalan"` \| `"danish"` \| `"dutch"` \| `"english"` \| `"finnish"` \| `"french"` \| `"german"` \| `"greek"` \| `"hindi"` \| `"hungarian"` \| `"indonesian"` \| `"irish"` \| `"italian"` \| `"lithuanian"` \| `"nepali"` \| `"norwegian"` \| `"porter"` \| `"portuguese"` \| `"romanian"` \| `"russian"` \| `"serbian"` \| `"spanish"` \| `"swedish"` \| `"tamil"` \| `"turkish"` \| `"none"`

The stemmer to use for the FTS index. Supports multiple languages or "none" to disable stemming. Defaults to "porter".

#### stopwords?

`string`

The table containing the stopwords to use for the FTS index. Supports multiple languages or "none" to disable stopwords. Defaults to "english".

#### stripAccents?

`boolean`

A boolean indicating whether to remove accents. Defaults to true.

#### verbose?

`boolean`

If `true`, logs FTS index creation status. Defaults to `false`.

## Returns

`this`

The table, so methods can be chained.

## Examples

```ts
// Load a dataset and create an FTS index for later searches
await table
  .loadData("recipes.parquet")
  .createFtsIndex("Dish", "Recipe").log();
```

```ts
// Create an index with a specific language stemmer
await table.createFtsIndex("Dish", "Recipe", {
  stemmer: "french",
}).log();
```

```ts
// Recreate an existing index with different settings
await table.createFtsIndex("Dish", "Recipe", {
  stemmer: "english",
  overwrite: true,
}).log();
```

```ts
// Create index with verbose logging
await table.createFtsIndex("Dish", "Recipe", {
  verbose: true,
}).log();
// Logs: 'Creating FTS index on "Recipe" column...'
// Logs: "FTS index created successfully."
```

## Inherited from

`SimpleTableCore.createFtsIndex`
