import { SimpleTable as SimpleTableCore } from "@nshiab/simple-data-analysis-core";
import type SimpleDB from "./SimpleDB.ts";
import logBarChart from "../methods/logBarChart.ts";
import logDotChart from "../methods/logDotChart.ts";
import logLineChart from "../methods/logLineChart.ts";
import writeMap from "../methods/writeMap.ts";
import writeChart from "../methods/writeChart.ts";
import toSheet from "../methods/toSheet.ts";
import logHistogram from "../methods/logHistogram.ts";
import aiRowByRow from "../methods/aiRowByRow.ts";
import aiEmbeddings from "../methods/aiEmbeddings.ts";
import aiVectorSimilarity from "../methods/aiVectorSimilarity.ts";
import hybridSearch from "../methods/hybridSearch.ts";
import aiRAG from "../methods/aiRAG.ts";
import aiQuery from "../methods/aiQuery.ts";
import toBucket from "../methods/toBucket.ts";
import loadBucket from "../methods/loadBucket.ts";
import loadSheet from "../methods/loadSheet.ts";
import loadDatawrapper from "../methods/loadDatawrapper.ts";
import loadGeoDatawrapper from "../methods/loadGeoDatawrapper.ts";
import toDatawrapper from "../methods/toDatawrapper.ts";
import toGeoDatawrapper from "../methods/toGeoDatawrapper.ts";

/**
 * Represents a table within a SimpleDB database, capable of handling tabular, geospatial, and vector data.
 * Extends the core [`SimpleTable`](https://github.com/nshiab/simple-data-analysis-core/blob/v2.1.39/docs/classes/SimpleTable.md) class
 * from [`simple-data-analysis-core`](https://github.com/nshiab/simple-data-analysis-core) to include
 * additional AI, Google Sheets, and charting methods.
 * Integration dependencies load only when their operations execute, and are reused
 * by subsequent calls. Core-only pipelines do not load these dependencies.
 *
 * All core methods are available on this class.
 * See the [core SimpleTable reference](https://github.com/nshiab/simple-data-analysis-core/blob/v2.1.39/docs/classes/SimpleTable.md)
 * for inherited methods such as `loadData()`, `filter()`, and `log()`.
 *
 * @example
 * ```ts
 * // Create a SimpleDB instance (in-memory by default)
 * const sdb = new SimpleDB();
 *
 * // Create a table, load a CSV file, and log its first few rows
 * const employees = await sdb
 *   .newTable("employees")
 *   .loadData("./employees.csv")
 *   .log();
 *
 * // Close the database connection and free up resources
 * await sdb.close();
 * ```
 *
 * @example
 * ```ts
 * // Handling geospatial data
 * // Create a SimpleDB instance
 * const sdb = new SimpleDB();
 *
 * // Create a table and load geospatial data from a GeoJSON file
 * const boundaries = await sdb
 *   .newTable("boundaries")
 *   .loadGeoData("./boundaries.geojson")
 *   .log();
 *
 * // Close the database connection
 * await sdb.close();
 * ```
 *
 * @category Main
 */
export default class SimpleTable extends SimpleTableCore {
  /**
   * The SimpleDB instance this table belongs to.
   * @internal
   */
  declare sdb: SimpleDB;

  // ===================== AI METHODS =====================

  /**
   * Applies a prompt to each row using the selected input columns and stores the AI's response in one or more columns. A worker pool controls batching and concurrency.
   *
   * This method adds instructions for the response format. Set `verbose` to `true` to see the user and system prompts.
   *
   * This method uses [`journalism-ai`](https://github.com/nshiab/journalism-ai) to call Gemini, Vertex AI, or Ollama.
   *
   * Environment variables are named configuration values supplied to the running process. By default, this method reads `AI_PROVIDER` (`"gemini"` or `"ollama"`; defaults to `"gemini"`), `AI_MODEL` (for example, `"gemini-3-flash-preview"` or `"gemma3:4b"`), and, for Gemini, either `AI_KEY` (for example, `"your-gemini-api-key"`) or both `AI_PROJECT` (for example, `"my-google-cloud-project"`) and `AI_LOCATION` (for example, `"global"`). Values passed through `generation` override the corresponding environment values. When using Ollama, ensure it is running.
   *
   * Gemini requests default to `"low"` thinking when both `generation.thinkingLevel` and `generation.thinkingBudget` are omitted. To override the default, set either option to a value your model supports.
   *
   * Pass one input column to send a list of values or several input columns to send a list of objects keyed by column name. Use `file` to attach one file per row. Pass `file: true` for a single column of paths or URLs. With several columns, set `file.column`. SDA infers each type from the extension unless you specify `file.type`. The other selected columns supply context in the prompt. Use `generation.files` for attachments shared across every request.
   *
   * Pass local files to Gemini or Ollama. Gemini also accepts HTTP(S) URLs, including YouTube, and Cloud Storage URIs (`gs://`). Use `videoMetadata` with Gemini to clip videos or change the frame sampling rate. In automatic mode, video settings apply only to video rows.
   *
   * To manage rate limits, use `batchSize` to process multiple rows per request and `rateLimitPerMinute` to pace requests across the worker pool. Per-row attachments require `batchSize: 1`. The `concurrency` option controls how many requests may run in parallel.
   *
   * Pass a plain JSON Schema object through `generation.schemaJson`. The schema must describe an array with one object per input row, even with `batchSize: 1`. Each object's properties must match the requested output columns. Use `enum` to restrict an output column to a fixed set of values, such as category labels. With Zod, use `z.toJSONSchema(z.array(rowSchema))` to generate the JSON Schema object.
   *
   * Pass `processResponse` directly to `aiRowByRow()` to transform or validate each generated row, including on cache hits. Return an object with the requested columns, or a promise of it.
   *
   * `journalism-ai` caches the original model response in `.journalism-cache` only after the entire batch passes validation. If `processResponse` throws or rejects, or a row fails validation, `journalism-ai` skips caching a fresh response or removes the cached entry. Each retry requests a new response for the whole batch.
   *
   * Editing a local file triggers a fresh request. Remote files are cached by URI, so set `generation.cache: false` to refresh a file replaced at the same URI. Explicit `generation.credentials` bypass this cache. A whole-table {@link SimpleTable.cache | cache()} hit skips processing and leaves metrics unchanged.
   *
   * By default, a failed batch throws. Set `errorColumn` to store the error on every row in the failed batch, set its output columns to `NULL`, and continue processing other batches. Successful rows contain `NULL` in the error column.
   *
   * Only the selected input columns and generated columns pass through JavaScript. Unrelated SQL values and types, including vectors and geometry, remain in DuckDB. SDA writes generated columns to a temporary DuckDB table in batches and merges them into the original table after all batches finish. Generated values determine the output column types. If generation or staging throws, the original table keeps its prior data.
   *
   * This method queues the AI processing; requests are sent when an async observer method (like `getData()` or `log()`) is awaited, or when `run()` is called.
   *
   * @example
   * Restrict an output column to a fixed set of values with `generation.schemaJson`.
   * This example uses your configured AI provider and model.
   *
   * ```ts
   * const schemaJson = {
   *   type: "array",
   *   items: {
   *     type: "object",
   *     properties: {
   *       gender: { type: "string", enum: ["Man", "Woman", "Neutral"] },
   *     },
   *     required: ["gender"],
   *     additionalProperties: false,
   *   },
   * };
   *
   * await sdb
   *   .newTable("people")
   *   .loadArray([{ name: "Marie" }, { name: "John" }, { name: "Alex" }])
   *   .aiRowByRow("name", "gender", 'Infer gender from name. Use "Neutral" for unisex names.', {
   *     generation: { schemaJson },
   *   })
   *   .log();
   * ```
   *
   * @example
   * Configure the provider, batching, concurrency, retries, rate limiting, error handling, and verbose logging.
   *
   * ```ts
   * await sdb
   *   .newTable("people_batched")
   *   .loadArray([{ name: "Marie" }, { name: "John" }, { name: "Alex" }])
   *   .aiRowByRow("name", "gender", 'Infer gender from name. Use "Neutral" for unisex names.', {
   *     generation: { provider: "gemini", model: "gemini-3-flash-preview" },
   *     batchSize: 10, // Process up to 10 rows per request
   *     concurrency: 5, // Process up to 5 requests concurrently
   *     errorColumn: "error", // Store failed rows instead of throwing
   *     retry: 3, // Retry the batch up to 3 times on failure
   *     rateLimitPerMinute: 15, // Limit requests to 15 per minute
   *     logProgress: true, // Count completed batches
   *     verbose: true, // Show the prompts and results
   *   })
   *   .log();
   *
   * // Example results:
   * // [
   * //   { name: "Marie", gender: "Woman", error: null },
   * //   { name: "John", gender: "Man", error: null },
   * //   { name: "Alex", gender: "Neutral", error: null },
   * // ]
   * ```
   *
   * @example
   * ```ts
   * // Set these environment variables before running:
   * // AI_PROVIDER=gemini
   * // AI_MODEL=gemini-3-flash-preview
   * // AI_KEY=your-gemini-api-key
   * const cities = await sdb
   *   .newTable("cities")
   *   .loadArray([
   *     { city: "Marrakech" },
   *     { city: "Kyoto" },
   *     { city: "Auckland" },
   *   ])
   *   .aiRowByRow(
   *     "city",
   *     ["country", "continent"], // Multiple new columns
   *     `Give me the country and continent of the city.`,
   *     { verbose: true },
   *   )
   *   .log();
   *
   * // Example results:
   * // [
   * //   { city: "Marrakech", country: "Morocco", continent: "Africa" },
   * //   { city: "Kyoto", country: "Japan", continent: "Asia" },
   * //   { city: "Auckland", country: "New Zealand", continent: "Oceania" },
   * // ]
   * ```
   *
   * @example
   * ```ts
   * const names = await sdb
   *   .newTable("names")
   *   .loadArray([{ name: "Marie" }, { name: "John" }])
   *   .aiRowByRow("name", "description", "Describe this name.", {
   *     generation: { provider: "ollama", model: "gemma3:4b" },
   *   })
   *   .log();
   * ```
   *
   * @example
   * ```ts
   * await sdb
   *   .newTable("country_names")
   *   .loadArray([{ city: "Paris" }])
   *   .aiRowByRow("city", "country", "Return the country name.", {
   *     processResponse: (row) => {
   *       if (typeof row.country !== "string") throw new Error("Expected a country name.");
   *       return { country: row.country.trim() };
   *     },
   *     retry: 2,
   *   })
   *   .log();
   * ```
   *
   * @example
   * Summarize up to five files at a time. SDA infers each file's type from its path.
   * ```ts
   * await table
   *   .aiRowByRow("path", "summary", "Summarize this file.", {
   *     file: true,
   *     concurrency: 5,
   *     errorColumn: "summary_error",
   *   })
   *   .log();
   * ```
   *
   * @example
   * Attach a clip from each YouTube video and include its title in the prompt.
   *
   * ```ts
   * await sdb
   *   .newTable("videos")
   *   .loadArray([
   *     {
   *       "Video URL": "https://www.youtube.com/watch?v=0cBh_LwbkfE",
   *       "Video title": "Example video",
   *     },
   *   ])
   *   .aiRowByRow(["Video URL", "Video title"], "Summary", "Summarize the clip in one sentence.", {
   *     file: {
   *       column: "Video URL",
   *       type: "video",
   *       // FPS means frames per second. At 0.5 FPS, Gemini samples one frame every two seconds.
   *       videoMetadata: { startOffset: "0s", endOffset: "5s", fps: 0.5 },
   *     },
   *     generation: { provider: "gemini" },
   *     errorColumn: "AI error",
   *   })
   *   .log();
   * ```
   *
   * @example
   * ```ts
   * await table.aiRowByRow("city", "country", "Return the country name.", {
   *   generation: { credentials: "./generation-service-account.json" },
   * }).log();
   * ```
   *
   * @example
   * If SDA calls the provider three times for one batch, it counts three requests and two retries.
   * Success on the third call adds two errors and zero failures. Three failed calls add three errors and one failure.
   * ```ts
   * const metrics = {};
   * await table.aiRowByRow("city", "country", "Return the country name.", {
   *   retry: 2,
   *   errorColumn: "error",
   *   metrics,
   * }).log();
   * console.table(metrics);
   * ```
   *
   * @param columns - The name of an input column or an array of input column names.
   * @param newColumn - The name of the new column (or an array of column names) where the AI's response will be stored.
   * @param prompt - The input string to guide the AI's response.
   * @param options - Configuration options for the AI request.
   * @param options.batchSize - The number of rows to process in each batch. Defaults to `1` and must be `1` when attaching a file per row.
   * @param options.concurrency - The number of concurrent requests to send. Defaults to `1`.
   * @param options.errorColumn - The optional column where per-row error messages are stored. When omitted, a failed batch throws.
   * @param options.logProgress - Count completed batches, including cache hits and failures. Retries count once. Defaults to `false`.
   * @param options.generation - Optional Gemini or Ollama generation configuration. Use `generation.files` for attachments included in every request. Set `generation.credentials` to a Vertex AI service-account JSON file path or an object with its `email` and `privateKey`. This selects Vertex AI and uses `generation.project` and `generation.location` or `AI_PROJECT` and `AI_LOCATION`. The option requires omitting `generation.apiKey` and leaving `generation.vertex` enabled or unspecified.
   * @param options.retry - Number of additional attempts after a request failure. Must be a non-negative safe integer. Defaults to `0`.
   * @param options.retryCheck - A function that receives an error and returns whether it should be retried. Defaults to `undefined`.
   * @param options.rateLimitPerMinute - The maximum number of provider requests started per minute. Request starts are spaced across the worker pool; cached responses bypass the limit. Defaults to `undefined` (no limit).
   * @param options.verbose - Log each result, including the prompts, response and any thought summaries returned by the model. Defaults to `false`.
   * @param options.processResponse - Transforms or validates one generated row object. Return an object containing every requested column, or a promise of it. Runs on cache hits too. Throwing or rejecting follows the batch retry policy.
   * @param options.extraInstructions - Additional instructions to append to the prompt, providing more context or guidance for the AI.
   * @returns The table, so methods can be chained.
   * @category AI
   */
  aiRowByRow(
    columns: string | string[],
    newColumn: string | string[],
    prompt: string,
    options: {
      /**
       * Pass `true` to attach one file per row. Set `column` when selecting multiple
       * inputs. Set `type` for paths or URLs without a recognized extension.
       * The default type is `"auto"`. Set `videoMetadata` to apply clip offsets
       * such as `"5s"` or a sampling rate in frames per second only to videos.
       * @example
       * ```ts
       * await table.aiRowByRow("path", "summary", "Describe this file.", { file: true }).log();
       * ```
       */
      file?:
        | boolean
        | {
            column?: string;
            /** Infer the file type per row by default. @example "pdf" */
            type?: "auto" | "text" | "image" | "video" | "audio" | "pdf";
            /** Clip or sample video rows. @example { fps: 0.5 } */
            videoMetadata?: {
              /** Start of the clip. @example "0s" */
              startOffset?: string;
              /** End of the clip. @example "5s" */
              endOffset?: string;
              /** Frames per second. @example 0.5 */
              fps?: number;
            };
          };
      generation?: {
        systemPrompt?: string;
        model?: string;
        schemaJson?: unknown;
        cache?: boolean;
        temperature?: number;
      } & (
        | {
            provider?: "gemini" | undefined;
            apiKey?: string;
            vertex?: boolean;
            project?: string;
            location?: string;
            credentials?: { email: string; privateKey: string } | string;
            webSearch?: boolean;
            files?: {
              path: string;
              type: "image" | "video" | "audio" | "pdf" | "text";
            }[];
            thinkingBudget?: number;
            thinkingLevel?: "minimal" | "low" | "medium" | "high";
            safetyEnabled?: boolean;
            geminiParameters?: unknown;
            ollama?: never;
            contextWindow?: never;
            ollamaParameters?: never;
          }
        | {
            provider?: "ollama" | undefined;
            ollama?: unknown;
            files?: { path: string; type: "image" | "video" | "audio" | "pdf" | "text" }[];
            contextWindow?: number;
            thinkingLevel?: boolean | "low" | "medium" | "high";
            ollamaParameters?: unknown;
            apiKey?: never;
            vertex?: never;
            project?: never;
            location?: never;
            credentials?: never;
            webSearch?: never;
            thinkingBudget?: never;
            safetyEnabled?: never;
            geminiParameters?: never;
          }
      );
      batchSize?: number;
      concurrency?: number;
      errorColumn?: string;
      logProgress?: boolean;
      retry?: number;
      retryCheck?: (error: unknown) => Promise<boolean> | boolean;
      verbose?: boolean;
      rateLimitPerMinute?: number;
      processResponse?: (response: {
        [key: string]: unknown;
      }) => { [key: string]: unknown } | Promise<{ [key: string]: unknown }>;
      extraInstructions?: string;
      /**
       * Reuse this object to accumulate usage across calls. Omitted counters start at zero.
       * An invalid input can add an error without starting a provider request.
       * Tokens, cost and duration include cached results. Only fresh results add to
       * `totalUncachedCost`. Ollama adds no API cost. Estimates can miss billable
       * attempts when the provider omits usage data or response processing fails.
       * @example
       * ```ts
       * const metrics = {};
       * await table.aiRowByRow("city", "country", "Return the country name.", { metrics }).log();
       * console.log(metrics);
       * ```
       */
      metrics?: {
        /** Uncached provider calls, including SDA retries. @example 92 */
        totalRequests?: number;
        /** Successfully reused responses, counted once per batch. @example 10 */
        totalCacheHits?: number;
        /** SDA retries that started a provider call, included in `totalRequests`. SDK retries stay within the original call. @example 3 */
        totalRetries?: number;
        /** Failed attempts, including those followed by a successful retry. @example 4 */
        totalErrors?: number;
        /** Batches that ultimately failed, counted once per batch even when several rows are affected. @example 1 */
        totalFailures?: number;
        /** Reported input tokens, including cached results. @example 3500 */
        totalInputTokens?: number;
        /** Reported output tokens, including cached results. @example 750 */
        totalOutputTokens?: number;
        /** Estimated Gemini cost in USD, including cached results. @example 0.02 */
        totalCost?: number;
        /** Estimated Gemini cost in USD for successful fresh results. @example 0.01 */
        totalUncachedCost?: number;
        /** Sum of original durations in milliseconds, including cached results. Concurrent requests can overlap. @example 1500 */
        totalDurationMs?: number;
      };
    } = {},
  ): this {
    aiRowByRow(this, columns, newColumn, prompt, options);
    return this;
  }

  /**
   * Uses [`journalism-ai`](https://github.com/nshiab/journalism-ai) to generate one embedding per row from text or files and stores the vectors in a new column.
   *
   * Use `file: true` to embed a column of file paths. SDA infers each type from the filename extension, ignoring case. Set `file.type` to override detection. Unknown extensions produce a row error.
   *
   * Pass local files to Gemini or Ollama, or Cloud Storage URIs (`gs://`) to Gemini. Files are sent without conversion. Use `videoMetadata` with Gemini to clip videos or change the frame sampling rate. A text query can search the resulting vectors with the same embedding model.
   *
   * If a recording or document exceeds your model's input limit, use [`splitMedia()`](https://nshiab.github.io/journalism-media/functions/splitMedia.html) from `@nshiab/journalism-media` to split it into smaller parts.
   *
   * Environment variables are named configuration values supplied to the running process. By default, this method reads `AI_EMBEDDINGS_PROVIDER` (`"gemini"` or `"ollama"`), `AI_EMBEDDINGS_MODEL` (for example, `"gemini-embedding-2"` or `"nomic-embed-text"`), and, for Gemini, either `AI_KEY` (for example, `"your-gemini-api-key"`) or both `AI_PROJECT` (for example, `"my-google-cloud-project"`) and `AI_LOCATION` (for example, `"global"`). When `AI_EMBEDDINGS_PROVIDER` is unset or empty, embeddings use Ollama if `OLLAMA` is nonempty and Gemini otherwise. Values passed through `embeddings` override the corresponding environment values. When using Ollama, ensure it is running.
   *
   * Use `rateLimitPerMinute` to space provider request starts across the worker pool, including across transfer batches. Cached responses bypass pacing. The `concurrency` option bounds active tasks, and free slots refill as requests finish. Retries are disabled by default; set `retry` and optionally `retryCheck` to retry failed requests. Each dispatched retry respects the rate limit.
   *
   * By default, a terminal request failure stops new tasks and settles active work before throwing. Set `errorColumn` to continue instead: failed rows receive a `NULL` embedding and an error message, while successful rows receive `NULL` in the error column. If every request fails, the embedding column is entirely `NULL`. Check errors and handle null embeddings before indexing or searching. Errors in staging or retry-policy callbacks still throw.
   *
   * Use `logProgress` for completion counts and `verbose` for per-request details. Both are off by default and can be combined.
   *
   * On a cache hit, `durationMs` and `estimatedCost` describe the original request. When available, `cacheDurationMs` measures the current cache read.
   *
   * `journalism-ai` caches embeddings in `.journalism-cache` by default. Editing a local file triggers a fresh request. Cloud Storage files are cached by URI, so set `embeddings.cache: false` to refresh a file replaced at the same URI. A whole-table {@link SimpleTable.cache | cache()} hit skips processing and leaves metrics unchanged.
   *
   * Set `createIndex` to `true` to build an HNSW index on the generated column using the [duckdb-vss extension](https://github.com/duckdb/duckdb-vss) and speed up `aiVectorSimilarity`.
   *
   * Input text or paths, generated vectors, and any saved errors pass through JavaScript. Unrelated SQL values and types remain in DuckDB. Vectors are staged in bounded batches before adding the new column. Uncaught generation or staging failures leave the original table data unchanged.
   *
   * The work is queued and runs in chain order at the next awaited observer or `run()` call.
   *
   * @example
   * ```ts
   * // Set these environment variables before running:
   * // AI_EMBEDDINGS_PROVIDER=gemini
   * // AI_EMBEDDINGS_MODEL=gemini-embedding-2
   * // AI_KEY=your-gemini-api-key
   * const food = await sdb
   *   .newTable("food")
   *   .loadArray([
   *     { food: "pizza" },
   *     { food: "sushi" },
   *     { food: "burger" },
   *     { food: "pasta" },
   *     { food: "salad" },
   *     { food: "tacos" },
   *   ])
   *   .aiEmbeddings("food", "embeddings", {
   *     rateLimitPerMinute: 15,
   *     createIndex: true,
   *     logProgress: true,
   *     verbose: true,
   *   })
   *   .log();
   * ```
   *
   * @example
   * ```ts
   * // Generate embeddings with a local Ollama model.
   * const food = await table
   *   .aiEmbeddings("food", "embeddings", {
   *     embeddings: { provider: "ollama", model: "nomic-embed-text" },
   *   })
   *   .log();
   * ```
   *
   * @example
   * ```ts
   * // Retry requests and retain errors for inspection.
   * await table
   *   .aiEmbeddings("text", "embedding", {
   *     embeddings: { provider: "ollama", model: "nomic-embed-text" },
   *     errorColumn: "embedding_error",
   *     retry: 2,
   *     retryCheck: (error) => error instanceof Error,
   *     logProgress: true,
   *   })
   *   .log();
   * ```
   *
   * @example
   * ```ts
   * await table.aiEmbeddings("text", "text_embeddings", {
   *   embeddings: { provider: "gemini", vertex: true, credentials: "./embedding-service-account.json" },
   * }).log();
   * ```
   *
   * @example
   * Embed up to five files at a time and sample only the first minute of each video.
   * ```ts
   * await table
   *   .aiEmbeddings("path", "embedding", {
   *     file: { videoMetadata: { fps: 0.5, endOffset: "60s" } },
   *     embeddings: { provider: "gemini", vertex: true, model: "gemini-embedding-2" },
   *     concurrency: 5,
   *     errorColumn: "embedding_error",
   *   })
   *   .log();
   * ```
   *
   * @example
   * If SDA calls the provider three times for one row, it counts three requests and two retries.
   * Success on the third call adds two errors and zero failures. Three failed calls add three errors and one failure.
   * ```ts
   * const metrics = {};
   * await table.aiEmbeddings("text", "embedding", {
   *   retry: 2,
   *   errorColumn: "error",
   *   metrics,
   * }).log();
   * console.table(metrics);
   * ```
   *
   * @param column - The name of the column to be used as input for generating embeddings.
   * @param newColumn - The name of the new column where the generated embeddings will be stored.
   * @param options - Configuration options for the AI request.
   * @param options.createIndex - If `true`, an HNSW index will be created on the new column. Useful for speeding up the `aiVectorSimilarity` method. Defaults to `false`.
   * @param options.overwriteIndex - If `true` and `createIndex` is `true`, drops and recreates the VSS index even if it already exists. Defaults to `false`.
   * @param options.efConstruction - The number of candidate vertices to consider during index construction. Higher values result in more accurate indexes but increase build time. Defaults to 128.
   * @param options.efSearch - The number of candidates considered during HNSW search. Higher values can improve recall but increase search time. Defaults to 512 when building a new index. Reusing an index preserves its setting.
   * @param options.M - The maximum number of neighbors to keep for each vertex in the graph. Higher values result in more accurate indexes but increase build time and memory usage. Defaults to 16.
   * @param options.concurrency - The number of concurrent requests to send. Defaults to `1`.
   * @param options.embeddings - Optional Gemini or Ollama embedding configuration. Set `embeddings.credentials` to a Vertex AI service-account JSON file path or an object with its `email` and `privateKey`. This requires `provider: "gemini"` and `vertex: true`, plus a project and location from the options or environment. Omit `embeddings.apiKey` when using service-account credentials.
   * @param options.rateLimitPerMinute - The maximum number of provider requests started per minute. Must be positive and finite. Request starts are spaced across the worker pool; cached responses bypass the limit. Defaults to `undefined` (no limit).
   * @param options.errorColumn - Column for per-row error messages. Failed rows have a `NULL` embedding. Without this option, a failed request throws.
   * @param options.retry - Number of additional attempts after a request failure. Must be a non-negative safe integer. Defaults to `0`.
   * @param options.retryCheck - Optional synchronous or asynchronous predicate that decides whether a failed request may be retried while attempts remain. Defaults to `undefined`.
   * @param options.logProgress - Count completed requests across transfer batches, including cache hits and failures. Retries count once. Defaults to `false`.
   * @param options.verbose - Log dimensions, model, cache status, timing, token counts and estimated cost when available. Defaults to `false`.
   * @returns The table, so methods can be chained.
   * @category AI
   */
  aiEmbeddings(
    column: string,
    newColumn: string,
    options: {
      /**
       * Pass `true` or an object to read files. Omit or set to `false` for literal text.
       * The default type is `"auto"`. Set `type` to override extension detection.
       * Set `videoMetadata` in automatic or video mode to apply clip offsets
       * such as `"5s"` or a sampling rate in frames per second only to videos.
       * @example
       * ```ts
       * await table.aiEmbeddings("path", "vector", { file: true }).log();
       * ```
       */
      file?:
        | boolean
        | {
            /** Infer the file type per row by default. @example "pdf" */
            type?: "auto" | "text" | "image" | "video" | "audio" | "pdf";
            /** Clip or sample video rows. @example { fps: 0.5 } */
            videoMetadata?: {
              /** Start of the clip. @example "0s" */
              startOffset?: string;
              /** End of the clip. @example "5s" */
              endOffset?: string;
              /** Frames per second. @example 0.5 */
              fps?: number;
            };
          };
      /**
       * Reuse this object to accumulate usage across calls. Omitted counters start at zero.
       * An invalid input can add an error without starting a provider request.
       * Tokens, cost and duration include cached results. Only fresh results add to
       * `totalUncachedCost`. Ollama adds no API cost. Estimates can miss billable
       * attempts when the provider omits usage data or response processing fails.
       * @example
       * ```ts
       * const metrics = {};
       * await table.aiEmbeddings("text", "vector", { metrics }).log();
       * console.log(metrics);
       * ```
       */
      metrics?: {
        /** Uncached provider calls, including SDA retries. @example 92 */
        totalRequests?: number;
        /** Successfully reused responses, counted once per row. @example 10 */
        totalCacheHits?: number;
        /** SDA retries that started a provider call, included in `totalRequests`. SDK retries stay within the original call. @example 3 */
        totalRetries?: number;
        /** Failed attempts, including those followed by a successful retry. @example 4 */
        totalErrors?: number;
        /** Rows that ultimately failed. @example 1 */
        totalFailures?: number;
        /** Reported input tokens, including cached results. @example 3500 */
        totalInputTokens?: number;
        /** Embeddings contribute zero output tokens. @example 0 */
        totalOutputTokens?: number;
        /** Estimated Gemini cost in USD, including cached results. @example 0.02 */
        totalCost?: number;
        /** Estimated Gemini cost in USD for successful fresh results. @example 0.01 */
        totalUncachedCost?: number;
        /** Sum of original durations in milliseconds, including cached results. Concurrent requests can overlap. @example 1500 */
        totalDurationMs?: number;
      };
      embeddings?:
        | {
            provider?: never;
            model?: string;
            cache?: boolean;
            apiKey?: never;
            vertex?: never;
            project?: never;
            location?: never;
            credentials?: never;
            ollama?: never;
            contextWindow?: never;
          }
        | {
            provider: "gemini";
            model?: string;
            cache?: boolean;
            vertex?: false;
            apiKey?: string;
            project?: never;
            location?: never;
            credentials?: never;
            ollama?: never;
            contextWindow?: never;
          }
        | {
            provider: "gemini";
            model?: string;
            cache?: boolean;
            vertex: true;
            apiKey?: string;
            project?: string;
            location?: string;
            credentials?: { email: string; privateKey: string } | string;
            ollama?: never;
            contextWindow?: never;
          }
        | {
            provider: "ollama";
            model?: string;
            cache?: boolean;
            ollama?: {
              embeddingEndpoint?: string;
              embed(request: {
                model: string;
                input:
                  | string
                  | string[]
                  | { image: string }
                  | { audio: string }
                  | { video: string }
                  | { pdf: string };
                options?: { num_ctx?: number };
              }): Promise<{
                embeddings: number[][];
                /** Input tokens reported by Ollama. @example 24 */
                prompt_eval_count?: number;
                /** Request duration reported by Ollama in nanoseconds. @example 150000000 */
                total_duration?: number;
              }>;
            };
            contextWindow?: number;
            apiKey?: never;
            vertex?: never;
            project?: never;
            location?: never;
            credentials?: never;
          };
      createIndex?: boolean;
      overwriteIndex?: boolean;
      concurrency?: number;
      errorColumn?: string;
      retry?: number;
      retryCheck?: (error: unknown) => Promise<boolean> | boolean;
      logProgress?: boolean;
      verbose?: boolean;
      rateLimitPerMinute?: number;
      efConstruction?: number;
      efSearch?: number;
      M?: number;
    } = {},
  ): this {
    aiEmbeddings(this, column, newColumn, options);
    return this;
  }

  /**
   * Embeds a text query and returns the rows with the most similar vectors. Rows with null vectors are skipped. Zero or non-finite vectors can produce `NaN` similarity scores.
   * This method is useful for semantic search and text similarity tasks, computing cosine distance and sorting results by similarity.
   *
   * Environment variables are named configuration values supplied to the running process. By default, this method reads `AI_EMBEDDINGS_PROVIDER` (`"gemini"` or `"ollama"`), `AI_EMBEDDINGS_MODEL` (for example, `"gemini-embedding-2"` or `"nomic-embed-text"`), and, for Gemini, either `AI_KEY` (for example, `"your-gemini-api-key"`) or both `AI_PROJECT` (for example, `"my-google-cloud-project"`) and `AI_LOCATION` (for example, `"global"`). When `AI_EMBEDDINGS_PROVIDER` is unset or empty, embeddings use Ollama if `OLLAMA` is nonempty and Gemini otherwise. Values passed through `embeddings` override the corresponding environment values.
   *
   * Gemini, Vertex AI, and Ollama are supported. Use the same embedding model for the query and stored vectors.
   *
   * The query embedding is cached in `.journalism-cache` by default. Set `embeddings.cache` to `false` to disable this request cache, and remember to add `.journalism-cache` to your `.gitignore`.
   * To cache the resulting table and skip the entire operation, including processing, wrap it in {@link SimpleTable.cache | cache()}. This stores the table in `.sda-cache`.
   *
   * Without an index, DuckDB searches exactly using built-in cosine distance. Set `createIndex` to `true` to build an HNSW index with [duckdb-vss](https://github.com/duckdb/duckdb-vss). DuckDB can use an existing index even when `createIndex` is omitted or `similarityColumn` is requested. HNSW searches are approximate and can miss some of the closest matches. Scores are computed for the selected rows.
   * The work is queued and runs in chain order at the next awaited observer or `run()` call.
   *
   * @example
   * ```ts
   * // Set these environment variables before running:
   * // AI_EMBEDDINGS_PROVIDER=gemini
   * // AI_EMBEDDINGS_MODEL=gemini-embedding-2
   * // AI_KEY=your-gemini-api-key
   * const similarFood = await sdb
   *   .newTable("food")
   *   .loadArray([
   *     { food: "pizza" },
   *     { food: "sushi" },
   *     { food: "burger" },
   *     { food: "pasta" },
   *     { food: "salad" },
   *     { food: "tacos" },
   *   ])
   *   .aiEmbeddings("food", "embeddings")
   *   .aiVectorSimilarity("italian food", "embeddings", 3, {
   *     createIndex: true,
   *     minSimilarity: 0.6,
   *     similarityColumn: "score",
   *   })
   *   .log();
   * ```
   *
   * @example
   * ```ts
   * // Query an embedding column created with the same Ollama model.
   * const similarFood = await table
   *   .aiVectorSimilarity("italian food", "embeddings", 3, {
   *     embeddings: { provider: "ollama", model: "nomic-embed-text" },
   *   })
   *   .log();
   * ```
   *
   * @example
   * ```ts
   * // Include scores under the default "similarity" column name.
   * await table
   *   .aiVectorSimilarity("italian food", "embeddings", 3, {
   *     similarityColumn: true,
   *   })
   *   .log();
   * ```
   *
   * @example
   * ```ts
   * await table.aiVectorSimilarity("buttery pastry", "text_embeddings", 5, {
   *   embeddings: { provider: "gemini", vertex: true, credentials: "./embedding-service-account.json" },
   * }).log();
   * ```
   *
   * @param text - The text for which to generate an embedding and find similar content.
   * @param column - The column of numeric lists or arrays containing the stored embeddings.
   * @param nbResults - The maximum number of most similar results to return.
   * @param options - An optional object with configuration options:
   * @param options.minSimilarity - A threshold between 0.0 and 1.0 to filter out results that are not similar enough. For example, 0.7 ensures only results with a 70% similarity or higher are returned. Defaults to `undefined` (no threshold).
   * @param options.similarityColumn - Column name for cosine similarity scores. Pass `true` to use `similarity`. Omit it or pass `false` to skip scores.
   * @param options.createIndex - If `true`, creates an HNSW index on the embedding column, which must be a fixed-size `FLOAT` array. Defaults to `false`.
   * @param options.overwriteIndex - If `true` and `createIndex` is `true`, drops and recreates the VSS index even if it already exists. Defaults to `false`.
   * @param options.efConstruction - The number of candidate vertices to consider during index construction. Higher values result in more accurate indexes but increase build time. Defaults to 128.
   * @param options.efSearch - The number of candidates considered during HNSW search. Higher values can improve recall but increase search time. Defaults to 512 when building a new index. Reusing an index preserves its setting.
   * @param options.M - The maximum number of neighbors to keep for each vertex in the graph. Higher values result in more accurate indexes but increase build time and memory usage. Defaults to 16.
   * @param options.outputTable - The name of the table that receives the results. By default, the results replace the source table.
   * @param options.embeddings - Optional Gemini or Ollama embedding configuration. Set `embeddings.credentials` to a Vertex AI service-account JSON file path or an object with its `email` and `privateKey`. This requires `provider: "gemini"` and `vertex: true`, plus a project and location from the options or environment. Omit `embeddings.apiKey` when using service-account credentials.
   * @param options.verbose - Log query embedding dimensions and usage when available. Defaults to `false`.
   * @returns The table that will contain the similarity results, so methods can be chained.
   * @category AI
   */
  aiVectorSimilarity(
    text: string,
    column: string,
    nbResults: number,
    options: {
      /**
       * Accumulate usage for the query embedding.
       * Reuse this object across AI methods. Omitted counters start at zero.
       * Tokens, cost and duration include cached results. Only fresh results add to
       * `totalUncachedCost`. Ollama adds no API cost. Estimates can miss billable
       * attempts when the provider omits usage data or response processing fails.
       * @example
       * ```ts
       * const metrics = {};
       * await table.aiVectorSimilarity("zebra", "vector", 5, { metrics }).log();
       * console.log(metrics);
       * ```
       */
      metrics?: {
        /** Uncached provider calls, including SDA retries. @example 92 */
        totalRequests?: number;
        /** Successfully reused responses. @example 10 */
        totalCacheHits?: number;
        /** SDA retries that started a provider call, included in `totalRequests`. SDK retries stay within the original call. @example 3 */
        totalRetries?: number;
        /** Failed attempts, including those followed by a successful retry. @example 4 */
        totalErrors?: number;
        /** AI requests that ultimately failed. @example 1 */
        totalFailures?: number;
        /** Reported input tokens, including cached results. @example 3500 */
        totalInputTokens?: number;
        /** Embeddings contribute zero output tokens. @example 0 */
        totalOutputTokens?: number;
        /** Estimated Gemini cost in USD, including cached results. @example 0.02 */
        totalCost?: number;
        /** Estimated Gemini cost in USD for successful fresh results. @example 0.01 */
        totalUncachedCost?: number;
        /** Sum of original durations in milliseconds, including cached results. Concurrent requests can overlap. @example 1500 */
        totalDurationMs?: number;
      };
      embeddings?:
        | {
            provider?: never;
            model?: string;
            cache?: boolean;
            apiKey?: never;
            vertex?: never;
            project?: never;
            location?: never;
            credentials?: never;
            ollama?: never;
            contextWindow?: never;
          }
        | {
            provider: "gemini";
            model?: string;
            cache?: boolean;
            vertex?: false;
            apiKey?: string;
            project?: never;
            location?: never;
            credentials?: never;
            ollama?: never;
            contextWindow?: never;
          }
        | {
            provider: "gemini";
            model?: string;
            cache?: boolean;
            vertex: true;
            apiKey?: string;
            project?: string;
            location?: string;
            credentials?: { email: string; privateKey: string } | string;
            ollama?: never;
            contextWindow?: never;
          }
        | {
            provider: "ollama";
            model?: string;
            cache?: boolean;
            ollama?: {
              embeddingEndpoint?: string;
              embed(request: {
                model: string;
                input: string;
                options?: { num_ctx?: number };
              }): Promise<{ embeddings: number[][] }>;
            };
            contextWindow?: number;
            apiKey?: never;
            vertex?: never;
            project?: never;
            location?: never;
            credentials?: never;
          };
      createIndex?: boolean;
      overwriteIndex?: boolean;
      outputTable?: string;
      verbose?: boolean;
      efConstruction?: number;
      efSearch?: number;
      M?: number;
      minSimilarity?: number;
      similarityColumn?: string | boolean;
    } = {},
  ): this {
    return aiVectorSimilarity(this, text, column, nbResults, options) as this;
  }

  /**
   * Searches text using vector similarity, BM25, or both. When both searches are enabled, it runs them in parallel and uses Reciprocal Rank Fusion (RRF) to rank their combined results. With one search enabled, it uses that search's ranking. The results replace the current table unless `outputTable` is specified.
   *
   * Vector search embeds only the query. Pass an existing `embeddingColumn`. To create one, use {@link SimpleTable.aiEmbeddings | aiEmbeddings()}. Set `vectorSearch: false` for BM25 alone.
   *
   * Use the same embedding model for the query and stored vectors. Rows with null vectors can still match through BM25.
   *
   * Query embeddings are cached in `.journalism-cache` by default. Set `embeddings.cache: false` to disable this cache. Use {@link SimpleTable.cache | cache()} to cache a whole table explicitly.
   *
   * This method supports Gemini, Vertex AI, and Ollama embeddings.
   *
   * Environment variables are named configuration values supplied to the running process. By default, this method reads `AI_EMBEDDINGS_PROVIDER` (`"gemini"` or `"ollama"`), `AI_EMBEDDINGS_MODEL` (for example, `"gemini-embedding-2"` or `"nomic-embed-text"`), and, for Gemini, either `AI_KEY` (for example, `"your-gemini-api-key"`) or both `AI_PROJECT` (for example, `"my-google-cloud-project"`) and `AI_LOCATION` (for example, `"global"`). When `AI_EMBEDDINGS_PROVIDER` is unset or empty, embeddings use Ollama if `OLLAMA` is nonempty and Gemini otherwise. Values passed through `embeddings` override the corresponding environment values.
   *
   * When BM25 search is enabled, its required full-text search index is created or reused automatically. Set `createIndex` to `true` to build an HNSW index for vector search using [duckdb-vss](https://github.com/duckdb/duckdb-vss). DuckDB can reuse an existing HNSW index even when returning vector scores. HNSW searches are approximate and can miss some of the closest matches.
   *
   * The work is queued and runs in chain order at the next awaited observer or `run()` call.
   *
   * @example
   * ```ts
   * // Set these environment variables before running:
   * // AI_EMBEDDINGS_PROVIDER=gemini
   * // AI_EMBEDDINGS_MODEL=gemini-embedding-2
   * // AI_KEY=your-gemini-api-key
   * // Load a dataset of recipes
   * const sdb = new SimpleDB();
   * const results = await sdb
   *   .newTable("recipes")
   *   .loadData("recipes.parquet")
   *   .aiEmbeddings("Recipe", "vector", { concurrency: 5, logProgress: true })
   *   .hybridSearch("buttery pastry for breakfast", "Dish", "Recipe", 10, {
   *     embeddingColumn: "vector",
   *     verbose: true,
   *   })
   *   .log();
   * ```
   *
   * @example
   * ```ts
   * // Search the original audio and the transcripts together.
   * const embeddings = { provider: "gemini", vertex: true, location: "global", model: "gemini-embedding-2" } as const;
   * await clips
   *   .aiEmbeddings("path", "audioVector", { file: true, embeddings, concurrency: 5 })
   *   .hybridSearch("electricity subsidies", "clipId", "transcript", 10, {
   *     embeddingColumn: "audioVector",
   *     embeddings,
   *     outputTable: "matches",
   *   })
   *   .selectColumns(["clipId", "path", "transcript"])
   *   .log();
   * ```
   *
   * @example
   * ```ts
   * await table.hybridSearch("buttery pastry", "Dish", "Recipe", 10, {
   *   vectorSearch: false,
   * }).log();
   * ```
   *
   * @param query - The search query text.
   * @param idColumn - The name of the column containing unique identifiers for each row.
   * @param textColumn - The name of the column containing the text content to search through.
   * @param nbResults - The number of most similar rows to retrieve.
   * @param options - Configuration options for the hybrid search.
   * @param options.embeddingColumn - Existing vector column. Required unless `vectorSearch` is `false`.
   * @param options.embeddings - Gemini or Ollama configuration for the query. Set `embeddings.credentials` to a Vertex AI service-account JSON file path or an object with its `email` and `privateKey`. This requires `provider: "gemini"` and `vertex: true`, plus a project and location from the options or environment. Omit `embeddings.apiKey` when using service-account credentials.
   * @param options.verbose - Log embedding dimensions, usage, result IDs and search timings. Defaults to `false`.
   * @param options.createIndex - If `true`, creates or reuses an HNSW index on the selected embedding column, which must be a fixed-size `FLOAT` array. Defaults to `false`.
   * @param options.efConstruction - The number of candidate vertices to consider during index construction. Higher values result in more accurate indexes but increase build time. Defaults to 128.
   * @param options.efSearch - The number of candidates considered during HNSW search. Higher values can improve recall but increase search time. Defaults to 512 when building a new index. Reusing an index preserves its setting.
   * @param options.M - The maximum number of neighbors to keep for each vertex in the graph. Higher values result in more accurate indexes but increase build time and memory usage. Defaults to 16.
   * @param options.stemmer - The language stemmer to apply for BM25 word normalization. Supports multiple languages or "none" to disable stemming. Defaults to `'porter'`.
   * @param options.stopwords - The stopword list for the BM25 full-text index. Use `"english"` (the default), `"none"`, or the name of a custom stopwords table.
   * @param options.ignore - The regular expression of patterns to be ignored for the BM25 FTS index. Defaults to "(\\.|[^a-z])+".
   * @param options.stripAccents - A boolean indicating whether to remove accents for the BM25 FTS index. Defaults to true.
   * @param options.lower - A boolean indicating whether to convert all text to lowercase for the BM25 FTS index. Defaults to true.
   * @param options.k - The BM25 k parameter controlling term frequency saturation. Defaults to `1.2`.
   * @param options.b - The BM25 b parameter controlling document length normalization (0-1 range). Defaults to `0.75`.
   * @param options.conjunctive - If `true`, all terms in the query string must be present in order for a document to be retrieved during the BM25 search. Defaults to `false`.
   * @param options.bm25 - If `true`, includes BM25 text search in the hybrid search. Defaults to `true`.
   * @param options.bm25MinScore - A threshold to filter BM25 results. Only rows with a BM25 score above this value will be included in the final results. Defaults to `undefined` (no threshold).
   * @param options.bm25ScoreColumn - Adds a column with this name containing the BM25 scores. Rows outside the BM25 results receive `NULL`.
   * @param options.vectorSearch - If `true`, includes vector similarity search in the hybrid search. Defaults to `true`.
   * @param options.vectorMinSimilarity - A threshold between 0.0 and 1.0 to filter out vector search results that are not similar enough. For example, 0.7 ensures only results with a 70% similarity or higher are included in the final results. Defaults to `undefined` (no threshold).
   * @param options.vectorSimilarityColumn - Adds a column with this name containing the vector similarity scores. Rows outside the vector results receive `NULL`.
   * @param options.outputTable - The name of a new table where the results will be stored. If not provided, the current table will be replaced with the search results.
   * @param options.times - An optional object to track timing information. If provided, it will be updated with detailed timing breakdowns (embeddingStart, embeddingEnd, vectorSearchStart, vectorSearchEnd, bm25Start, bm25End). Useful when calling from aiRAG to get combined timing information.
   * @returns The table that will contain the search results, so methods can be chained.
   * @category AI
   */
  hybridSearch(
    query: string,
    idColumn: string,
    textColumn: string,
    nbResults: number,
    options: {
      /**
       * Accumulate usage for the query embedding. Keyword-only search leaves the totals unchanged.
       * Reuse this object across AI methods. Omitted counters start at zero.
       * Tokens, cost and duration include cached results. Only fresh results add to
       * `totalUncachedCost`. Ollama adds no API cost. Estimates can miss billable
       * attempts when the provider omits usage data or response processing fails.
       * @example
       * ```ts
       * const metrics = {};
       * await table.hybridSearch("zebra", "id", "text", 5, { embeddingColumn: "vector", metrics }).log();
       * console.log(metrics);
       * ```
       */
      metrics?: {
        /** Uncached provider calls, including SDA retries. @example 92 */
        totalRequests?: number;
        /** Successfully reused responses. @example 10 */
        totalCacheHits?: number;
        /** SDA retries that started a provider call, included in `totalRequests`. SDK retries stay within the original call. @example 3 */
        totalRetries?: number;
        /** Failed attempts, including those followed by a successful retry. @example 4 */
        totalErrors?: number;
        /** AI requests that ultimately failed. @example 1 */
        totalFailures?: number;
        /** Reported input tokens, including cached results. @example 3500 */
        totalInputTokens?: number;
        /** Embeddings contribute zero output tokens. @example 0 */
        totalOutputTokens?: number;
        /** Estimated Gemini cost in USD, including cached results. @example 0.02 */
        totalCost?: number;
        /** Estimated Gemini cost in USD for successful fresh results. @example 0.01 */
        totalUncachedCost?: number;
        /** Sum of original durations in milliseconds, including cached results. Concurrent requests can overlap. @example 1500 */
        totalDurationMs?: number;
      };
      embeddingColumn?: string;
      embeddings?:
        | {
            provider?: never;
            model?: string;
            cache?: boolean;
            apiKey?: never;
            vertex?: never;
            project?: never;
            location?: never;
            credentials?: never;
            ollama?: never;
            contextWindow?: never;
          }
        | {
            provider: "gemini";
            model?: string;
            cache?: boolean;
            vertex?: false;
            apiKey?: string;
            project?: never;
            location?: never;
            credentials?: never;
            ollama?: never;
            contextWindow?: never;
          }
        | {
            provider: "gemini";
            model?: string;
            cache?: boolean;
            vertex: true;
            apiKey?: string;
            project?: string;
            location?: string;
            credentials?: { email: string; privateKey: string } | string;
            ollama?: never;
            contextWindow?: never;
          }
        | {
            provider: "ollama";
            model?: string;
            cache?: boolean;
            ollama?: {
              embeddingEndpoint?: string;
              embed(request: {
                model: string;
                input: string;
                options?: { num_ctx?: number };
              }): Promise<{ embeddings: number[][] }>;
            };
            contextWindow?: number;
            apiKey?: never;
            vertex?: never;
            project?: never;
            location?: never;
            credentials?: never;
          };
      verbose?: boolean;
      createIndex?: boolean;
      stemmer?:
        | "arabic"
        | "basque"
        | "catalan"
        | "danish"
        | "dutch"
        | "english"
        | "finnish"
        | "french"
        | "german"
        | "greek"
        | "hindi"
        | "hungarian"
        | "indonesian"
        | "irish"
        | "italian"
        | "lithuanian"
        | "nepali"
        | "norwegian"
        | "porter"
        | "portuguese"
        | "romanian"
        | "russian"
        | "serbian"
        | "spanish"
        | "swedish"
        | "tamil"
        | "turkish"
        | "none";
      stopwords?: string;
      ignore?: string;
      stripAccents?: boolean;
      lower?: boolean;
      k?: number;
      b?: number;
      conjunctive?: boolean;
      bm25?: boolean;
      bm25MinScore?: number;
      bm25ScoreColumn?: string;
      vectorSearch?: boolean;
      vectorMinSimilarity?: number;
      vectorSimilarityColumn?: string;
      outputTable?: string;
      efConstruction?: number;
      efSearch?: number;
      M?: number;
      times?: {
        start?: number;
        embeddingStart?: number;
        embeddingEnd?: number;
        vectorSearchStart?: number;
        vectorSearchEnd?: number;
        bm25Start?: number;
        bm25End?: number;
      };
    } & ({ embeddingColumn: string } | { vectorSearch: false }),
  ): this {
    return hybridSearch(this, query, idColumn, textColumn, nbResults, options) as this;
  }

  /**
   * Performs Retrieval-Augmented Generation (RAG) using `hybridSearch` to retrieve relevant rows. By default, retrieval runs semantic vector search and BM25 full-text search in parallel and combines their results using Reciprocal Rank Fusion (RRF). Set `vectorSearch` or `bm25` to `false` to use a single search method. [`journalism-ai`](https://github.com/nshiab/journalism-ai) generates an answer using the retrieved identifiers and text.
   *
   * Vector search embeds only the query. Set `embeddingColumn` to an existing vector column and use the same model that created it.
   * Use {@link SimpleTable.hybridSearch | hybridSearch()} to retrieve the matching rows without generating an answer.
   *
   * Query embeddings are cached in `.journalism-cache` by default. Set `embeddings.cache: false` to disable this cache.
   *
   * **Generation caching**: model calls can be slow and costly, so original responses are cached in `.journalism-cache` by default. `generation.processResponse` reruns on every call, including cache hits, and its output is never cached. Keep it lightweight and optimize heavier processing, especially for large workloads. Set `generation.cache: false` to disable generation caching.
   *
   * Remove `.journalism-cache` to clear cached requests. Remember to add it to your `.gitignore`.
   *
   * Generation and embeddings are independently configurable.
   *
   * Environment variables are named configuration values supplied to the running process. By default, generation reads `AI_PROVIDER` (`"gemini"` or `"ollama"`; defaults to `"gemini"`) and `AI_MODEL` (for example, `"gemini-3-flash-preview"` or `"gemma3:4b"`), while embeddings read `AI_EMBEDDINGS_PROVIDER` (`"gemini"` or `"ollama"`) and `AI_EMBEDDINGS_MODEL` (for example, `"gemini-embedding-2"` or `"nomic-embed-text"`). Gemini generation and embeddings also read either `AI_KEY` (for example, `"your-gemini-api-key"`) or both `AI_PROJECT` (for example, `"my-google-cloud-project"`) and `AI_LOCATION` (for example, `"global"`). When `AI_EMBEDDINGS_PROVIDER` is unset or empty, embeddings use Ollama if `OLLAMA` is nonempty and Gemini otherwise. Values passed through either option override its environment defaults.
   *
   * For example, `generation.provider` can be `"gemini"` while `embeddings.provider` is `"ollama"`; the same mix can be selected through `AI_PROVIDER=gemini` and `AI_EMBEDDINGS_PROVIDER=ollama`.
   *
   * The sampling temperature defaults to 0 for Gemini and Ollama. Gemini requests default to `"low"` thinking when both `generation.thinkingLevel` and `generation.thinkingBudget` are omitted. To override the thinking default, set either option to a value your model supports.
   *
   * When BM25 search is enabled, its required full-text search index is created or reused automatically. Set `createIndex` to `true` to build an HNSW index for vector search using [duckdb-vss](https://github.com/duckdb/duckdb-vss). DuckDB can reuse an existing HNSW index even when returning vector scores. HNSW searches are approximate and can miss some of the closest matches.
   *
   * @example
   * ```ts
   * // Set these environment variables before running:
   * // AI_PROVIDER=gemini
   * // AI_MODEL=gemini-3-flash-preview
   * // AI_KEY=your-gemini-api-key
   * // AI_EMBEDDINGS_PROVIDER=ollama
   * // AI_EMBEDDINGS_MODEL=nomic-embed-text
   * // Load a dataset of recipes
   * const sdb = new SimpleDB();
   * const answer = await sdb
   *   .newTable("recipes")
   *   .loadData("recipes.parquet")
   *   .aiEmbeddings("Recipe", "vector", { concurrency: 5, logProgress: true })
   *   .aiRAG(
   *     "I want a buttery pastry for breakfast.",
   *     "Dish", // Column with unique IDs
   *     "Recipe", // Column with text to search
   *     10, // The 10 most relevant recipes passed to the LLM
   *     { embeddingColumn: "vector", verbose: true },
   *   );
   *
   * console.log(answer);
   * // Example output: "I recommend croissants.
   * // They are a classic buttery pastry perfect for breakfast..."
   * ```
   *
   * @example
   * ```ts
   * // Search recipe vectors already created with nomic-embed-text.
   * const answer = await table.aiRAG(
   *   "I want a buttery pastry for breakfast.",
   *   "Dish",
   *   "Recipe",
   *   10,
   *   {
   *     embeddingColumn: "vector",
   *     generation: { provider: "ollama", model: "gemma3:4b" },
   *     embeddings: { provider: "ollama", model: "nomic-embed-text" },
   *   },
   * );
   * ```
   *
   * @example
   * ```ts
   * const answer = await table.aiRAG("What can I bake for breakfast?", "Dish", "Recipe", 5, {
   *   embeddingColumn: "vector",
   *   embeddings: { provider: "gemini", vertex: true, credentials: "./embedding-service-account.json" },
   *   generation: { credentials: "./generation-service-account.json" },
   * });
   * console.log(answer);
   * ```
   *
   * @example
   * ```ts
   * // Share usage totals across document embeddings, retrieval and the answer.
   * const metrics = {};
   * const answer = await documents
   *   .aiEmbeddings("text", "vector", { metrics })
   *   .aiRAG("Who approved the project?", "id", "text", 5, {
   *     embeddingColumn: "vector",
   *     metrics,
   *   });
   * console.log(answer);
   * console.table(metrics);
   * ```
   *
   * @param query - The question or query to answer using the retrieved context.
   * @param idColumn - The name of the column containing unique identifiers for each row.
   * @param textColumn - The name of the column containing the text content to search through and use as context.
   * @param nbResults - The maximum number of retrieved rows to use as context for the AI.
   * @param options - Configuration options for the RAG process.
   * @param options.generation - Optional Gemini or Ollama generation configuration. Use `generation.files` to attach files to the final answer request. Set `generation.credentials` to a Vertex AI service-account JSON file path or an object with its `email` and `privateKey`. This selects Vertex AI and uses `generation.project` and `generation.location` or `AI_PROJECT` and `AI_LOCATION`. The option requires omitting `generation.apiKey` and leaving `generation.vertex` enabled or unspecified.
   * @param options.embeddingColumn - Existing vector column. Required unless `vectorSearch` is `false`.
   * @param options.embeddings - Gemini or Ollama configuration for the query. Set `embeddings.credentials` to a Vertex AI service-account JSON file path or an object with its `email` and `privateKey`. This requires `provider: "gemini"` and `vertex: true`, plus a project and location from the options or environment. Omit `embeddings.apiKey` when using service-account credentials.
   * @param options.verbose - Log embedding dimensions, usage, search timings and the generation result, including any thought summaries returned by the model. Defaults to `false`.
   * @param options.createIndex - If `true`, creates or reuses an HNSW index on the selected embedding column, which must be a fixed-size `FLOAT` array. Defaults to `false`.
   * @param options.efConstruction - The number of candidate vertices to consider during index construction. Higher values result in more accurate indexes but increase build time. Defaults to 128.
   * @param options.efSearch - The number of candidates considered during HNSW search. Higher values can improve recall but increase search time. Defaults to 512 when building a new index. Reusing an index preserves its setting.
   * @param options.M - The maximum number of neighbors to keep for each vertex in the graph. Higher values result in more accurate indexes but increase build time and memory usage. Defaults to 16.
   * @param options.stemmer - The language stemmer to apply for BM25 word normalization. Supports multiple languages or "none" to disable stemming. Defaults to `'porter'`.
   * @param options.stopwords - The stopword list for the BM25 full-text index. Use `"english"` (the default), `"none"`, or the name of a custom stopwords table.
   * @param options.ignore - The regular expression of patterns to be ignored for the BM25 FTS index. Defaults to "(\\.|[^a-z])+".
   * @param options.stripAccents - A boolean indicating whether to remove accents for the BM25 FTS index. Defaults to true.
   * @param options.lower - A boolean indicating whether to convert all text to lowercase for the BM25 FTS index. Defaults to true.
   * @param options.k - The BM25 k parameter controlling term frequency saturation. Defaults to `1.2`.
   * @param options.b - The BM25 b parameter controlling document length normalization (0-1 range). Defaults to `0.75`.
   * @param options.conjunctive - If `true`, all terms in the query string must be present in order for a document to be retrieved during the BM25 search. Defaults to `false`.
   * @param options.bm25 - If `true`, includes BM25 text search in the hybrid search. Defaults to `true`.
   * @param options.bm25MinScore - A threshold to filter BM25 results. Only rows with a BM25 score above this value will be included in the final results. Defaults to `undefined` (no threshold).
   * @param options.bm25ScoreColumn - The name of an optional BM25 score column in the intermediate search results.
   * @param options.vectorSearch - If `true`, includes vector similarity search in the hybrid search. Defaults to `true`.
   * @param options.vectorMinSimilarity - A threshold between 0.0 and 1.0 to filter out vector search results that are not similar enough. For example, 0.7 ensures only results with a 70% similarity or higher are included in the final results. Defaults to `undefined` (no threshold).
   * @param options.vectorSimilarityColumn - The name of an optional vector similarity score column in the intermediate search results.
   * @returns A promise that resolves to the AI's answer to the query based on the retrieved context.
   * @category AI
   */
  async aiRAG(
    query: string,
    idColumn: string,
    textColumn: string,
    nbResults: number,
    options: {
      /**
       * Accumulate usage for the query embedding and the answer. With `vectorSearch: false`, only the answer contributes.
       * Reuse this object across AI methods. Omitted counters start at zero.
       * Tokens, cost and duration include cached results. Only fresh results add to
       * `totalUncachedCost`. Ollama adds no API cost. Estimates can miss billable
       * attempts when the provider omits usage data or response processing fails.
       * @example
       * ```ts
       * const metrics = {};
       * const answer = await table.aiRAG("Who approved it?", "id", "text", 5, { embeddingColumn: "vector", metrics });
       * console.log(metrics);
       * ```
       */
      metrics?: {
        /** Uncached provider calls, including SDA retries. @example 92 */
        totalRequests?: number;
        /** Successfully reused responses. @example 10 */
        totalCacheHits?: number;
        /** SDA retries that started a provider call, included in `totalRequests`. SDK retries stay within the original call. @example 3 */
        totalRetries?: number;
        /** Failed attempts, including those followed by a successful retry. @example 4 */
        totalErrors?: number;
        /** AI requests that ultimately failed. @example 1 */
        totalFailures?: number;
        /** Reported input tokens, including cached results. @example 3500 */
        totalInputTokens?: number;
        /** Reported output tokens, including cached results. @example 750 */
        totalOutputTokens?: number;
        /** Estimated Gemini cost in USD, including cached results. @example 0.02 */
        totalCost?: number;
        /** Estimated Gemini cost in USD for successful fresh results. @example 0.01 */
        totalUncachedCost?: number;
        /** Sum of original durations in milliseconds, including cached results. Concurrent requests can overlap. @example 1500 */
        totalDurationMs?: number;
      };
      embeddingColumn?: string;
      embeddings?:
        | {
            provider?: never;
            model?: string;
            cache?: boolean;
            apiKey?: never;
            vertex?: never;
            project?: never;
            location?: never;
            credentials?: never;
            ollama?: never;
            contextWindow?: never;
          }
        | {
            provider: "gemini";
            model?: string;
            cache?: boolean;
            vertex?: false;
            apiKey?: string;
            project?: never;
            location?: never;
            credentials?: never;
            ollama?: never;
            contextWindow?: never;
          }
        | {
            provider: "gemini";
            model?: string;
            cache?: boolean;
            vertex: true;
            apiKey?: string;
            project?: string;
            location?: string;
            credentials?: { email: string; privateKey: string } | string;
            ollama?: never;
            contextWindow?: never;
          }
        | {
            provider: "ollama";
            model?: string;
            cache?: boolean;
            ollama?: {
              embeddingEndpoint?: string;
              embed(request: {
                model: string;
                input: string;
                options?: { num_ctx?: number };
              }): Promise<{ embeddings: number[][] }>;
            };
            contextWindow?: number;
            apiKey?: never;
            vertex?: never;
            project?: never;
            location?: never;
            credentials?: never;
          };
      verbose?: boolean;
      createIndex?: boolean;
      stemmer?:
        | "arabic"
        | "basque"
        | "catalan"
        | "danish"
        | "dutch"
        | "english"
        | "finnish"
        | "french"
        | "german"
        | "greek"
        | "hindi"
        | "hungarian"
        | "indonesian"
        | "irish"
        | "italian"
        | "lithuanian"
        | "nepali"
        | "norwegian"
        | "porter"
        | "portuguese"
        | "romanian"
        | "russian"
        | "serbian"
        | "spanish"
        | "swedish"
        | "tamil"
        | "turkish"
        | "none";
      stopwords?: string;
      ignore?: string;
      stripAccents?: boolean;
      lower?: boolean;
      k?: number;
      b?: number;
      conjunctive?: boolean;
      bm25?: boolean;
      bm25MinScore?: number;
      bm25ScoreColumn?: string;
      vectorSearch?: boolean;
      vectorMinSimilarity?: number;
      vectorSimilarityColumn?: string;
      efConstruction?: number;
      efSearch?: number;
      M?: number;
      generation?: {
        systemPrompt?: string;
        model?: string;
        /** Cache the original model response after successful processing. Defaults to true. */
        cache?: boolean;
        /** Runs on fresh and cached model responses; its output is never cached. Changing it reuses the model response. */
        processResponse?: (response: unknown) => unknown;
        temperature?: number;
      } & (
        | {
            provider: "gemini";
            apiKey?: string;
            vertex?: boolean;
            project?: string;
            location?: string;
            credentials?: { email: string; privateKey: string } | string;
            webSearch?: boolean;
            files?: {
              path: string;
              type: "image" | "video" | "audio" | "pdf" | "text";
            }[];
            thinkingBudget?: number;
            thinkingLevel?: "minimal" | "low" | "medium" | "high";
            safetyEnabled?: boolean;
            geminiParameters?: unknown;
            ollama?: never;
            contextWindow?: never;
            ollamaParameters?: never;
          }
        | {
            provider: "ollama";
            ollama?: unknown;
            files?: { path: string; type: "image" | "video" | "audio" | "pdf" | "text" }[];
            contextWindow?: number;
            thinkingLevel?: boolean | "low" | "medium" | "high";
            ollamaParameters?: unknown;
            apiKey?: never;
            vertex?: never;
            project?: never;
            location?: never;
            credentials?: never;
            webSearch?: never;
            thinkingBudget?: never;
            safetyEnabled?: never;
            geminiParameters?: never;
          }
        | {
            provider?: undefined;
            apiKey?: string;
            vertex?: boolean;
            project?: string;
            location?: string;
            credentials?: { email: string; privateKey: string } | string;
            webSearch?: boolean;
            files?: {
              path: string;
              type: "image" | "video" | "audio" | "pdf" | "text";
            }[];
            thinkingBudget?: number;
            thinkingLevel?: "minimal" | "low" | "medium" | "high";
            safetyEnabled?: boolean;
            geminiParameters?: unknown;
            ollama?: never;
            contextWindow?: never;
            ollamaParameters?: never;
          }
        | {
            provider?: undefined;
            ollama?: unknown;
            files?: { path: string; type: "image" | "video" | "audio" | "pdf" | "text" }[];
            contextWindow?: number;
            thinkingLevel?: boolean | "low" | "medium" | "high";
            ollamaParameters?: unknown;
            apiKey?: never;
            vertex?: never;
            project?: never;
            location?: never;
            credentials?: never;
            webSearch?: never;
            thinkingBudget?: never;
            safetyEnabled?: never;
            geminiParameters?: never;
          }
      );
    } & ({ embeddingColumn: string } | { vectorSearch: false }),
  ): Promise<string> {
    return await aiRAG(this, query, idColumn, textColumn, nbResults, options);
  }

  /**
   * Generates and executes a SQL query based on a prompt.
   * Additional instructions, such as column types, are automatically added to your prompt. Set `verbose` to `true` to see the full prompt.
   *
   * This method uses [`journalism-ai`](https://github.com/nshiab/journalism-ai) to call Gemini, Vertex AI, or Ollama.
   *
   * Environment variables are named configuration values supplied to the running process. By default, this method reads `AI_PROVIDER` (`"gemini"` or `"ollama"`; defaults to `"gemini"`), `AI_MODEL` (for example, `"gemini-3-flash-preview"` or `"gemma3:4b"`), and, for Gemini, either `AI_KEY` (for example, `"your-gemini-api-key"`) or both `AI_PROJECT` (for example, `"my-google-cloud-project"`) and `AI_LOCATION` (for example, `"global"`). Values passed through `generation` override the corresponding environment values. When using Ollama, ensure it is running.
   *
   * The sampling temperature defaults to 0 for Gemini and Ollama. Gemini requests default to `"low"` thinking when both `generation.thinkingLevel` and `generation.thinkingBudget` are omitted. To override the thinking default, set either option to a value your model supports.
   *
   * **Caching**: model calls can be slow and costly, so `journalism-ai` caches generated SQL responses in `.journalism-cache` by default. The SQL query still executes against the current table on every call; query results are not cached. Set `generation.cache: false` to disable caching.
   * To cache the resulting table and skip the entire operation, including processing, wrap it in {@link SimpleTable.cache | cache()}. This stores the table in `.sda-cache`.
   * The work is queued and runs in chain order at the next awaited observer or `run()` call.
   *
   * @example
   * ```ts
   * // Set these environment variables before running:
   * // AI_PROVIDER=gemini
   * // AI_MODEL=gemini-3-flash-preview
   * // AI_KEY=your-gemini-api-key
   * // The AI will generate a query that will be executed, and
   * // the result will replace the existing table.
   * // Rerunning with the same prompt, table name, column types, and settings can reuse the cached query.
   * // Don't forget to add .journalism-cache to your .gitignore file!
   * const averageSalaryByDepartment = await table
   *   .aiQuery("Give me the average salary by department", {
   *     verbose: true,
   *   })
   *   .log();
   * ```
   *
   * @example
   * ```ts
   * // Save results to a new table without modifying the original
   * // Original table remains unchanged
   * const allEmployees = await table.getRowCount();
   * console.log(allEmployees); // All employees
   *
   * // Generate the query in chain order and observe the new table.
   * const topEmployees = await table
   *   .aiQuery("Give me the top 10 employees by salary", {
   *     outputTable: "top_employees",
   *   })
   *   .log();
   * console.log(await topEmployees.getRowCount()); // Up to 10
   * ```
   *
   * @example
   * ```ts
   * // Generate and execute the query with a local Ollama model.
   * const averageSalaryByDepartment = await table
   *   .aiQuery("Give me the average salary by department", {
   *     generation: { provider: "ollama", model: "gemma3:4b" },
   *   })
   *   .log();
   * ```
   *
   * @example
   * ```ts
   * await table.aiQuery("Give me the top 10 employees by salary", {
   *   generation: { credentials: "./generation-service-account.json" },
   * }).log();
   * ```
   *
   * @param prompt - The input string to guide the AI in generating the SQL query.
   * @param options - Configuration options for the AI request.
   * @param options.extraInstructions - Additional instructions to append to the prompt, providing more context or guidance for the AI.
   * @param options.generation - Optional Gemini or Ollama generation configuration. Use `generation.files` to attach files to the request that generates the SQL query. Set `generation.credentials` to a Vertex AI service-account JSON file path or an object with its `email` and `privateKey`. This selects Vertex AI and uses `generation.project` and `generation.location` or `AI_PROJECT` and `AI_LOCATION`. The option requires omitting `generation.apiKey` and leaving `generation.vertex` enabled or unspecified.
   * @param options.outputTable - The name of a new table where the results will be stored. If not provided, the current table will be replaced with the query results.
   * @param options.verbose - Log each result, including the prompts, response and any thought summaries returned by the model. Defaults to `false`.
   * @returns The table that will contain the query results, so methods can be chained.
   * @category AI
   */
  aiQuery(
    prompt: string,
    options: {
      /**
       * Accumulate usage for generating the SQL query.
       * Reuse this object across AI methods. Omitted counters start at zero.
       * Tokens, cost and duration include cached results. Only fresh results add to
       * `totalUncachedCost`. Ollama adds no API cost. Estimates can miss billable
       * attempts when the provider omits usage data or response processing fails.
       * @example
       * ```ts
       * const metrics = {};
       * await table.aiQuery("Count the rows", { metrics }).log();
       * console.log(metrics);
       * ```
       */
      metrics?: {
        /** Uncached provider calls, including SDA retries. @example 92 */
        totalRequests?: number;
        /** Successfully reused responses. @example 10 */
        totalCacheHits?: number;
        /** SDA retries that started a provider call, included in `totalRequests`. SDK retries stay within the original call. @example 3 */
        totalRetries?: number;
        /** Failed attempts, including those followed by a successful retry. @example 4 */
        totalErrors?: number;
        /** AI requests that ultimately failed. @example 1 */
        totalFailures?: number;
        /** Reported input tokens, including cached results. @example 3500 */
        totalInputTokens?: number;
        /** Reported output tokens, including cached results. @example 750 */
        totalOutputTokens?: number;
        /** Estimated Gemini cost in USD, including cached results. @example 0.02 */
        totalCost?: number;
        /** Estimated Gemini cost in USD for successful fresh results. @example 0.01 */
        totalUncachedCost?: number;
        /** Sum of original durations in milliseconds, including cached results. Concurrent requests can overlap. @example 1500 */
        totalDurationMs?: number;
      };
      extraInstructions?: string;
      generation?: {
        systemPrompt?: string;
        model?: string;
        /** Cache the generated SQL response. Defaults to true. */
        cache?: boolean;
        temperature?: number;
      } & (
        | {
            provider: "gemini";
            apiKey?: string;
            vertex?: boolean;
            project?: string;
            location?: string;
            credentials?: { email: string; privateKey: string } | string;
            webSearch?: boolean;
            files?: {
              path: string;
              type: "image" | "video" | "audio" | "pdf" | "text";
            }[];
            thinkingBudget?: number;
            thinkingLevel?: "minimal" | "low" | "medium" | "high";
            safetyEnabled?: boolean;
            geminiParameters?: unknown;
            ollama?: never;
            contextWindow?: never;
            ollamaParameters?: never;
          }
        | {
            provider: "ollama";
            ollama?: unknown;
            files?: { path: string; type: "image" | "video" | "audio" | "pdf" | "text" }[];
            contextWindow?: number;
            thinkingLevel?: boolean | "low" | "medium" | "high";
            ollamaParameters?: unknown;
            apiKey?: never;
            vertex?: never;
            project?: never;
            location?: never;
            credentials?: never;
            webSearch?: never;
            thinkingBudget?: never;
            safetyEnabled?: never;
            geminiParameters?: never;
          }
        | {
            provider?: undefined;
            apiKey?: string;
            vertex?: boolean;
            project?: string;
            location?: string;
            credentials?: { email: string; privateKey: string } | string;
            webSearch?: boolean;
            files?: {
              path: string;
              type: "image" | "video" | "audio" | "pdf" | "text";
            }[];
            thinkingBudget?: number;
            thinkingLevel?: "minimal" | "low" | "medium" | "high";
            safetyEnabled?: boolean;
            geminiParameters?: unknown;
            ollama?: never;
            contextWindow?: never;
            ollamaParameters?: never;
          }
        | {
            provider?: undefined;
            ollama?: unknown;
            files?: { path: string; type: "image" | "video" | "audio" | "pdf" | "text" }[];
            contextWindow?: number;
            thinkingLevel?: boolean | "low" | "medium" | "high";
            ollamaParameters?: unknown;
            apiKey?: never;
            vertex?: never;
            project?: never;
            location?: never;
            credentials?: never;
            webSearch?: never;
            thinkingBudget?: never;
            safetyEnabled?: never;
            geminiParameters?: never;
          }
      );
      outputTable?: string;
      verbose?: boolean;
    } = {},
  ): this {
    return aiQuery(this, prompt, options) as this;
  }

  // ===================== GOOGLE CLOUD STORAGE METHODS =====================

  /**
   * Writes the table to a file and uploads it to a Google Cloud Storage bucket.
   * Supported destinations are `.csv`, `.csv.gz`, `.json`, `.json.gz`,
   * `.parquet`, `.geojson`, `.geoparquet`, and `.shp.zip`.
   *
   * This method uses the `toBucket` function from the
   * [journalism-google library](https://github.com/nshiab/journalism-google/tree/v2.0.4/docs).
   * Set the `BUCKET_PROJECT` and `BUCKET_NAME` environment variables, or pass
   * `project` and `bucket`.
   * Pass `options.credentials` to select a service account for this call.
   * When omitted, authentication uses Google Application Default Credentials,
   * including a file configured through `GOOGLE_APPLICATION_CREDENTIALS`.
   *
   * @example
   * ```ts
   * // Set BUCKET_PROJECT and BUCKET_NAME and configure Google Application Default Credentials.
   * const uri = await sdb
   *   .newTable("results")
   *   .loadData("results.csv")
   *   .selectColumns(["name", "value"])
   *   .toBucket("exports/results.parquet", { overwrite: true });
   * console.log(uri); // gs://my-bucket/exports/results.parquet
   * ```
   *
   * @example
   * ```ts
   * // Export a geometry table as one zipped Shapefile object.
   * await sdb
   *   .newTable("districts")
   *   .loadGeoData("districts.geojson")
   *   .toBucket("maps/districts.shp.zip", {
   *     project: "my-project",
   *     bucket: "my-bucket",
   *     credentials: "./bucket-service-account.json",
   *   });
   * ```
   *
   * @param destination - The path and filename for the object within the bucket.
   * @param options - Upload options.
   * @param options.project - The Google Cloud project ID. Defaults to `BUCKET_PROJECT`.
   * @param options.bucket - The Google Cloud Storage bucket name. Defaults to `BUCKET_NAME`.
   * @param options.credentials - A service-account JSON file path or an object with the service account’s `email` and `privateKey`.
   * @param options.overwrite - If `true`, replaces an existing object. Cannot be combined with `skip`. Defaults to `false`.
   * @param options.skip - If `true`, skips the upload when the object already exists. Cannot be combined with `overwrite`. Defaults to `false`.
   * @param options.metadata - Metadata object passed to `journalism-google` for the uploaded object.
   * @returns The `gs://` URI of the uploaded object.
   * @category Exporting Data
   */
  async toBucket(
    destination: string,
    options: {
      project?: string;
      bucket?: string;
      credentials?: { email: string; privateKey: string } | string;
      overwrite?: boolean;
      skip?: boolean;
      metadata?: unknown;
    } = {},
  ): Promise<string> {
    return await toBucket(this, destination, options);
  }

  /**
   * Loads a file from Google Cloud Storage into the table.
   * Supported sources are `.csv`, `.csv.gz`, `.json`, `.json.gz`, `.parquet`,
   * `.geojson`, `.geoparquet`, and `.shp.zip`.
   *
   * For Parquet, passing `columns` or `conditions` lets DuckDB read the parts
   * needed for the query directly from the bucket when possible. For CSV and
   * JSON, the file is downloaded before applying those options.
   * Set the `BUCKET_PROJECT` and `BUCKET_NAME` environment variables, or pass
   * `project` and `bucket`.
   * Pass `options.credentials` to select a service account for this call.
   * When omitted, authentication uses Google Application Default Credentials,
   * including a file configured through `GOOGLE_APPLICATION_CREDENTIALS`.
   *
   * The load is queued and runs in chain order at the next awaited
   * observer or `run()` call.
   *
   * @example
   * ```ts
   * // Set BUCKET_PROJECT and BUCKET_NAME and configure Google Application Default Credentials.
   * // DuckDB can fetch less data by skipping unused columns and row groups that cannot match.
   * await sdb
   *   .newTable("results")
   *   .loadBucket("exports/results.parquet", {
   *     columns: ["name", "value"],
   *     conditions: "value > 0",
   *   })
   *   .log();
   * ```
   *
   * @example
   * ```ts
   * await sdb
   *   .newTable("districts")
   *   .loadBucket("maps/districts.shp.zip", {
   *     project: "my-project",
   *     bucket: "my-bucket",
   *     credentials: "./bucket-service-account.json",
   *   })
   *   .log();
   * ```
   *
   * @param source - The path and filename of the object within the bucket.
   * @param options - Bucket and load options.
   * @param options.project - The Google Cloud project ID. Defaults to `BUCKET_PROJECT`.
   * @param options.bucket - The Google Cloud Storage bucket name. Defaults to `BUCKET_NAME`.
   * @param options.credentials - A service-account JSON file path or an object with the service account’s `email` and `privateKey`.
   * @param options.columns - Columns to keep from a CSV, JSON, or Parquet file. Omit the option or pass an empty array to keep all columns.
   * @param options.conditions - A SQL expression to filter rows from a CSV, JSON, or Parquet file. It can reference columns excluded from `columns`.
   * @returns The table, so methods can be chained.
   * @category Loading Data
   */
  loadBucket(
    source: string,
    options: {
      project?: string;
      bucket?: string;
      credentials?: { email: string; privateKey: string } | string;
      columns?: string[];
      conditions?: string;
    } = {},
  ): this {
    loadBucket(this, source, options);
    return this;
  }

  // ===================== GOOGLE SHEETS METHODS =====================

  /**
   * Writes the table data to a Google Sheet.
   * This method uses the `pushToSheet` function from the [journalism-google library](https://github.com/nshiab/journalism-google/tree/v2.0.4/docs). Refer to its documentation for more details.
   *
   * By default, the selected tab is overwritten and values are written without Google Sheets interpretation.
   *
   * Environment variables are named configuration values supplied to the running process. For authentication, this method reads `GOOGLE_SERVICE_ACCOUNT_EMAIL` (for example, `"service-account@example.iam.gserviceaccount.com"`) with `GOOGLE_PRIVATE_KEY` (for example, `"-----BEGIN PRIVATE KEY-----\n..."`). Alternatively, set `GOOGLE_APPLICATION_CREDENTIALS` to a service-account JSON path (for example, `"./service-account.json"`). Values passed through `options.credentials` override these environment values. For detailed setup instructions, refer to the node-google-spreadsheet authentication guide: https://theoephraim.github.io/node-google-spreadsheet/#/guides/authentication.
   *
   * @example
   * ```ts
   * // Set these environment variables before running:
   * // GOOGLE_SERVICE_ACCOUNT_EMAIL=service-account@example.iam.gserviceaccount.com
   * // GOOGLE_PRIVATE_KEY=-----BEGIN PRIVATE KEY-----\n...
   * // Load, transform, and write data to a Google Sheet
   * const table = await sdb
   *   .newTable()
   *   .loadData("sales.csv")
   *   .selectColumns(["date", "revenue"])
   *   .toSheet("https://docs.google.com/spreadsheets/d/.../edit#gid=0");
   *
   * await table.log();
   * ```
   *
   * @example
   * ```ts
   * // Append rows to a tab selected by title
   * await table.toSheet("https://docs.google.com/spreadsheets/d/.../edit", {
   *   mode: "append",
   *   tabTitle: "Election results",
   * });
   *
   * await table.log();
   * ```
   *
   * @example
   * ```ts
   * // Create a missing tab and add context above the data
   * await table.toSheet("https://docs.google.com/spreadsheets/d/.../edit", {
   *   tabTitle: "Election results",
   *   create: true,
   *   prepend: "Preliminary results",
   *   lastUpdate: "Canada/Eastern",
   * });
   *
   * await table.log();
   * ```
   *
   * @example
   * ```ts
   * // Let Google Sheets interpret values, such as formulas and dates
   * await table.toSheet(
   *   "https://docs.google.com/spreadsheets/d/.../edit#gid=0",
   *   { raw: false },
   * );
   *
   * await table.log();
   * ```
   *
   * @example
   * ```ts
   * // Pass service-account credentials explicitly
   * await table.toSheet(
   *   "https://docs.google.com/spreadsheets/d/.../edit#gid=0",
   *   {
   *     credentials: {
   *       email: "service-account@example.iam.gserviceaccount.com",
   *       privateKey: "-----BEGIN PRIVATE KEY-----\\n...",
   *     },
   *   },
   * );
   *
   * await table.log();
   * ```
   *
   * @param sheetUrl - A Google Sheets URL. Include the tab's `gid` unless you pass `tabTitle`.
   * @param options - An optional object with configuration options:
   * @param options.mode - Whether to overwrite the tab or append rows. Defaults to `"overwrite"`.
   * @param options.tabTitle - Selects a tab by title instead of using the URL's `gid`.
   * @param options.create - If `true`, creates a missing tab selected by `tabTitle`. Defaults to `false`.
   * @param options.prepend - Text to add above the header row in overwrite mode.
   * @param options.lastUpdate - If `true`, adds a UTC timestamp. Pass a Canadian time zone to use it for the timestamp. Available only in overwrite mode.
   * @param options.raw - If `true`, writes values without Google Sheets interpretation. Defaults to `true`.
   * @param options.credentials - A service-account JSON file path or an object with the service account’s `email` and `privateKey`.
   * @returns A promise that resolves to this table after the data has been written to the sheet.
   * @category Exporting Data
   */
  async toSheet(
    sheetUrl: string,
    options: {
      mode?: "overwrite" | "append";
      tabTitle?: string;
      create?: boolean;
      prepend?: string;
      lastUpdate?:
        | boolean
        | "Canada/Atlantic"
        | "Canada/Central"
        | "Canada/Eastern"
        | "Canada/Mountain"
        | "Canada/Newfoundland"
        | "Canada/Pacific"
        | "Canada/Saskatchewan"
        | "Canada/Yukon";
      raw?: boolean;
      credentials?: { email: string; privateKey: string } | string;
    } = {},
  ): Promise<this> {
    await toSheet(this, sheetUrl, options);
    return this;
  }

  /**
   * Loads data from a Google Sheet into the table.
   * This method uses the `getSheetData` function from the [journalism-google library](https://github.com/nshiab/journalism-google/blob/v2.0.4/docs/functions/getSheetData.md). Refer to its documentation for more details.
   *
   * Environment variables are named configuration values supplied to the running process. By default, this method reads `GOOGLE_SERVICE_ACCOUNT_EMAIL` (for example, `"service-account@example.iam.gserviceaccount.com"`) with `GOOGLE_PRIVATE_KEY` (for example, `"-----BEGIN PRIVATE KEY-----\n..."`). Alternatively, set `GOOGLE_APPLICATION_CREDENTIALS` to a service-account JSON path (for example, `"./service-account.json"`).
   * Pass `options.credentials` to select a service account for this call.
   * The download is queued and runs in chain order at the next awaited observer or `run()` call.
   *
   * @example
   * ```ts
   * // Set these environment variables before running:
   * // GOOGLE_SERVICE_ACCOUNT_EMAIL=service-account@example.iam.gserviceaccount.com
   * // GOOGLE_PRIVATE_KEY=-----BEGIN PRIVATE KEY-----\n...
   * // Load data from a Google Sheet
   * const sheetData = await sdb
   *   .newTable("sheetData")
   *   .loadSheet("https://docs.google.com/spreadsheets/d/.../edit#gid=0")
   *   .log();
   * ```
   *
   * @example
   * ```ts
   * // Load data from a Google Sheet, skipping the first 2 rows (e.g., to skip a prepended message and timestamp)
   * const sheetData = await table
   *   .loadSheet("https://docs.google.com/spreadsheets/d/.../edit#gid=0", {
   *     skip: 2,
   *   })
   *   .log();
   * ```
   *
   * @example
   * ```ts
   * await table.loadSheet("https://docs.google.com/spreadsheets/d/.../edit#gid=0", {
   *   credentials: "./sheets-service-account.json",
   * }).log();
   * ```
   *
   * @param sheetUrl - A Google Sheets URL containing the tab's `gid`, such as `"https://docs.google.com/spreadsheets/d/.../edit#gid=0"`.
   * @param options - An optional object with configuration options:
   * @param options.skip - The number of rows to skip from the top of the sheet before reading data. Useful when the sheet contains metadata or headers that should not be included in the data.
   * @param options.apiEmailEnvVar - A custom environment-variable name from which to read the Google service-account email. Defaults to `"GOOGLE_SERVICE_ACCOUNT_EMAIL"`.
   * @param options.apiKeyEnvVar - A custom environment-variable name from which to read the Google service-account private key. Defaults to `"GOOGLE_PRIVATE_KEY"`.
   * @param options.credentials - A service-account JSON file path or an object with the service account’s `email` and `privateKey`.
   * @returns The table, so methods can be chained.
   * @category Loading Data
   */
  loadSheet(
    sheetUrl: string,
    options: {
      skip?: number;
      apiEmailEnvVar?: string;
      apiKeyEnvVar?: string;
      credentials?: { email: string; privateKey: string } | string;
    } = {},
  ): this {
    loadSheet(this, sheetUrl, options);
    return this;
  }

  // ===================== DATAWRAPPER METHODS =====================

  /**
   * Writes the table data as CSV to a Datawrapper chart or table.
   *
   * Environment variables are named configuration values supplied to the running process. By default, this method reads the API key from `DATAWRAPPER_KEY` (for example, `"your-datawrapper-api-key"`).
   *
   * @example
   * ```ts
   * // Set DATAWRAPPER_KEY=your-datawrapper-api-key before running.
   * // Load, transform, and send data to a Datawrapper chart
   * const table = await sdb
   *   .newTable()
   *   .loadData("sales.csv")
   *   .selectColumns(["date", "revenue"])
   *   .toDatawrapper("myChartId");
   *
   * await table.log();
   * ```
   *
   * @example
   * ```ts
   * // Update data, title, description, and notes, then republish
   * await table.toDatawrapper("myChartId", {
   *   title: "Monthly sales",
   *   description: "Revenue since January 2025.",
   *   note: `Last updated: ${new Date().toLocaleString()}`,
   *   republish: true,
   * });
   *
   * await table.log();
   * ```
   *
   * @param chartId - The unique ID of the Datawrapper chart or table to update. This ID can be found in the Datawrapper URL or dashboard.
   * @param options - An optional object with configuration options:
   * @param options.apiKeyEnvVar - A custom environment-variable name from which to read the Datawrapper API key. Defaults to `"DATAWRAPPER_KEY"`.
   * @param options.title - The chart's title. Omit to preserve it, or pass an empty string to clear it.
   * @param options.description - The description below the chart's title. Omit to preserve it, or pass an empty string to clear it.
   * @param options.note - The chart's notes (e.g., a last-updated timestamp). Omit to preserve them, or pass an empty string to clear them.
   * @param options.republish - If `true`, republishes the chart after updating the data and any supplied title, description, or notes. Defaults to `false`.
   * @returns A promise that resolves to this table after the data has been sent to Datawrapper.
   * @category Exporting Data
   */
  async toDatawrapper(
    chartId: string,
    options: {
      apiKeyEnvVar?: string;
      title?: string;
      description?: string;
      note?: string;
      republish?: boolean;
    } = {},
  ): Promise<this> {
    await toDatawrapper(this, chartId, options);
    return this;
  }

  /**
   * Loads data from a Datawrapper chart or table into the table.
   *
   * Environment variables are named configuration values supplied to the running process. By default, this method reads the API key from `DATAWRAPPER_KEY` (for example, `"your-datawrapper-api-key"`).
   * The download is queued and runs in chain order at the next awaited observer or `run()` call.
   *
   * @example
   * ```ts
   * // Set DATAWRAPPER_KEY=your-datawrapper-api-key before running.
   * // Load data from a Datawrapper chart
   * const chartData = await sdb
   *   .newTable("chartData")
   *   .loadDatawrapper("myChartId")
   *   .log();
   * ```
   *
   * @param chartId - The unique ID of the Datawrapper chart or table. This ID can be found in the Datawrapper URL or dashboard.
   * @param options - An optional object with configuration options:
   * @param options.apiKeyEnvVar - A custom environment-variable name from which to read the Datawrapper API key. Defaults to `"DATAWRAPPER_KEY"`.
   * @returns The table, so methods can be chained.
   * @category Loading Data
   */
  loadDatawrapper(
    chartId: string,
    options: {
      apiKeyEnvVar?: string;
    } = {},
  ): this {
    loadDatawrapper(this, chartId, options);
    return this;
  }

  /**
   * Writes the table's geospatial data as GeoJSON to a Datawrapper map.
   *
   * Environment variables are named configuration values supplied to the running process. By default, this method reads the API key from `DATAWRAPPER_KEY` (for example, `"your-datawrapper-api-key"`).
   *
   * @example
   * ```ts
   * // Set DATAWRAPPER_KEY=your-datawrapper-api-key before running.
   * // Load, transform, and send geospatial data to a Datawrapper map
   * const table = await sdb
   *   .newTable()
   *   .loadGeoData("regions.geojson")
   *   .selectColumns(["name", "population", "geometry"])
   *   .toGeoDatawrapper("myMapId");
   *
   * await table.log();
   * ```
   *
   * @example
   * ```ts
   * // Update data, title, description, and notes, then republish
   * await table.toGeoDatawrapper("myMapId", {
   *   title: "Population by region",
   *   description: "Latest population estimates.",
   *   note: `Last updated: ${new Date().toLocaleString()}`,
   *   republish: true,
   * });
   *
   * await table.log();
   * ```
   *
   * @param chartId - The unique ID of the Datawrapper map to update. This ID can be found in the Datawrapper URL or dashboard.
   * @param options - An optional object with configuration options:
   * @param options.apiKeyEnvVar - A custom environment-variable name from which to read the Datawrapper API key. Defaults to `"DATAWRAPPER_KEY"`.
   * @param options.column - The name of the geometry column to use. If omitted, the method will automatically attempt to find a geometry column.
   * @param options.title - The map's title. Omit to preserve it, or pass an empty string to clear it.
   * @param options.description - The description below the map's title. Omit to preserve it, or pass an empty string to clear it.
   * @param options.note - The map's notes (e.g., a last-updated timestamp). Omit to preserve them, or pass an empty string to clear them.
   * @param options.republish - If `true`, republishes the map after updating the data and any supplied title, description, or notes. Defaults to `false`.
   * @returns A promise that resolves to this table after the data has been sent to Datawrapper.
   * @category Exporting Data
   */
  async toGeoDatawrapper(
    chartId: string,
    options: {
      apiKeyEnvVar?: string;
      column?: string;
      title?: string;
      description?: string;
      note?: string;
      republish?: boolean;
    } = {},
  ): Promise<this> {
    await toGeoDatawrapper(this, chartId, options);
    return this;
  }

  /**
   * Loads geospatial data from a Datawrapper map into the table.
   *
   * Environment variables are named configuration values supplied to the running process. By default, this method reads the API key from `DATAWRAPPER_KEY` (for example, `"your-datawrapper-api-key"`).
   *
   * The data is temporarily written to `.sda-cache/tmp/dataviz/<uuid>.geojson` and removed after loading. Remember to add `.sda-cache` to your `.gitignore`.
   * The download is queued and runs in chain order at the next awaited observer or `run()` call.
   *
   * @example
   * ```ts
   * // Set DATAWRAPPER_KEY=your-datawrapper-api-key before running.
   * // Load geo data from a Datawrapper map
   * const mapData = await sdb
   *   .newTable("mapData")
   *   .loadGeoDatawrapper("myMapId")
   *   .log();
   * ```
   *
   * @param chartId - The unique ID of the Datawrapper map. This ID can be found in the Datawrapper URL or dashboard.
   * @param options - An optional object with configuration options:
   * @param options.apiKeyEnvVar - A custom environment-variable name from which to read the Datawrapper API key. Defaults to `"DATAWRAPPER_KEY"`.
   * @returns The table, so methods can be chained.
   * @category Loading Data
   */
  loadGeoDatawrapper(
    chartId: string,
    options: {
      apiKeyEnvVar?: string;
    } = {},
  ): this {
    loadGeoDatawrapper(this, chartId, options);
    return this;
  }

  // ===================== CHARTING METHODS =====================

  /**
   * Creates an [Observable Plot](https://github.com/observablehq/plot) chart as an image file (.png or .svg) from the table data.
   * To create maps, use the `writeMap` method.
   * Install Observable Plot with `npm install @observablehq/plot` to run the example.
   *
   * @example
   * ```ts
   * import { dot, plot } from "@observablehq/plot";
   *
   * const sdb = new SimpleDB();
   * const data = [{ year: 2024, value: 10 }, { year: 2025, value: 15 }];
   *
   * const chartFunction = (plotData: unknown[]) =>
   *   plot({
   *     marks: [
   *       dot(plotData, { x: "year", y: "value" }),
   *     ],
   *   });
   *
   * const outputPath = "output/chart.png";
   *
   * const table = await sdb
   *   .newTable()
   *   .loadArray(data)
   *   .writeChart(chartFunction, outputPath);
   *
   * await table.log();
   * ```
   *
   * @param chart - A function that takes data (as an array of objects) and returns an Observable Plot chart (an `SVGSVGElement` or `HTMLElement`).
   * @param path - The path where the chart will be saved. The file extension must be `.png` or `.svg` (e.g., `"./output/chart.png"`).
   * @param options - Optional object containing additional settings:
   * @param options.style - A CSS string inserted into the generated SVG to customize the chart's appearance. Use this if the Plot `style` option is insufficient.
   * @param options.dark - If `true`, switches the chart to dark mode. Defaults to `false`.
   * @returns A promise that resolves to this table after the chart image has been saved.
   * @category Dataviz
   */
  async writeChart(
    chart: (data: unknown[]) => SVGSVGElement | HTMLElement,
    path: string,
    options: { style?: string; dark?: boolean } = {},
  ): Promise<this> {
    await writeChart(this, chart, path, options);
    return this;
  }

  /**
   * Creates an [Observable Plot](https://github.com/observablehq/plot) map as an image file (.png or .svg) from the table's geospatial data.
   * To create charts from non-geospatial data, use the `writeChart` method.
   * Install Observable Plot with `npm install @observablehq/plot` to run the example.
   *
   * @example
   * ```ts
   * import { geo, plot } from "@observablehq/plot";
   *
   * const sdb = new SimpleDB();
   * const mapFunction = (geoJsonData: { features: unknown[] }) =>
   *   plot({
   *     projection: {
   *       type: "conic-conformal",
   *       rotate: [100, -60],
   *       domain: geoJsonData,
   *     },
   *     marks: [
   *       geo(geoJsonData, { stroke: "black", fill: "lightblue" }),
   *     ],
   *   });
   *
   * const outputPath = "./output/map.png";
   *
   * const table = await sdb
   *   .newTable()
   *   .loadGeoData("./CanadianProvincesAndTerritories.geojson")
   *   .writeMap(mapFunction, outputPath);
   *
   * await table.log();
   * ```
   *
   * @param map - A function that takes geospatial data (in GeoJSON format) and returns an Observable Plot map (an `SVGSVGElement` or `HTMLElement`), or a promise resolving to one.
   * @param path - The path where the map will be saved. The file extension must be `.png` or `.svg` (e.g., `"./output/map.png"`).
   * @param options - An optional object with configuration options:
   * @param options.column - The name of the column storing geometries. If there is only one geometry column, it will be used by default.
   * @param options.rewind - If `true`, rewinds the coordinates of polygons to follow the spherical winding order (important for D3.js). Defaults to `true`.
   * @param options.style - A CSS string inserted into the generated SVG to customize the map's appearance. Use this if the Plot `style` option is insufficient.
   * @param options.dark - If `true`, switches the map to dark mode. Defaults to `false`.
   * @returns A promise that resolves to this table after the map image has been saved.
   * @category Dataviz
   */
  async writeMap(
    map: (geoData: {
      features: {
        properties: { [key: string]: unknown };
      }[];
    }) => SVGSVGElement | HTMLElement | Promise<SVGSVGElement | HTMLElement>,
    path: string,
    options: {
      column?: string;
      rewind?: boolean;
      style?: string;
      dark?: boolean;
    } = {},
  ): Promise<this> {
    await writeMap(this, map, path, options);
    return this;
  }

  /**
   * Generates and logs a line chart to the console. The data should be sorted by the x-axis values for accurate representation.
   *
   * **Data Type Requirements:**
   * - **X-axis values**: Must be `number` or `Date` objects.
   * - **Y-axis values**: Must be `number` values.
   * - All values must be non-null and defined.
   *
   * @example
   * // Basic line chart
   * ```typescript
   * const data = [
   *     { date: new Date("2023-01-01"), value: 10 },
   *     { date: new Date("2023-02-01"), value: 20 },
   *     { date: new Date("2023-03-01"), value: 30 },
   *     { date: new Date("2023-04-01"), value: 40 },
   * ]
   * await table
   *   .loadArray(data)
   *   .logLineChart("date", "value")
   *
   * await table.log();
   * ```
   *
   * @example
   * // Line chart with small multiples
   * ```typescript
   * const data = [
   *     { date: new Date("2023-01-01"), value: 10, category: "A" },
   *     { date: new Date("2023-02-01"), value: 20, category: "A" },
   *     { date: new Date("2023-03-01"), value: 30, category: "A" },
   *     { date: new Date("2023-04-01"), value: 40, category: "A" },
   *     { date: new Date("2023-01-01"), value: 15, category: "B" },
   *     { date: new Date("2023-02-01"), value: 25, category: "B" },
   *     { date: new Date("2023-03-01"), value: 35, category: "B" },
   *     { date: new Date("2023-04-01"), value: 45, category: "B" },
   * ]
   * await table
   *   .loadArray(data)
   *   .logLineChart("date", "value", {
   *     smallMultiples: "category",
   *   })
   *
   * await table.log();
   * ```
   *
   * @param x - The name of the column to be used for the x-axis. Values must be numbers or Date objects.
   * @param y - The name of the column to be used for the y-axis. Values must be numbers.
   * @param options - An optional object with configuration options:
   * @param options.formatX - A function to format the x-axis values for display. It receives the raw x-value as input and should return a string. If the first data point's x value is a Date, it defaults to formatting the date as "YYYY-MM-DD".
   * @param options.formatY - A function to format the y-axis values for display. It receives the raw y-value as input and should return a string.
   * @param options.smallMultiples - The name of a column to create small multiples (also known as facets or trellis charts). Each unique value in this column will generate a separate chart.
   * @param options.fixedScales - If `true`, all small multiples share the same x- and y-axis scales. Defaults to `false`.
   * @param options.smallMultiplesPerRow - The number of small multiples to display per row.
   * @param options.width - The width of the chart in characters.
   * @param options.height - The height of the chart in characters.
   * @returns A promise that resolves to this table after the chart has been logged to the console.
   * @category Dataviz
   */
  async logLineChart(
    x: string,
    y: string,
    options: {
      formatX?: (d: unknown) => string;
      formatY?: (d: number) => string;
      smallMultiples?: string;
      fixedScales?: boolean;
      smallMultiplesPerRow?: number;
      width?: number;
      height?: number;
    } = {},
  ): Promise<this> {
    await logLineChart(this, x, y, options);
    return this;
  }

  /**
   * Generates and logs a dot chart to the console. The data should be sorted by the x-axis values for accurate representation.
   *
   * **Data Type Requirements:**
   * - **X-axis values**: Must be `number` or `Date` objects.
   * - **Y-axis values**: Must be `number` values.
   * - All values must be non-null and defined.
   *
   * @example
   * // Basic dot chart
   * ```typescript
   * const data = [
   *     { date: new Date("2023-01-01"), value: 10 },
   *     { date: new Date("2023-02-01"), value: 20 },
   *     { date: new Date("2023-03-01"), value: 30 },
   *     { date: new Date("2023-04-01"), value: 40 },
   * ]
   * await table
   *   .loadArray(data)
   *   .logDotChart("date", "value")
   *
   * await table.log();
   * ```
   *
   * @example
   * // Dot chart with small multiples
   * ```typescript
   * const data = [
   *     { date: new Date("2023-01-01"), value: 10, category: "A" },
   *     { date: new Date("2023-02-01"), value: 20, category: "A" },
   *     { date: new Date("2023-03-01"), value: 30, category: "A" },
   *     { date: new Date("2023-04-01"), value: 40, category: "A" },
   *     { date: new Date("2023-01-01"), value: 15, category: "B" },
   *     { date: new Date("2023-02-01"), value: 25, category: "B" },
   *     { date: new Date("2023-03-01"), value: 35, category: "B" },
   *     { date: new Date("2023-04-01"), value: 45, category: "B" },
   * ]
   * await table
   *   .loadArray(data)
   *   .logDotChart("date", "value", {
   *     smallMultiples: "category",
   *   })
   *
   * await table.log();
   * ```
   *
   * @param x - The name of the column to be used for the x-axis. Values must be numbers or Date objects.
   * @param y - The name of the column to be used for the y-axis. Values must be numbers.
   * @param options - An optional object with configuration options:
   * @param options.formatX - A function to format the x-axis values for display. It receives the raw x-value as input and should return a string. If the first data point's x value is a Date, it defaults to formatting the date as "YYYY-MM-DD".
   * @param options.formatY - A function to format the y-axis values for display. It receives the raw y-value as input and should return a string.
   * @param options.smallMultiples - The name of a column to create small multiples (also known as facets). Each unique value in this column will generate a separate chart.
   * @param options.fixedScales - If `true`, all small multiples share the same x- and y-axis scales. Defaults to `false`.
   * @param options.smallMultiplesPerRow - The number of small multiples to display per row.
   * @param options.width - The width of the chart in characters.
   * @param options.height - The height of the chart in characters.
   * @returns A promise that resolves to this table after the chart has been logged to the console.
   * @category Dataviz
   */
  async logDotChart(
    x: string,
    y: string,
    options: {
      formatX?: (d: unknown) => string;
      formatY?: (d: number) => string;
      smallMultiples?: string;
      fixedScales?: boolean;
      smallMultiplesPerRow?: number;
      width?: number;
      height?: number;
    } = {},
  ): Promise<this> {
    await logDotChart(this, x, y, options);
    return this;
  }

  /**
   * Generates and logs a bar chart to the console.
   *
   * @example
   * ```typescript
   * const data = [
   *     { category: "A", value: 10 },
   *     { category: "B", value: 20 },
   * ]
   * await table
   *   .loadArray(data)
   *   .logBarChart("category", "value")
   *
   * await table.log();
   * ```
   *
   * @param labels - The name of the column to be used for the labels (categories).
   * @param values - The name of the column to be used for the values.
   * @param options - An optional object with configuration options:
   * @param options.formatLabels - A function to format the labels. Defaults to converting the label to a string.
   * @param options.formatValues - A function to format the values. Defaults to formatting numbers with thousands separators.
   * @param options.showPercentages - If `true`, displays the percentage each bar represents relative to the total. Defaults to `false`.
   * @param options.showTotal - If `true`, calculates and displays a total summary row. Defaults to `false`.
   * @param options.totalLabel - Allows customizing the label used for the total row. Defaults to "Total".
   * @param options.compact - Reduces vertical space in the logged output. Defaults to `false`.
   * @param options.width - The width of the chart in characters. Defaults to 40.
   * @returns A promise that resolves to this table after the chart has been logged to the console.
   * @category Dataviz
   */
  async logBarChart(
    labels: string,
    values: string,
    options: {
      formatLabels?: (d: unknown) => string;
      formatValues?: (d: number) => string;
      showPercentages?: boolean;
      showTotal?: boolean;
      totalLabel?: string;
      compact?: boolean;
      width?: number;
    } = {},
  ): Promise<this> {
    await logBarChart(this, labels, values, options);
    return this;
  }

  /**
   * Generates and logs a histogram of a numeric column to the console.
   * Each bin includes its lower bound, and the final bin also includes its upper bound.
   *
   * @example
   * // Basic histogram of the 'temperature' column
   * ```typescript
   * await table.logHistogram("temperature")
   *
   * await table.log();
   * ```
   *
   * @example
   * // Histogram with 20 bins and custom label formatting
   * ```typescript
   * await table.logHistogram("age", {
   *   bins: 20,
   *   formatLabels: (min, max) => `${min}-${max} years`,
   * });
   *
   * await table.log();
   * ```
   *
   * @param values - The name of the numeric column for which to generate the histogram.
   * @param options - An optional object with configuration options:
   * @param options.bins - The number of bins (intervals) to use for the histogram. Defaults to 10.
   * @param options.formatLabels - A function to format the labels for the histogram bins. It receives the lower and upper bounds of each bin as arguments.
   * @param options.compact - If `true`, the histogram will be displayed in a more compact format. Defaults to `false`.
   * @param options.width - The maximum width of the histogram bars in characters.
   * @returns A promise that resolves to this table after the histogram has been logged to the console.
   * @category Dataviz
   */
  async logHistogram(
    values: string,
    options: {
      bins?: number;
      formatLabels?: (min: number, max: number) => string;
      compact?: boolean;
      width?: number;
    } = {},
  ): Promise<this> {
    await logHistogram(this, values, options);
    return this;
  }
}
