import { stripVTControlCharacters } from "node:util";
import { test, expect, vi, afterEach } from "vite-plus/test";

afterEach(() => vi.restoreAllMocks());

import SimpleDB from "../../../src/class/SimpleDB.ts";
import { formatNumber } from "@nshiab/simple-data-analysis-core/helpers";

test("should log a histogram", async () => {
  const sdb = new SimpleDB();
  const table = sdb.newTable();
  const log = vi.spyOn(console, "log").mockImplementation(() => {});

  table.loadData("test/data/files/dailyTemperatures.csv");

  await table.logHistogram("t");
  expect(log).toHaveBeenCalled();
  expect(log.mock.calls.flat().map(String).join("\n").trim().length).toBeGreaterThan(0);
  expect(await table.getRowCount()).toBeGreaterThan(0);

  await sdb.close();
});

test("should log a histogram with options", async () => {
  const sdb = new SimpleDB();
  const table = sdb.newTable();
  const log = vi.spyOn(console, "log").mockImplementation(() => {});

  table.loadData("test/data/files/dailyTemperatures.csv");

  await table.logHistogram("t", {
    width: 10,
    bins: 25,
    compact: true,
    formatLabels(a, b) {
      return `${formatNumber(a, { decimals: 1 })} to ${formatNumber(b, { decimals: 1 })}°C`;
    },
  });
  expect(log).toHaveBeenCalled();
  expect(log.mock.calls.flat().map(String).join("\n").trim().length).toBeGreaterThan(0);
  expect(await table.getRowCount()).toBeGreaterThan(0);

  await sdb.close();
});

test("should include all occurrences of the maximum in the final bin", async () => {
  const sdb = new SimpleDB();
  const table = sdb.newTable();
  const log = vi.spyOn(console, "log").mockImplementation(() => {});

  table.loadArray([1, 2, 3, 3].map((value) => ({ value })));
  await table.logHistogram("value", { bins: 2 });
  await sdb.close();

  const output = stripVTControlCharacters(log.mock.calls.flat().map(String).join("\n"));
  expect(output).toContain("Number of data points: 4");
  expect(output).toMatch(/^\s*\[1 \| 2\) ┤█+ 1$/m);
  expect(output).toMatch(/^\s*\[2 \| 3\] ┤█+ 3$/m);
});

test("should log one bin for a constant column", async () => {
  const sdb = new SimpleDB();
  const table = sdb.newTable();
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const formatLabels = vi.fn((min: number, max: number) => `${min} to ${max}`);

  table.loadArray([{ value: 5 }, { value: 5 }, { value: null }]);
  await table.logHistogram("value", { formatLabels });
  await sdb.close();

  expect(formatLabels).toHaveBeenCalledExactlyOnceWith(5, 5);
  const output = stripVTControlCharacters(log.mock.calls.flat().map(String).join("\n"));
  expect(output).toContain("Number of data points: 2");
  expect(output).toMatch(/^\s*5 to 5 ┤█+ 2$/m);
});
