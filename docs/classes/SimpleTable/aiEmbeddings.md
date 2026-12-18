[**Simple Data Analysis v6.0.41**](../../index.md)

***

[Simple Data Analysis](../../globals.md) / [SimpleTable](../SimpleTable.md) / aiEmbeddings

# Method: aiEmbeddings()

> **aiEmbeddings**(`column`, `newColumn`, `options?`): `this`

Defined in: [src/class/SimpleTable.ts:549](https://github.com/nshiab/simple-data-analysis/blob/v6.0.41/src/class/SimpleTable.ts#L549)

Uses [`journalism-ai`](https://github.com/nshiab/journalism-ai) to generate one embedding per row from text or files and stores the vectors in a new column.

Use `file: true` to embed a column of file paths. SDA infers each type from the filename extension, ignoring case. Set `file.type` to override detection. Unknown extensions produce a row error.

Pass local files to Gemini or Ollama, or Cloud Storage URIs (`gs://`) to Gemini. Files are sent without conversion. Use `videoMetadata` with Gemini to clip videos or change the frame sampling rate. A text query can search the resulting vectors with the same embedding model.

Environment variables are named configuration values supplied to the running process. By default, this method reads `AI_EMBEDDINGS_PROVIDER` (`"gemini"` or `"ollama"`), `AI_EMBEDDINGS_MODEL` (for example, `"gemini-embedding-2"` or `"nomic-embed-text"`), and, for Gemini, either `AI_KEY` (for example, `"your-gemini-api-key"`) or both `AI_PROJECT` (for example, `"my-google-cloud-project"`) and `AI_LOCATION` (for example, `"global"`). When `AI_EMBEDDINGS_PROVIDER` is unset or empty, embeddings use Ollama if `OLLAMA` is nonempty and Gemini otherwise. Values passed through `embeddings` override the corresponding environment values. When using Ollama, ensure it is running.

Use `rateLimitPerMinute` to space provider request starts across the worker pool, including across transfer batches. Cached responses bypass pacing. The `concurrency` option bounds active tasks, and free slots refill as requests finish. Retries are disabled by default; set `retry` and optionally `retryCheck` to retry failed requests. Each dispatched retry respects the rate limit.

By default, a terminal request failure stops new tasks and settles active work before throwing. Set `errorColumn` to continue instead: failed rows receive a `NULL` embedding and an error message, while successful rows receive `NULL` in the error column. If every request fails, the embedding column is entirely `NULL`. Check errors and handle null embeddings before indexing or searching. Errors in staging or retry-policy callbacks still throw.

Use `logProgress` for completion counts and `verbose` for per-request details. Both are off by default and can be combined.

On a cache hit, `durationMs` and `estimatedCost` describe the original request. When available, `cacheDurationMs` measures the current cache read.

`journalism-ai` caches embeddings in `.journalism-cache` by default. Editing a local file triggers a fresh request. Cloud Storage files are cached by URI, so set `embeddings.cache: false` to refresh a file replaced at the same URI. A whole-table [cache()](cache.md) hit skips processing and leaves metrics unchanged.

Set `createIndex` to `true` to build an HNSW index on the generated column using the [duckdb-vss extension](https://github.com/duckdb/duckdb-vss) and speed up `aiVectorSimilarity`.

Input text or paths, generated vectors, and any saved errors pass through JavaScript. Unrelated SQL values and types remain in DuckDB. Vectors are staged in bounded batches before adding the new column. Uncaught generation or staging failures leave the original table data unchanged.

The work is queued and runs in chain order at the next awaited observer or `run()` call.

## Parameters

### column

`string`

The name of the column to be used as input for generating embeddings.

### newColumn

`string`

The name of the new column where the generated embeddings will be stored.

### options?

Configuration options for the AI request.

#### concurrency?

`number`

The number of concurrent requests to send. Defaults to `1`.

#### createIndex?

`boolean`

If `true`, an HNSW index will be created on the new column. Useful for speeding up the `aiVectorSimilarity` method. Defaults to `false`.

#### efConstruction?

`number`

The number of candidate vertices to consider during index construction. Higher values result in more accurate indexes but increase build time. Defaults to 128.

#### efSearch?

`number`

The number of candidates considered during HNSW search. Higher values can improve recall but increase search time. Defaults to 512 when building a new index. Reusing an index preserves its setting.

#### embeddings?

\{ `apiKey?`: `undefined`; `cache?`: `boolean`; `contextWindow?`: `undefined`; `credentials?`: `undefined`; `location?`: `undefined`; `model?`: `string`; `ollama?`: `undefined`; `project?`: `undefined`; `provider?`: `undefined`; `vertex?`: `undefined`; \} \| \{ `apiKey?`: `string`; `cache?`: `boolean`; `contextWindow?`: `undefined`; `credentials?`: `undefined`; `location?`: `undefined`; `model?`: `string`; `ollama?`: `undefined`; `project?`: `undefined`; `provider`: `"gemini"`; `vertex?`: `false`; \} \| \{ `apiKey?`: `string`; `cache?`: `boolean`; `contextWindow?`: `undefined`; `credentials?`: `string` \| \{ `email`: `string`; `privateKey`: `string`; \}; `location?`: `string`; `model?`: `string`; `ollama?`: `undefined`; `project?`: `string`; `provider`: `"gemini"`; `vertex`: `true`; \} \| \{ `apiKey?`: `undefined`; `cache?`: `boolean`; `contextWindow?`: `number`; `credentials?`: `undefined`; `location?`: `undefined`; `model?`: `string`; `ollama?`: \{ `embeddingEndpoint?`: `string`; `embed`(`request`): `Promise`\<\{ `embeddings`: `number`[][]; `prompt_eval_count?`: `number`; `total_duration?`: `number`; \}\>; \}; `project?`: `undefined`; `provider`: `"ollama"`; `vertex?`: `undefined`; \}

Optional Gemini or Ollama embedding configuration. Set `embeddings.credentials` to a Vertex AI service-account JSON file path or an object with its `email` and `privateKey`. This requires `provider: "gemini"` and `vertex: true`, plus a project and location from the options or environment. Omit `embeddings.apiKey` when using service-account credentials.

#### errorColumn?

`string`

Column for per-row error messages. Failed rows have a `NULL` embedding. Without this option, a failed request throws.

#### file?

`boolean` \| \{ `type?`: `"image"` \| `"video"` \| `"audio"` \| `"pdf"` \| `"text"` \| `"auto"`; `videoMetadata?`: \{ `endOffset?`: `string`; `fps?`: `number`; `startOffset?`: `string`; \}; \}

Pass `true` or an object to read files. Omit or set to `false` for literal text.
The default type is `"auto"`. Set `type` to override extension detection.
Set `videoMetadata` in automatic or video mode to apply clip offsets
such as `"5s"` or a sampling rate in frames per second only to videos.

**Example**

```ts
await table.aiEmbeddings("path", "vector", { file: true }).log();
```

#### logProgress?

`boolean`

Count completed requests across transfer batches, including cache hits and failures. Retries count once. Defaults to `false`.

#### M?

`number`

The maximum number of neighbors to keep for each vertex in the graph. Higher values result in more accurate indexes but increase build time and memory usage. Defaults to 16.

#### metrics?

\{ `totalCacheHits?`: `number`; `totalCost?`: `number`; `totalDurationMs?`: `number`; `totalErrors?`: `number`; `totalInputTokens?`: `number`; `totalOutputTokens?`: `number`; `totalRequests?`: `number`; `totalUncachedCost?`: `number`; \}

Reuse this object to accumulate usage across calls. Omitted counters start at zero.
Tokens, cost and duration include cached results. Only fresh results add to
`totalUncachedCost`. Ollama adds no API cost. Estimates omit missing data
and failed attempts, which may still incur charges.

**Example**

```ts
const metrics = {};
await table.aiEmbeddings("text", "vector", { metrics }).log();
console.log(metrics);
```

#### metrics.totalCacheHits?

`number`

Successfully reused responses, counted once per row.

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

Rows that failed after retries.

**Example**

```ts
2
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

Embeddings contribute zero output tokens.

**Example**

```ts
0
```

#### metrics.totalRequests?

`number`

Uncached provider calls, including SDA retries.

**Example**

```ts
92
```

#### metrics.totalUncachedCost?

`number`

Estimated Gemini cost in USD for successful fresh results.

**Example**

```ts
0.01
```

#### overwriteIndex?

`boolean`

If `true` and `createIndex` is `true`, drops and recreates the VSS index even if it already exists. Defaults to `false`.

#### rateLimitPerMinute?

`number`

The maximum number of provider requests started per minute. Must be positive and finite. Request starts are spaced across the worker pool; cached responses bypass the limit. Defaults to `undefined` (no limit).

#### retry?

`number`

Number of additional attempts after a request failure. Must be a non-negative safe integer. Defaults to `0`.

#### retryCheck?

(`error`) => `boolean` \| `Promise`\<`boolean`\>

Optional synchronous or asynchronous predicate that decides whether a failed request may be retried while attempts remain. Defaults to `undefined`.

#### verbose?

`boolean`

Log dimensions, model, cache status, timing, token counts and estimated cost when available. Defaults to `false`.

## Returns

`this`

The table, so methods can be chained.

## Examples

```ts
// Set these environment variables before running:
// AI_EMBEDDINGS_PROVIDER=gemini
// AI_EMBEDDINGS_MODEL=gemini-embedding-2
// AI_KEY=your-gemini-api-key
const food = await sdb
  .newTable("food")
  .loadArray([
    { food: "pizza" },
    { food: "sushi" },
    { food: "burger" },
    { food: "pasta" },
    { food: "salad" },
    { food: "tacos" },
  ])
  .aiEmbeddings("food", "embeddings", {
    rateLimitPerMinute: 15,
    createIndex: true,
    logProgress: true,
    verbose: true,
  })
  .log();
```

```ts
// Generate embeddings with a local Ollama model.
const food = await table
  .aiEmbeddings("food", "embeddings", {
    embeddings: { provider: "ollama", model: "nomic-embed-text" },
  })
  .log();
```

```ts
// Retry requests and retain errors for inspection.
await table
  .aiEmbeddings("text", "embedding", {
    embeddings: { provider: "ollama", model: "nomic-embed-text" },
    errorColumn: "embedding_error",
    retry: 2,
    retryCheck: (error) => error instanceof Error,
    logProgress: true,
  })
  .log();
```

```ts
await table.aiEmbeddings("text", "text_embeddings", {
  embeddings: { provider: "gemini", vertex: true, credentials: "./embedding-service-account.json" },
}).log();
```

Embed up to five files at a time and sample only the first minute of each video.
```ts
await table
  .aiEmbeddings("path", "embedding", {
    file: { videoMetadata: { fps: 0.5, endOffset: "60s" } },
    embeddings: { provider: "gemini", vertex: true, model: "gemini-embedding-2" },
    concurrency: 5,
    errorColumn: "embedding_error",
  })
  .log();
```

If a recording or document exceeds your model's input limit, use [`splitMedia()`](https://nshiab.github.io/journalism-media/functions/splitMedia.html) from the optional `@nshiab/journalism-media` package to split it into smaller parts.
Choose a model that supports your files. Embedding each clip can capture sights and sounds.
Keep `source` and the time range (`start`, `end`) or PDF pages (`pageStart`, `pageEnd`) to trace search results back to the original.
```ts
import { splitMedia } from "@nshiab/journalism-media";

const parts = await splitMedia("data/recordings", "data/clips");

await sdb
  .newTable("clips")
  .loadArray(parts)
  .aiEmbeddings("path", "embedding", { file: true })
  .log();
```
To search spoken words, enable `transcription: true` in `splitMedia()` and embed the nonempty plain-text `transcription` values (version 0.1.2) without `file: true`.

Track new requests and their estimated cost in USD.
```ts
const metrics = { totalRequests: 0, totalUncachedCost: 0 };
await table.aiEmbeddings("text", "embedding", { metrics }).log();
console.log(metrics.totalRequests, metrics.totalUncachedCost);
```
