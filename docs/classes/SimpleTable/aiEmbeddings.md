[**Simple Data Analysis v6.0.36**](../../index.md)

***

[Simple Data Analysis](../../globals.md) / [SimpleTable](../SimpleTable.md) / aiEmbeddings

# Method: aiEmbeddings()

> **aiEmbeddings**(`column`, `newColumn`, `options?`): `this`

Defined in: [src/class/SimpleTable.ts:504](https://github.com/nshiab/simple-data-analysis/blob/v6.0.36/src/class/SimpleTable.ts#L504)

Generates one embedding per row from text or files and stores the vectors in a new column.

Use `file: true` to embed a column of file paths. SDA infers each type from the filename extension, ignoring case. Set `file.type` to override detection. Unknown extensions produce a row error.

Gemini supports local text, images, audio, video and PDFs with compatible models. Cloud Storage files (`gs://`) require Vertex AI. Ollama accepts local text, images and audio. Files are sent without conversion. A text query can search the resulting vectors with the same embedding model.

Environment variables are named configuration values supplied to the running process. By default, this method reads `AI_EMBEDDINGS_PROVIDER` (`"gemini"` or `"ollama"`; defaults to `"gemini"`), `AI_EMBEDDINGS_MODEL` (for example, `"gemini-embedding-001"` or `"nomic-embed-text"`), and, for Gemini, either `AI_KEY` (for example, `"your-gemini-api-key"`) or both `AI_PROJECT` (for example, `"my-google-cloud-project"`) and `AI_LOCATION` (for example, `"us-central1"`). Values passed through `embeddings` override the corresponding environment values. When using Ollama, ensure it is running.

Use `rateLimitPerMinute` to space provider request starts across the worker pool, including across transfer batches. Cached responses bypass pacing. The `concurrency` option bounds active tasks, and free slots refill as requests finish. Retries are disabled by default; set `retry` and optionally `retryCheck` to retry failed requests. Each dispatched retry respects the rate limit.

By default, a terminal request failure stops new tasks and settles active work before throwing. Set `errorColumn` to continue instead: failed rows receive a `NULL` embedding and an error message, while successful rows receive `NULL` in the error column. If every request fails, the embedding column is entirely `NULL`. Check errors and handle null embeddings before indexing or searching. Errors in staging or retry-policy callbacks still throw.

Set `logProgress` to log completed request tasks, including failures and cache hits; retries do not increment completion counts. The `verbose` option retains detailed row-processing and index-creation logging.

Individual embedding responses are cached in `.journalism-cache` by default. Set `embeddings.cache` to `false` to disable this request cache, and remember to add `.journalism-cache` to your `.gitignore`.
To cache the resulting table and skip the entire operation, including processing, wrap it in [cache()](cache.md). This stores the table in `.sda-cache`.

Pass a mutable `metrics` object to accumulate usage across batches and calls. Each started row counts once. Each uncached dispatch counts as a request, including SDA retries. Retries inside the provider SDK are invisible to SDA. Cache hits add no cost, tokens or time. A table cache hit skips this method and leaves the accumulator unchanged.

After completion, subtract `totalResponses` and `totalCacheHits` from `totalRows` to count failed rows. Failures before dispatch add no requests. Only successful fresh responses contribute usage. Missing measurements have separate counters so a partial total can be distinguished from a measured zero. Ollama contributes zero API cost.

Each call replaces the output column using the current text or files. Run the method again after editing a local file. The request cache tracks local file contents. Remote files are cached by URI, so replacing an object at the same URI can return an older result. Set `embeddings.cache: false` to bypass the request cache. A separate table cache created with `cache()` skips this method entirely on a hit.

When refreshing an existing embedding column, SDA drops managed VSS indexes on the table. Set `createIndex` to `true` to build an HNSW index on the generated column using the [duckdb-vss extension](https://github.com/duckdb/duckdb-vss) and speed up `aiVectorSimilarity`.

Input text or paths, generated vectors, and any saved errors pass through JavaScript. Unrelated SQL values and types remain in DuckDB. Vectors are staged in bounded batches before replacing the output column, including when dimensions change. Uncaught generation or staging failures leave the original table data unchanged.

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

\{ `apiKey?`: `undefined`; `cache?`: `boolean`; `contextWindow?`: `undefined`; `credentials?`: `undefined`; `location?`: `undefined`; `model?`: `string`; `ollama?`: `undefined`; `project?`: `undefined`; `provider?`: `undefined`; `verbose?`: `boolean`; `vertex?`: `undefined`; \} \| \{ `apiKey?`: `string`; `cache?`: `boolean`; `contextWindow?`: `undefined`; `credentials?`: `undefined`; `location?`: `undefined`; `model?`: `string`; `ollama?`: `undefined`; `project?`: `undefined`; `provider`: `"gemini"`; `verbose?`: `boolean`; `vertex?`: `false`; \} \| \{ `apiKey?`: `string`; `cache?`: `boolean`; `contextWindow?`: `undefined`; `credentials?`: `string` \| \{ `email`: `string`; `privateKey`: `string`; \}; `location?`: `string`; `model?`: `string`; `ollama?`: `undefined`; `project?`: `string`; `provider`: `"gemini"`; `verbose?`: `boolean`; `vertex`: `true`; \} \| \{ `apiKey?`: `undefined`; `cache?`: `boolean`; `contextWindow?`: `number`; `credentials?`: `undefined`; `location?`: `undefined`; `model?`: `string`; `ollama?`: \{ `embeddingEndpoint?`: `string`; `embed`(`request`): `Promise`\<\{ `embeddings`: `number`[][]; `prompt_eval_count?`: `number`; `total_duration?`: `number`; \}\>; \} \| \{ `embeddingEndpoint?`: `string`; `embed`(`request`): `Promise`\<\{ `embeddings`: `number`[][]; `prompt_eval_count?`: `number`; `total_duration?`: `number`; \}\>; \}; `project?`: `undefined`; `provider`: `"ollama"`; `verbose?`: `boolean`; `vertex?`: `undefined`; \}

Optional Gemini or Ollama embedding configuration. Set `embeddings.credentials` to a Vertex AI service-account JSON file path or an object with its `email` and `privateKey`. This requires `provider: "gemini"` and `vertex: true`, plus a project and location from the options or environment. Omit `embeddings.apiKey` when using service-account credentials.

#### errorColumn?

`string`

Column receiving terminal request errors instead of throwing. Failed embeddings are `NULL`; successful rows have a `NULL` error. Must differ from `newColumn`. Defaults to `undefined`.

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

If `true`, logs request-task completion counts across transfer batches. Defaults to `false`.

#### M?

`number`

The maximum number of neighbors to keep for each vertex in the graph. Higher values result in more accurate indexes but increase build time and memory usage. Defaults to 16.

#### metrics?

\{ `missingCost?`: `number`; `missingDurationMs?`: `number`; `missingInputTokens?`: `number`; `totalCacheHits?`: `number`; `totalCost?`: `number`; `totalDurationMs?`: `number`; `totalInputTokens?`: `number`; `totalRequests?`: `number`; `totalResponses?`: `number`; `totalRows?`: `number`; \}

Accumulate embedding usage in place. Omitted counters start at zero.

**Example**

```ts
const metrics = {};
await table.aiEmbeddings("text", "vector", { metrics }).log();
console.log(metrics);
```

#### metrics.missingCost?

`number`

Fresh Gemini responses without a cost estimate.

**Example**

```ts
0
```

#### metrics.missingDurationMs?

`number`

Fresh responses without a duration.

**Example**

```ts
0
```

#### metrics.missingInputTokens?

`number`

Fresh responses without an input token count.

**Example**

```ts
0
```

#### metrics.totalCacheHits?

`number`

Embeddings retrieved from the request cache.

**Example**

```ts
10
```

#### metrics.totalCost?

`number`

Known estimated cost in USD from fresh responses.

**Example**

```ts
0.0007
```

#### metrics.totalDurationMs?

`number`

Sum of known fresh request durations in milliseconds.

**Example**

```ts
1500
```

#### metrics.totalInputTokens?

`number`

Known input tokens from fresh responses.

**Example**

```ts
3500
```

#### metrics.totalRequests?

`number`

Uncached dispatch attempts, including retries.

**Example**

```ts
92
```

#### metrics.totalResponses?

`number`

Successful uncached responses.

**Example**

```ts
90
```

#### metrics.totalRows?

`number`

Rows started, including failed and cached rows.

**Example**

```ts
100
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

If `true`, logs additional debugging information. Defaults to `false`.

## Returns

`this`

The table, so methods can be chained.

## Examples

```ts
// Set these environment variables before running:
// AI_EMBEDDINGS_PROVIDER=gemini
// AI_EMBEDDINGS_MODEL=gemini-embedding-001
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

Embed mixed files and sample only the first minute of each video.
```ts
await table
  .aiEmbeddings("path", "embedding", {
    file: { videoMetadata: { fps: 0.5, endOffset: "60s" } },
    embeddings: { provider: "gemini", vertex: true, model: "gemini-embedding-2" },
    errorColumn: "embedding_error",
  })
  .log();
```

Track new requests and their estimated cost in USD.
```ts
const metrics = { totalRequests: 0, totalCost: 0, missingCost: 0 };
await table.aiEmbeddings("text", "embedding", { metrics }).log();
console.log(metrics.totalRequests, metrics.totalCost, metrics.missingCost);
```
