[**Simple Data Analysis v6.0.33**](../../index.md)

***

[Simple Data Analysis](../../globals.md) / [SimpleTable](../SimpleTable.md) / sample

# Method: sample()

> **sample**(`count`, `options?`): `this`

Defined in: [simple-data-analysis-core/src/class/SimpleTable.ts:1961](https://github.com/nshiab/simple-data-analysis-core/blob/v2.1.31/src/class/SimpleTable.ts#L1961)

Selects random rows from the table, removing all others. You can optionally specify a seed to ensure repeatable sampling.

To spot-check results, pass a confidence level and a target margin of error.
The method calculates how many rows to draw for you to review.

To estimate an average, also pass the numeric `column`. The sample is sized
and drawn using rows with finite values in that column.

## Parameters

### count

`string` \| `number` \| \{ `column?`: `string`; `confidenceLevel`: `90` \| `95` \| `99`; `marginOfError`: `number`; \}

A row count, a percentage string such as `"10%"`, or settings for estimating a percentage or an average.

`string`

***

`number`

***

#### Type Literal

\{ `column?`: `string`; `confidenceLevel`: `90` \| `95` \| `99`; `marginOfError`: `number`; \}

A row count, a percentage string such as `"10%"`, or settings for estimating a percentage or an average.

##### column?

`string`

The numeric column whose average you want to estimate.

##### confidenceLevel

`90` \| `95` \| `99`

The confidence level as a percentage. Use `90`, `95`, or `99`.

##### marginOfError

`number`

The target margin of error. Use `1` to `100` percentage points for a percentage, or a positive number in the column's units for an average.

### options?

An optional object with configuration options:

#### seed?

`number`

A number specifying the seed for repeatable sampling. Using the same seed will always yield the same random rows. Defaults to a random seed.

## Returns

`this`

The table, so methods can be chained.

## Examples

```ts
// Select 100 random rows from the table
await table.sample(100).log();
```

```ts
// Select 10% of the rows randomly
await table.sample("10%").log();
```

```ts
// Select random rows with a specific seed for repeatable results
await table.sample("10%", { seed: 123 }).log();
```

```ts
// Draw 278 of 1,000 rows to spot-check classification results.
await table.sample({ confidenceLevel: 95, marginOfError: 5 }, { seed: 123 }).log();
```

```ts
// Sample repair costs to estimate the average within $100 at 95% confidence.
await table.sample({ column: "repairCost", confidenceLevel: 95, marginOfError: 100 }).log();
```

## Inherited from

`SimpleTableCore.sample`
