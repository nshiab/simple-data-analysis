[**Simple Data Analysis v6.0.34**](../../index.md)

***

[Simple Data Analysis](../../globals.md) / [SimpleTable](../SimpleTable.md) / searchText

# Method: searchText()

> **searchText**(`text`, `columns`, `options?`): `this`

Defined in: [simple-data-analysis-core/src/class/SimpleTable.ts:2209](https://github.com/nshiab/simple-data-analysis-core/blob/v2.1.33/src/class/SimpleTable.ts#L2209)

Keeps rows where any selected text column contains a search term.

## Parameters

### text

`string` \| `string`[]

One word or phrase, or a list of alternatives. A row matches if it contains any of them.

### columns

`string` \| `string`[]

The name of one text column or a list of text columns to search.

### options?

Search settings.

#### caseSensitive?

`boolean`

When `true`, uppercase and lowercase letters must match. Defaults to `false`.

## Returns

`this`

The table, so methods can be chained.

## Examples

```ts
// Case-insensitive search for "council" in the title
await table.searchText("council", "title").log();
```

```ts
// Case-sensitive search for "city council" in the title or description
await table.searchText("city council", ["title", "description"], { caseSensitive: true }).log();
```

```ts
// Case-insensitive search for either "council" or "committee" in the title
await table.searchText(["council", "committee"], "title").log();
```

## Inherited from

`SimpleTableCore.searchText`
