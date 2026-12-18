[**Simple Data Analysis v6.0.41**](../../index.md)

***

[Simple Data Analysis](../../globals.md) / [SimpleTable](../SimpleTable.md) / aiVectorSimilarity

# Method: aiVectorSimilarity()

> **aiVectorSimilarity**(`text`, `column`, `nbResults`, `options?`): `this`

Defined in: [src/class/SimpleTable.ts:782](https://github.com/nshiab/simple-data-analysis/blob/v6.0.41/src/class/SimpleTable.ts#L782)

Embeds a text query and returns the rows with the most similar vectors. Rows with null vectors are skipped. Zero or non-finite vectors can produce `NaN` similarity scores.
This method is useful for semantic search and text similarity tasks, computing cosine distance and sorting results by similarity.

Environment variables are named configuration values supplied to the running process. By default, this method reads `AI_EMBEDDINGS_PROVIDER` (`"gemini"` or `"ollama"`), `AI_EMBEDDINGS_MODEL` (for example, `"gemini-embedding-2"` or `"nomic-embed-text"`), and, for Gemini, either `AI_KEY` (for example, `"your-gemini-api-key"`) or both `AI_PROJECT` (for example, `"my-google-cloud-project"`) and `AI_LOCATION` (for example, `"global"`). When `AI_EMBEDDINGS_PROVIDER` is unset or empty, embeddings use Ollama if `OLLAMA` is nonempty and Gemini otherwise. Values passed through `embeddings` override the corresponding environment values.

Gemini, Vertex AI, and Ollama are supported. Use the same embedding model for the query and stored vectors.

The query embedding is cached in `.journalism-cache` by default. Set `embeddings.cache` to `false` to disable this request cache, and remember to add `.journalism-cache` to your `.gitignore`.
To cache the resulting table and skip the entire operation, including processing, wrap it in [cache()](cache.md). This stores the table in `.sda-cache`.

Without an index, DuckDB searches exactly using built-in cosine distance. Set `createIndex` to `true` to build an HNSW index with [duckdb-vss](https://github.com/duckdb/duckdb-vss). DuckDB can use an existing index even when `createIndex` is omitted or `similarityColumn` is requested. HNSW searches are approximate and can miss some of the closest matches. Scores are computed for the selected rows.
The work is queued and runs in chain order at the next awaited observer or `run()` call.

## Parameters

### text

`string`

The text for which to generate an embedding and find similar content.

### column

`string`

The column of numeric lists or arrays containing the stored embeddings.

### nbResults

`number`

The maximum number of most similar results to return.

### options?

An optional object with configuration options:

#### createIndex?

`boolean`

If `true`, creates an HNSW index on the embedding column, which must be a fixed-size `FLOAT` array. Defaults to `false`.

#### efConstruction?

`number`

The number of candidate vertices to consider during index construction. Higher values result in more accurate indexes but increase build time. Defaults to 128.

#### efSearch?

`number`

The number of candidates considered during HNSW search. Higher values can improve recall but increase search time. Defaults to 512 when building a new index. Reusing an index preserves its setting.

#### embeddings?

\{ `apiKey?`: `undefined`; `cache?`: `boolean`; `contextWindow?`: `undefined`; `credentials?`: `undefined`; `location?`: `undefined`; `model?`: `string`; `ollama?`: `undefined`; `project?`: `undefined`; `provider?`: `undefined`; `vertex?`: `undefined`; \} \| \{ `apiKey?`: `string`; `cache?`: `boolean`; `contextWindow?`: `undefined`; `credentials?`: `undefined`; `location?`: `undefined`; `model?`: `string`; `ollama?`: `undefined`; `project?`: `undefined`; `provider`: `"gemini"`; `vertex?`: `false`; \} \| \{ `apiKey?`: `string`; `cache?`: `boolean`; `contextWindow?`: `undefined`; `credentials?`: `string` \| \{ `email`: `string`; `privateKey`: `string`; \}; `location?`: `string`; `model?`: `string`; `ollama?`: `undefined`; `project?`: `string`; `provider`: `"gemini"`; `vertex`: `true`; \} \| \{ `apiKey?`: `undefined`; `cache?`: `boolean`; `contextWindow?`: `number`; `credentials?`: `undefined`; `location?`: `undefined`; `model?`: `string`; `ollama?`: \{ `embeddingEndpoint?`: `string`; `embed`(`request`): `Promise`\<\{ `embeddings`: `number`[][]; \}\>; \}; `project?`: `undefined`; `provider`: `"ollama"`; `vertex?`: `undefined`; \}

Optional Gemini or Ollama embedding configuration. Set `embeddings.credentials` to a Vertex AI service-account JSON file path or an object with its `email` and `privateKey`. This requires `provider: "gemini"` and `vertex: true`, plus a project and location from the options or environment. Omit `embeddings.apiKey` when using service-account credentials.

#### M?

`number`

The maximum number of neighbors to keep for each vertex in the graph. Higher values result in more accurate indexes but increase build time and memory usage. Defaults to 16.

#### metrics?

\{ `totalCacheHits?`: `number`; `totalCost?`: `number`; `totalDurationMs?`: `number`; `totalErrors?`: `number`; `totalFailures?`: `number`; `totalInputTokens?`: `number`; `totalOutputTokens?`: `number`; `totalRequests?`: `number`; `totalRetries?`: `number`; `totalUncachedCost?`: `number`; \}

Accumulate usage for the query embedding.
Reuse this object across AI methods. Omitted counters start at zero.
Tokens, cost and duration include cached results. Only fresh results add to
`totalUncachedCost`. Ollama adds no API cost. Estimates can miss billable
attempts when the provider omits usage data or response processing fails.

**Example**

```ts
const metrics = {};
await table.aiVectorSimilarity("zebra", "vector", 5, { metrics }).log();
console.log(metrics);
```

#### metrics.totalCacheHits?

`number`

Successfully reused responses.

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

AI requests that ultimately failed.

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

#### minSimilarity?

`number`

A threshold between 0.0 and 1.0 to filter out results that are not similar enough. For example, 0.7 ensures only results with a 70% similarity or higher are returned. Defaults to `undefined` (no threshold).

#### outputTable?

`string`

The name of the table that receives the results. By default, the results replace the source table.

#### overwriteIndex?

`boolean`

If `true` and `createIndex` is `true`, drops and recreates the VSS index even if it already exists. Defaults to `false`.

#### similarityColumn?

`string` \| `boolean`

Column name for cosine similarity scores. Pass `true` to use `similarity`. Omit it or pass `false` to skip scores.

#### verbose?

`boolean`

Log query embedding dimensions and usage when available. Defaults to `false`.

## Returns

`this`

The table that will contain the similarity results, so methods can be chained.

## Examples

```ts
// Set these environment variables before running:
// AI_EMBEDDINGS_PROVIDER=gemini
// AI_EMBEDDINGS_MODEL=gemini-embedding-2
// AI_KEY=your-gemini-api-key
const similarFood = await sdb
  .newTable("food")
  .loadArray([
    { food: "pizza" },
    { food: "sushi" },
    { food: "burger" },
    { food: "pasta" },
    { food: "salad" },
    { food: "tacos" },
  ])
  .aiEmbeddings("food", "embeddings")
  .aiVectorSimilarity("italian food", "embeddings", 3, {
    createIndex: true,
    minSimilarity: 0.6,
    similarityColumn: "score",
  })
  .log();
```

```ts
// Query an embedding column created with the same Ollama model.
const similarFood = await table
  .aiVectorSimilarity("italian food", "embeddings", 3, {
    embeddings: { provider: "ollama", model: "nomic-embed-text" },
  })
  .log();
```

```ts
// Include scores under the default "similarity" column name.
await table
  .aiVectorSimilarity("italian food", "embeddings", 3, {
    similarityColumn: true,
  })
  .log();
```

```ts
await table.aiVectorSimilarity("buttery pastry", "text_embeddings", 5, {
  embeddings: { provider: "gemini", vertex: true, credentials: "./embedding-service-account.json" },
}).log();
```
