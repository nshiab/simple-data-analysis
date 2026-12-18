[**Simple Data Analysis v6.0.42**](../../index.md)

***

[Simple Data Analysis](../../globals.md) / [SimpleTable](../SimpleTable.md) / aiRowByRow

# Method: aiRowByRow()

> **aiRowByRow**(`columns`, `newColumn`, `prompt`, `options?`): `this`

Defined in: [src/class/SimpleTable.ts:292](https://github.com/nshiab/simple-data-analysis/blob/v6.0.42/src/class/SimpleTable.ts#L292)

Applies a prompt to each row using the selected input columns and stores the AI's response in one or more columns. A worker pool controls batching and concurrency.

This method adds instructions for the response format. Set `verbose` to `true` to see the user and system prompts.

This method uses [`journalism-ai`](https://github.com/nshiab/journalism-ai) to call Gemini, Vertex AI, or Ollama.

Environment variables are named configuration values supplied to the running process. By default, this method reads `AI_PROVIDER` (`"gemini"` or `"ollama"`; defaults to `"gemini"`), `AI_MODEL` (for example, `"gemini-3-flash-preview"` or `"gemma3:4b"`), and, for Gemini, either `AI_KEY` (for example, `"your-gemini-api-key"`) or both `AI_PROJECT` (for example, `"my-google-cloud-project"`) and `AI_LOCATION` (for example, `"global"`). Values passed through `generation` override the corresponding environment values. When using Ollama, ensure it is running.

Gemini requests default to `"low"` thinking when both `generation.thinkingLevel` and `generation.thinkingBudget` are omitted. To override the default, set either option to a value your model supports.

Pass one input column to send a list of values or several input columns to send a list of objects keyed by column name. Use `file` to attach one file per row. Pass `file: true` for a single column of paths or URLs. With several columns, set `file.column`. SDA infers each type from the extension unless you specify `file.type`. The other selected columns supply context in the prompt. Use `generation.files` for attachments shared across every request.

Pass local files to Gemini or Ollama. Gemini also accepts HTTP(S) URLs, including YouTube, and Cloud Storage URIs (`gs://`). Use `videoMetadata` with Gemini to clip videos or change the frame sampling rate. In automatic mode, video settings apply only to video rows.

To manage rate limits, use `batchSize` to process multiple rows per request and `rateLimitPerMinute` to pace requests across the worker pool. Per-row attachments require `batchSize: 1`. The `concurrency` option controls how many requests may run in parallel.

Pass a plain JSON Schema object through `generation.schemaJson`. The schema must describe an array with one object per input row, even with `batchSize: 1`. Each object's properties must match the requested output columns. Use `enum` to restrict an output column to a fixed set of values, such as category labels. With Zod, use `z.toJSONSchema(z.array(rowSchema))` to generate the JSON Schema object.

Pass `processResponse` directly to `aiRowByRow()` to transform or validate each generated row, including on cache hits. Return an object with the requested columns, or a promise of it.

`journalism-ai` caches the original model response in `.journalism-cache` only after the entire batch passes validation. If `processResponse` throws or rejects, or a row fails validation, `journalism-ai` skips caching a fresh response or removes the cached entry. Each retry requests a new response for the whole batch.

Editing a local file triggers a fresh request. Remote files are cached by URI, so set `generation.cache: false` to refresh a file replaced at the same URI. Explicit `generation.credentials` bypass this cache. A whole-table [cache()](cache.md) hit skips processing and leaves metrics unchanged.

By default, a failed batch throws. Set `errorColumn` to store the error on every row in the failed batch, set its output columns to `NULL`, and continue processing other batches. Successful rows contain `NULL` in the error column.

Only the selected input columns and generated columns pass through JavaScript. Unrelated SQL values and types, including vectors and geometry, remain in DuckDB. SDA writes generated columns to a temporary DuckDB table in batches and merges them into the original table after all batches finish. Generated values determine the output column types. If generation or staging throws, the original table keeps its prior data.

This method queues the AI processing; requests are sent when an async observer method (like `getData()` or `log()`) is awaited, or when `run()` is called.

## Parameters

### columns

`string` \| `string`[]

The name of an input column or an array of input column names.

### newColumn

`string` \| `string`[]

The name of the new column (or an array of column names) where the AI's response will be stored.

### prompt

`string`

The input string to guide the AI's response.

### options?

Configuration options for the AI request.

#### batchSize?

`number`

The number of rows to process in each batch. Defaults to `1` and must be `1` when attaching a file per row.

#### concurrency?

`number`

The number of concurrent requests to send. Defaults to `1`.

#### errorColumn?

`string`

The optional column where per-row error messages are stored. When omitted, a failed batch throws.

#### extraInstructions?

`string`

Additional instructions to append to the prompt, providing more context or guidance for the AI.

#### file?

`boolean` \| \{ `column?`: `string`; `type?`: `"image"` \| `"video"` \| `"audio"` \| `"pdf"` \| `"text"` \| `"auto"`; `videoMetadata?`: \{ `endOffset?`: `string`; `fps?`: `number`; `startOffset?`: `string`; \}; \}

Pass `true` to attach one file per row. Set `column` when selecting multiple
inputs. Set `type` for paths or URLs without a recognized extension.
The default type is `"auto"`. Set `videoMetadata` to apply clip offsets
such as `"5s"` or a sampling rate in frames per second only to videos.

**Example**

```ts
await table.aiRowByRow("path", "summary", "Describe this file.", { file: true }).log();
```

#### generation?

\{ systemPrompt?: string \| undefined; model?: string \| undefined; schemaJson?: unknown; cache?: boolean \| undefined; temperature?: number \| undefined; \} & (\{ provider?: "gemini" \| undefined; ... 13 more ...; ollamaParameters?: undefined; \} \| \{ ...; \})

Optional Gemini or Ollama generation configuration. Use `generation.files` for attachments included in every request. Set `generation.credentials` to a Vertex AI service-account JSON file path or an object with its `email` and `privateKey`. This selects Vertex AI and uses `generation.project` and `generation.location` or `AI_PROJECT` and `AI_LOCATION`. The option requires omitting `generation.apiKey` and leaving `generation.vertex` enabled or unspecified.

#### logProgress?

`boolean`

Count completed batches, including cache hits and failures. Retries count once. Defaults to `false`.

#### metrics?

\{ `totalCacheHits?`: `number`; `totalCost?`: `number`; `totalDurationMs?`: `number`; `totalErrors?`: `number`; `totalFailures?`: `number`; `totalInputTokens?`: `number`; `totalOutputTokens?`: `number`; `totalRequests?`: `number`; `totalRetries?`: `number`; `totalUncachedCost?`: `number`; \}

Reuse this object to accumulate usage across calls. Omitted counters start at zero.
An invalid input can add an error without starting a provider request.
Tokens, cost and duration include cached results. Only fresh results add to
`totalUncachedCost`. Ollama adds no API cost. Estimates can miss billable
attempts when the provider omits usage data or response processing fails.

**Example**

```ts
const metrics = {};
await table.aiRowByRow("city", "country", "Return the country name.", { metrics }).log();
console.log(metrics);
```

#### metrics.totalCacheHits?

`number`

Successfully reused responses, counted once per batch.

**Example**

```ts
10
```

#### metrics.totalCost?

`number`

Estimated Gemini cost in USD, including cached results.

**Example**

```ts
0.02
```

#### metrics.totalDurationMs?

`number`

Sum of original durations in milliseconds, including cached results. Concurrent requests can overlap.

**Example**

```ts
1500
```

#### metrics.totalErrors?

`number`

Failed attempts, including those followed by a successful retry.

**Example**

```ts
4
```

#### metrics.totalFailures?

`number`

Batches that ultimately failed, counted once per batch even when several rows are affected.

**Example**

```ts
1
```

#### metrics.totalInputTokens?

`number`

Reported input tokens, including cached results.

**Example**

```ts
3500
```

#### metrics.totalOutputTokens?

`number`

Reported output tokens, including cached results.

**Example**

```ts
750
```

#### metrics.totalRequests?

`number`

Uncached provider calls, including SDA retries.

**Example**

```ts
92
```

#### metrics.totalRetries?

`number`

SDA retries that started a provider call, included in `totalRequests`. SDK retries stay within the original call.

**Example**

```ts
3
```

#### metrics.totalUncachedCost?

`number`

Estimated Gemini cost in USD for successful fresh results.

**Example**

```ts
0.01
```

#### processResponse?

(`response`) => \{\[`key`: `string`\]: `unknown`; \} \| `Promise`\<\{\[`key`: `string`\]: `unknown`; \}\>

Transforms or validates one generated row object. Return an object containing every requested column, or a promise of it. Runs on cache hits too. Throwing or rejecting follows the batch retry policy.

#### rateLimitPerMinute?

`number`

The maximum number of provider requests started per minute. Request starts are spaced across the worker pool; cached responses bypass the limit. Defaults to `undefined` (no limit).

#### retry?

`number`

Number of additional attempts after a request failure. Must be a non-negative safe integer. Defaults to `0`.

#### retryCheck?

(`error`) => `boolean` \| `Promise`\<`boolean`\>

A function that receives an error and returns whether it should be retried. Defaults to `undefined`.

#### verbose?

`boolean`

Log each result, including the prompts, response and any thought summaries returned by the model. Defaults to `false`.

## Returns

`this`

The table, so methods can be chained.

## Examples

Restrict an output column to a fixed set of values with `generation.schemaJson`.
This example uses your configured AI provider and model.

```ts
const schemaJson = {
  type: "array",
  items: {
    type: "object",
    properties: {
      gender: { type: "string", enum: ["Man", "Woman", "Neutral"] },
    },
    required: ["gender"],
    additionalProperties: false,
  },
};

await sdb
  .newTable("people")
  .loadArray([{ name: "Marie" }, { name: "John" }, { name: "Alex" }])
  .aiRowByRow("name", "gender", 'Infer gender from name. Use "Neutral" for unisex names.', {
    generation: { schemaJson },
  })
  .log();
```

Configure the provider, batching, concurrency, retries, rate limiting, error handling, and verbose logging.

```ts
await sdb
  .newTable("people_batched")
  .loadArray([{ name: "Marie" }, { name: "John" }, { name: "Alex" }])
  .aiRowByRow("name", "gender", 'Infer gender from name. Use "Neutral" for unisex names.', {
    generation: { provider: "gemini", model: "gemini-3-flash-preview" },
    batchSize: 10, // Process up to 10 rows per request
    concurrency: 5, // Process up to 5 requests concurrently
    errorColumn: "error", // Store failed rows instead of throwing
    retry: 3, // Retry the batch up to 3 times on failure
    rateLimitPerMinute: 15, // Limit requests to 15 per minute
    logProgress: true, // Count completed batches
    verbose: true, // Show the prompts and results
  })
  .log();

// Example results:
// [
//   { name: "Marie", gender: "Woman", error: null },
//   { name: "John", gender: "Man", error: null },
//   { name: "Alex", gender: "Neutral", error: null },
// ]
```

```ts
// Set these environment variables before running:
// AI_PROVIDER=gemini
// AI_MODEL=gemini-3-flash-preview
// AI_KEY=your-gemini-api-key
const cities = await sdb
  .newTable("cities")
  .loadArray([
    { city: "Marrakech" },
    { city: "Kyoto" },
    { city: "Auckland" },
  ])
  .aiRowByRow(
    "city",
    ["country", "continent"], // Multiple new columns
    `Give me the country and continent of the city.`,
    { verbose: true },
  )
  .log();

// Example results:
// [
//   { city: "Marrakech", country: "Morocco", continent: "Africa" },
//   { city: "Kyoto", country: "Japan", continent: "Asia" },
//   { city: "Auckland", country: "New Zealand", continent: "Oceania" },
// ]
```

```ts
const names = await sdb
  .newTable("names")
  .loadArray([{ name: "Marie" }, { name: "John" }])
  .aiRowByRow("name", "description", "Describe this name.", {
    generation: { provider: "ollama", model: "gemma3:4b" },
  })
  .log();
```

```ts
await sdb
  .newTable("country_names")
  .loadArray([{ city: "Paris" }])
  .aiRowByRow("city", "country", "Return the country name.", {
    processResponse: (row) => {
      if (typeof row.country !== "string") throw new Error("Expected a country name.");
      return { country: row.country.trim() };
    },
    retry: 2,
  })
  .log();
```

Summarize up to five files at a time. SDA infers each file's type from its path.
```ts
await table
  .aiRowByRow("path", "summary", "Summarize this file.", {
    file: true,
    concurrency: 5,
    errorColumn: "summary_error",
  })
  .log();
```

Attach a clip from each YouTube video and include its title in the prompt.

```ts
await sdb
  .newTable("videos")
  .loadArray([
    {
      "Video URL": "https://www.youtube.com/watch?v=0cBh_LwbkfE",
      "Video title": "Example video",
    },
  ])
  .aiRowByRow(["Video URL", "Video title"], "Summary", "Summarize the clip in one sentence.", {
    file: {
      column: "Video URL",
      type: "video",
      // FPS means frames per second. At 0.5 FPS, Gemini samples one frame every two seconds.
      videoMetadata: { startOffset: "0s", endOffset: "5s", fps: 0.5 },
    },
    generation: { provider: "gemini" },
    errorColumn: "AI error",
  })
  .log();
```

```ts
await table.aiRowByRow("city", "country", "Return the country name.", {
  generation: { credentials: "./generation-service-account.json" },
}).log();
```

If SDA calls the provider three times for one batch, it counts three requests and two retries.
Success on the third call adds two errors and zero failures. Three failed calls add three errors and one failure.
```ts
const metrics = {};
await table.aiRowByRow("city", "country", "Return the country name.", {
  retry: 2,
  errorColumn: "error",
  metrics,
}).log();
console.table(metrics);
```
