import validateAIRequestOptions from "../helpers/validateAIRequestOptions.ts";
import { queueAsyncBarrier, updateColumnsWithJS } from "@nshiab/simple-data-analysis-core/helpers";
import type SimpleTable from "../class/SimpleTable.ts";
import type {
  AskGeminiOptions,
  AskOllamaOptions,
  GenerationOptions,
} from "../helpers/aiOptions.ts";
import { snapshotAIOptions } from "../helpers/aiOptions.ts";
import processAIRowsResponse from "../helpers/processAIRowsResponse.ts";
import resolveAIProvider from "../helpers/resolveAIProvider.ts";
import type { ScheduleAIRequest } from "../helpers/runAIRequestPool.ts";

type AIRow = { [key: string]: unknown };
type AIRowByRowOptions = NonNullable<Parameters<SimpleTable["aiRowByRow"]>[3]>;
type RowFileOptions = NonNullable<AIRowByRowOptions["file"]>;

const fileTypes = Object.keys({
  text: true,
  image: true,
  video: true,
  audio: true,
  pdf: true,
} satisfies Record<RowFileOptions["type"], true>);

function isRemotePath(path: string): boolean {
  return path.startsWith("gs://") || /^https?:\/\//i.test(path);
}

function addRowFile(
  generation: AIRowByRowOptions["generation"],
  file: RowFileOptions & { column: string },
  row: AIRow,
): GenerationOptions {
  const path = row[file.column];
  if (typeof path !== "string" || path.trim() === "") {
    throw new Error(`File column ${JSON.stringify(file.column)} must contain a non-empty path.`);
  }

  const provider = generation?.provider ?? resolveAIProvider();
  const { type, videoMetadata } = file;
  if (provider === "ollama") {
    if ((type !== "image" && type !== "text") || isRemotePath(path)) {
      throw new Error(`Ollama row attachments require a local image or text file: ${path}`);
    }
    const options = generation as AskOllamaOptions | undefined;
    return { ...options, provider, files: [...(options?.files ?? []), { path, type }] };
  }

  const options = generation as AskGeminiOptions | undefined;
  return {
    ...options,
    provider,
    files: [...(options?.files ?? []), { path, type, videoMetadata }],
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
  const file = options.file;
  let rowFile: (RowFileOptions & { column: string }) | undefined;
  if (file !== undefined) {
    if (batchSize !== 1) {
      throw new Error("batchSize must be 1 when using file attachments.");
    }
    const column = file.column ?? (columns.length === 1 ? columns[0] : undefined);
    if (column === undefined || !columns.includes(column)) {
      throw new Error("file.column must identify one of the selected input columns.");
    }
    if (!fileTypes.includes(file.type)) {
      throw new Error(`file.type must be one of ${fileTypes.join(", ")}.`);
    }
    if (file.videoMetadata !== undefined && file.type !== "video") {
      throw new Error('file.videoMetadata requires file.type to be "video".');
    }
    rowFile = { ...file, column };
  }
  const promptColumns = columns.filter((column) => column !== rowFile?.column);
  const state = {
    nextRequestStart: 0,
    completed: 0,
    total: Math.ceil((await table.getRowCount()) / batchSize),
  };
  const outputColumns =
    options.errorColumn === undefined ? newColumns : [...newColumns, options.errorColumn];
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
          generation: options.generation,
          extraInstructions: options.extraInstructions,
          hasAttachment: rowFile !== undefined,
        });

        return (scheduleRequest: ScheduleAIRequest) => {
          const generation = rowFile
            ? addRowFile(options.generation, rowFile, batch[0])
            : options.generation;
          return askAI<AIRow[]>(request.prompt, {
            generation: { ...generation, processResponse: undefined },
            systemPrompt: request.systemPrompt,
            schemaJson: request.schemaJson,
            metrics: options.metrics,
            verbose: options.verbose ? "row" : undefined,
            processResponse: (response) =>
              processAIRowsResponse(response, batch.length, newColumns, options),
            scheduleRequest: options.rateLimitPerMinute === undefined ? undefined : scheduleRequest,
          });
        };
      });

      const { results, errors } = await runAIRequestPool(tasks, concurrency, {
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
}
