import { queueAsyncBarrier } from "@nshiab/simple-data-analysis-core/helpers";
import type SimpleTable from "../class/SimpleTable.ts";

type LoadSheetOptions = NonNullable<Parameters<SimpleTable["loadSheet"]>[1]>;

export default function loadSheet(
  table: SimpleTable,
  sheetUrl: string,
  options: LoadSheetOptions = {},
): SimpleTable {
  const { credentials, ...sheetOptions } = structuredClone(options);
  queueAsyncBarrier(table, {
    method: "loadSheet()",
    parameters: { sheetUrl, options: sheetOptions },
    execute: async () => {
      const { getSheetData } = await import("@nshiab/journalism-google");
      const { apiEmailEnvVar, apiKeyEnvVar, ...getSheetOptions } = sheetOptions;
      table.loadArray(
        await getSheetData(sheetUrl, {
          ...getSheetOptions,
          ...(credentials === undefined ? {} : { credentials }),
          apiEmail: apiEmailEnvVar,
          apiKey: apiKeyEnvVar,
        }),
      );
    },
  });
  return table;
}
