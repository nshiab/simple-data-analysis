import { initializeAIMetrics } from "../helpers/initializeAIMetrics.ts";
import { retainEmbeddingMetadata } from "../helpers/ensureEmbeddingColumn.ts";
import validateAIRequestOptions from "../helpers/validateAIRequestOptions.ts";
import {
  assertNewColumns,
  queueAsyncBarrier,
  updateColumnsWithJS,
} from "@nshiab/simple-data-analysis-core/helpers";
import type SimpleTable from "../class/SimpleTable.ts";
import {
  type GenerationOptions,
  resolveGenerationProvider,
  snapshotAIOptions,
} from "../helpers/aiOptions.ts";
import resolveAIFile, { isRemoteAIFile, validateAIFile } from "../helpers/resolveAIFile.ts";
import processAIRowsResponse from "../helpers/processAIRowsResponse.ts";
import type { ScheduleAIRequest } from "../helpers/runAIRequestPool.ts";

type AIRow = { [key: string]: unknown };
type AIRowByRowOptions = NonNullable<Parameters<SimpleTable["aiRowByRow"]>[3]>;
type RowFileOptions = Exclude<AIRowByRowOptions["file"], boolean | undefined>;
type RowGeneration = GenerationOptions & { provider: ReturnType<typeof resolveGenerationProvider> };

function addRowFile(
  generation: RowGeneration,
  file: RowFileOptions & { column: string },
  row: AIRow,
): GenerationOptions {
  const path = row[file.column];
  if (typeof path !== "string" || path.trim() === "") {
    throw new Error(`File column ${JSON.stringify(file.column)} must contain a non-empty path.`);
  }

  const attachment = resolveAIFile(path, file);
  if (generation.provider === "ollama") {
    const { type } = attachment;
    if ((type !== "image" && type !== "text") || isRemoteAIFile(path)) {
      throw new Error(`Ollama row attachments require a local image or text file: ${path}`);
    }
    return { ...generation, files: [...(generation.files ?? []), { path, type }] };
  }

  return {
    ...generation,
    files: [...(generation.files ?? []), { path, ...attachment }],
  };
}

export default function aiRowByRow(
  table: SimpleTable,
  columns: string | string[],
  newColumn: string | string[],
  prompt: string,
  options: AIRowByRowOptions = {},
): void {
  const inputColumns = Array.isArray(columns) ? [...columns] : [columns];
  const newColumns = Array.isArray(newColumn) ? [...newColumn] : [newColumn];
  options = snapshotAIOptions(options);

  queueAsyncBarrier(table, {
    method: "aiRowByRow()",
    parameters: { columns: inputColumns, newColumn: newColumns, prompt },
    execute: () => runAIRowByRow(table, inputColumns, newColumns, prompt, options),
  });
}

async function runAIRowByRow(
  table: SimpleTable,
  columns: string[],
  newColumns: string[],
  prompt: string,
  options: AIRowByRowOptions,
): Promise<void> {
  if (options.verbose) {
    console.log("\naiRowByRow()");
  }

  const batchSize = options.batchSize ?? 1;
  const concurrency = options.concurrency ?? 1;
  if (!Number.isSafeInteger(batchSize) || batchSize < 1) {
    throw new Error("batchSize must be a positive integer.");
  }
  validateAIRequestOptions(options);
  validateAIFile(options.file);
  const file = options.file === true ? {} : options.file;
  let rowFile: (RowFileOptions & { column: string }) | undefined;
  if (file) {
    if (batchSize !== 1) {
      throw new Error("batchSize must be 1 when using file attachments.");
    }
    const column = file.column ?? (columns.length === 1 ? columns[0] : undefined);
    if (column === undefined || !columns.includes(column)) {
      throw new Error("file.column must identify one of the selected input columns.");
    }
    rowFile = { ...file, column };
  }
  const outputColumns =
    options.errorColumn === undefined ? newColumns : [...newColumns, options.errorColumn];
  const types = await table.getTypes();
  assertNewColumns(types, outputColumns, "aiRowByRow()");

  const generation = {
    ...options.generation,
    provider: resolveGenerationProvider(options.generation),
    processResponse: undefined,
  } as RowGeneration;
  const metrics = options.metrics && initializeAIMetrics(options.metrics);
  const promptColumns = columns.filter((column) => column !== rowFile?.column);
  const state = {
    nextRequestStart: 0,
    completed: 0,
    total: Math.ceil((await table.getRowCount()) / batchSize),
  };
  await updateColumnsWithJS(
    table,
    columns,
    outputColumns,
    async (rows) => {
      const [{ default: askAI }, { default: buildAIRowsRequest }, { default: runAIRequestPool }] =
        await Promise.all([
          import("../helpers/askAI.ts"),
          import("../helpers/buildAIRowsRequest.ts"),
          import("../helpers/runAIRequestPool.ts"),
        ]);

      const batches: AIRow[][] = [];
      for (let i = 0; i < rows.length; i += batchSize) {
        batches.push(rows.slice(i, i + batchSize));
      }

      const tasks = batches.map((batch) => {
        const request = buildAIRowsRequest(batch, promptColumns, newColumns, prompt, {
          generation,
          extraInstructions: options.extraInstructions,
          hasAttachment: rowFile !== undefined,
        });

        return (scheduleRequest: ScheduleAIRequest) => {
          return askAI<AIRow[]>(request.prompt, {
            generation: rowFile ? addRowFile(generation, rowFile, batch[0]) : generation,
            systemPrompt: request.systemPrompt,
            schemaJson: request.schemaJson,
            metrics,
            verbose: options.verbose ? "row" : undefined,
            processResponse: (response) =>
              processAIRowsResponse(response, batch.length, newColumns, options),
            scheduleRequest: options.rateLimitPerMinute === undefined ? undefined : scheduleRequest,
          });
        };
      });

      const { results, errors } = await runAIRequestPool(tasks, concurrency, {
        metrics,
        retry: options.retry,
        retryCheck: options.retryCheck,
        minRequestIntervalMs:
          options.rateLimitPerMinute === undefined
            ? undefined
            : 60_000 / options.rateLimitPerMinute,
        logProgress: options.logProgress,
        state,
      });

      if (options.errorColumn === undefined) {
        const error = errors.find((item) => item !== undefined);
        if (error !== undefined) {
          throw error;
        }
      }

      const newRows: AIRow[] = [];
      for (let i = 0; i < batches.length; i++) {
        const result = results[i];
        if (result !== undefined) {
          for (let j = 0; j < result.length; j++) {
            newRows.push({
              ...result[j],
              ...(options.errorColumn === undefined ? {} : { [options.errorColumn]: null }),
            });
          }
          continue;
        }

        const error = errors[i];
        const errorMessage =
          error instanceof Error && error.message ? error.message : String(error);
        const emptyResult = Object.fromEntries(newColumns.map((name) => [name, null]));
        for (let j = 0; j < batches[i].length; j++) {
          newRows.push({
            ...emptyResult,
            [options.errorColumn as string]: errorMessage,
          });
        }
      }

      return newRows;
    },
    {
      batchSize: Math.max(batchSize, Math.floor(1000 / batchSize) * batchSize),
    },
  );
  await retainEmbeddingMetadata(table, types);
}
