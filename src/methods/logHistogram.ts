import type SimpleTable from "../class/SimpleTable.ts";

export default async function logHistogram(
  simpleTable: SimpleTable,
  values: string,
  options: {
    bins?: number;
    formatLabels?: (a: number, b: number) => string;
    compact?: boolean;
    width?: number;
  } = {},
) {
  const bins = options.bins ?? 10;

  const data = await simpleTable.sdb.customQuery(
    `
WITH params AS (
  SELECT
    ${bins} - 1 AS last_bin,
    min("${values}") AS min_value,
    max("${values}") AS max_value,
    (max("${values}") - min("${values}")) / ${bins} AS bin_size
  FROM "${simpleTable.name}"
),
bin_numbers AS (
  SELECT
    params.*,
    CASE
      WHEN data."${values}" = params.max_value THEN params.last_bin
      ELSE least(
        floor((data."${values}" - params.min_value) / params.bin_size),
        params.last_bin
      )
    END AS bin_number
  FROM "${simpleTable.name}" AS data CROSS JOIN params
  WHERE data."${values}" IS NOT NULL
)
SELECT
  min_value + bin_number * bin_size AS bin_start,
  CASE
    WHEN bin_number = last_bin THEN max_value
    ELSE min_value + (bin_number + 1) * bin_size
  END AS bin_end,
  bin_number = last_bin AS includes_end,
  CAST(count(*) AS INTEGER) AS frequency
FROM bin_numbers
GROUP BY bin_number, last_bin, min_value, max_value, bin_size
ORDER BY bin_number;`,
    { returnData: true },
  );

  const histogram = data as {
    bin_start: number;
    bin_end: number;
    includes_end: boolean;
    frequency: number;
  }[];
  const { logBarChart } = await import("@nshiab/journalism-dataviz");
  logBarChart(
    histogram.map((bin) => {
      const start = parseFloat(bin.bin_start.toFixed(10));
      const end = parseFloat(bin.bin_end.toFixed(10));
      return {
        binRange: options.formatLabels
          ? options.formatLabels(start, end)
          : `[${start} | ${end}${bin.includes_end ? "]" : ")"}`,
        frequency: bin.frequency,
      };
    }),
    "binRange",
    "frequency",
    {
      title: `Distribution of "${values}"`,
      totalLabel: "Number of data points",
      compact: options.compact,
      width: options.width,
    },
  );
}
