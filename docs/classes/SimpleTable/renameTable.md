[**Simple Data Analysis v6.0.42**](../../index.md)

***

[Simple Data Analysis](../../globals.md) / [SimpleTable](../SimpleTable.md) / renameTable

# Method: renameTable()

> **renameTable**(`name`): `Promise`\<[`SimpleTable`](../SimpleTable.md)\>

Defined in: [simple-data-analysis-core/src/class/SimpleTable.ts:360](https://github.com/nshiab/simple-data-analysis-core/blob/v2.1.39/src/class/SimpleTable.ts#L360)

Renames the current table to an unused name (case-insensitive for A–Z).
Renaming drops its full-text index. Pass any custom settings again on the next [bm25](bm25.md) call.

## Parameters

### name

`string`

The new name for the table.

## Returns

`Promise`\<[`SimpleTable`](../SimpleTable.md)\>

A promise that resolves to the renamed table.

## Example

```ts
// Rename the table to "new_employees"
await table.renameTable("new_employees");
await table.log();
```

## Inherited from

`SimpleTableCore.renameTable`
