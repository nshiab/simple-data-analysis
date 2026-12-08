[**Simple Data Analysis v6.0.30**](../../index.md)

***

[Simple Data Analysis](../../globals.md) / [SimpleTable](../SimpleTable.md) / cloneColumnWithOffset

# Method: cloneColumnWithOffset()

> **cloneColumnWithOffset**(`column`, `newColumn`, `options?`): `this`

Defined in: [simple-data-analysis-core/src/class/SimpleTable.ts:1735](https://github.com/nshiab/simple-data-analysis-core/blob/v2.1.28/src/class/SimpleTable.ts#L1735)

Clones a column in the table and offsets its values by a specified number of rows.
The new column contains `NULL` where the offset points outside the table or group.

**Important:** The offset is applied based on the current row order in the table. For meaningful results, ensure your data is sorted appropriately (e.g., by date/time for time-series analysis) before calling this method.

## Parameters

### column

`string`

The name of the original column.

### newColumn

`string`

The name of the new column to be created with offset values.

### options?

An optional object with configuration options:

#### by?

`string` \| `string`[]

A column name or an array of column names to partition by. The offset is applied independently within each group.

#### offset?

`number`

The distance from the current row to the source row. Positive values read from following rows, negative values read from preceding rows, and `0` reads from the current row. Defaults to `1`.

## Returns

`this`

The table, so methods can be chained.

## Examples

```ts
// The default offset of 1 copies the value from the following row (N + 1).
await table.cloneColumnWithOffset("value", "next_value").log();
```

```ts
// Copy the sales value from two rows earlier.
await table.cloneColumnWithOffset("sales", "sales_2_rows_ago", { offset: -2 }).log();
```

```ts
// Copy the temperature from the preceding row within each city.
await table.cloneColumnWithOffset("temperature", "prev_temp_by_city", {
  offset: -1,
  by: "city",
}).log();
```

```ts
// Copy the stock price from the preceding row within each stock symbol and exchange group.
await table.cloneColumnWithOffset("stock_price", "prev_price_by_stock_and_exchange", {
  offset: -1,
  by: ["stock_symbol", "exchange"],
}).log();
```

## Inherited from

`SimpleTableCore.cloneColumnWithOffset`
