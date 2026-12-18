[**Simple Data Analysis v6.0.42**](../../index.md)

***

[Simple Data Analysis](../../globals.md) / [SimpleTable](../SimpleTable.md) / splitSpread

# Method: splitSpread()

> **splitSpread**(`column`, `separator`, `newColumns`, `options?`): `this`

Defined in: [simple-data-analysis-core/src/class/SimpleTable.ts:5479](https://github.com/nshiab/simple-data-analysis-core/blob/v2.1.39/src/class/SimpleTable.ts#L5479)

Splits strings in a specified column by a separator and spreads the resulting parts into multiple new columns.

Each part of the split string will be stored in a separate column. The number of columns created is determined by the length of the `newColumns` array.
If a row has fewer parts than the number of new columns, the extra columns contain empty strings. Strict mode also logs a warning.
If a row has more parts than the number of new columns, an error will be thrown unless `strict` is set to `false`.

## Parameters

### column

`string`

The name of the column containing the strings to be split.

### separator

`string`

The substring to use as a delimiter for splitting the strings.

### newColumns

`string`[]

An array of column names for the extracted parts.

### options?

Optional configuration.

#### strict?

`boolean`

If `false`, skips the part count checks. Defaults to `true`.

## Returns

`this`

The table, so methods can be chained.

## Examples

```ts
// Split 'fullName' on a comma followed by a space and spread into 'lastName' and 'firstName'
// e.g., "Shiab, Nael" -> lastName: "Shiab", firstName: "Nael"
await table.splitSpread("fullName", ", ", ["lastName", "firstName"]).log();
```

```ts
// Split 'address' on a comma followed by a space and spread into three columns
// e.g., "123 Main St, Anytown, USA" -> street: "123 Main St", city: "Anytown", country: "USA"
await table.splitSpread("address", ", ", ["street", "city", "country"]).log();
```

```ts
// Skip part count checks for performance
await table.splitSpread("data", "|", ["col1", "col2"], { strict: false }).log();
```

## Inherited from

`SimpleTableCore.splitSpread`
