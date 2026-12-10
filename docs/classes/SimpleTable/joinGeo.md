[**Simple Data Analysis v6.0.33**](../../index.md)

***

[Simple Data Analysis](../../globals.md) / [SimpleTable](../SimpleTable.md) / joinGeo

# Method: joinGeo()

> **joinGeo**(`rightTable`, `method`, `options?`): `this`

Defined in: [simple-data-analysis-core/src/class/SimpleTable.ts:8853](https://github.com/nshiab/simple-data-analysis-core/blob/v2.1.31/src/class/SimpleTable.ts#L8853)

Merges the data of this table (considered the left table) with another table (the right table) based on a spatial relationship.
Note that the order of rows in the returned data is not guaranteed to be the same as in the original tables.

## Parameters

### rightTable

`SimpleTable`

The SimpleTable instance to be joined with this table.

### method

`"intersect"` \| `"inside"` \| `"withinDistance"`

Use `"intersect"` for geometries that share a point, `"inside"` when the right geometry covers the left geometry, or `"withinDistance"` for geometries within the specified distance.

### options?

An optional object with configuration options:

#### distance?

`number`

Required if `method` is `"withinDistance"`. The target distance for the spatial join. The unit depends on `distanceMethod`.

#### distanceMethod?

`"srs"` \| `"haversine"` \| `"spheroid"`

The method for distance calculations: `"srs"` (default, uses the SRS unit), `"haversine"` (uses meters, requires EPSG:4326 (WGS84) input), or `"spheroid"` (uses meters, requires EPSG:4326 (WGS84) input, most accurate but slowest).

#### excludeLeftGeometry?

`boolean`

Whether to exclude the selected `leftColumn` geometry from the result. Defaults to `false`.

#### excludeRightGeometry?

`boolean`

Whether to exclude the selected `rightColumn` geometry from the result. Defaults to `false`.

#### leftColumn?

`string`

The name of the column storing geometries in the left table (this table). If omitted, the method attempts to find one.

#### outputTable?

`string` \| `boolean`

If `true`, the results will be stored in a new table with a generated name. If a string, it will be used as the name for the new table. If `false` or omitted, the current table will be overwritten. Defaults to `false`.

#### rightColumn?

`string`

The name of the column storing geometries in the right table. If omitted, the method attempts to find one.

#### type?

`"inner"` \| `"left"` \| `"right"` \| `"full"`

The join type (`"inner"`, `"left"`, `"right"`, or `"full"`). Defaults to `"left"`.

## Returns

`this`

A table instance containing the spatially joined data (either the current table or a new table), so methods can be chained.

## Examples

```ts
// Merge data based on intersecting geometries, overwriting tableA
await tableA.joinGeo(tableB, "intersect").log();
```

```ts
// Merge data where geometries in tableA are inside geometries in tableB
await tableA.joinGeo(tableB, "inside").log();
```

```ts
// Join using both geometries without copying them into the result
await tableA.joinGeo(tableB, "intersect", {
  excludeLeftGeometry: true,
  excludeRightGeometry: true,
}).log();
```

```ts
// Merge data where geometries in tableA are within 10 units (SRS) of geometries in tableB
await tableA.joinGeo(tableB, "withinDistance", { distance: 10 }).log();
```

```ts
// Join EPSG:4326 points less than 10 kilometres (10,000 metres) apart.
await tableA.joinGeo(tableB, "withinDistance", { distance: 10_000, distanceMethod: "haversine" }).log();
```

```ts
// Merge data with specific geometry columns and an inner join type, storing results in a new table
const tableC = await tableA.joinGeo(tableB, "intersect", {
  leftColumn: "geometriesA",
  rightColumn: "geometriesB",
  type: "inner",
  outputTable: true,
}).log();
```

## Inherited from

`SimpleTableCore.joinGeo`
