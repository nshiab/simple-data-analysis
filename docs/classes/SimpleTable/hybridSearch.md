[**Simple Data Analysis v6.0.42**](../../index.md)

***

[Simple Data Analysis](../../globals.md) / [SimpleTable](../SimpleTable.md) / hybridSearch

# Method: hybridSearch()

> **hybridSearch**(`query`, `idColumn`, `textColumn`, `nbResults`, `options`): `this`

Defined in: [src/class/SimpleTable.ts:981](https://github.com/nshiab/simple-data-analysis/blob/v6.0.42/src/class/SimpleTable.ts#L981)

Searches text using vector similarity, BM25, or both. When both searches are enabled, it runs them in parallel and uses Reciprocal Rank Fusion (RRF) to rank their combined results. With one search enabled, it uses that search's ranking. The results replace the current table unless `outputTable` is specified.

Vector search embeds only the query. Pass an existing `embeddingColumn`. To create one, use [aiEmbeddings()](aiEmbeddings.md). Set `vectorSearch: false` for BM25 alone.

Use the same embedding model for the query and stored vectors. Rows with null vectors can still match through BM25.

Query embeddings are cached in `.journalism-cache` by default. Set `embeddings.cache: false` to disable this cache. Use [cache()](cache.md) to cache a whole table explicitly.

This method supports Gemini, Vertex AI, and Ollama embeddings.

Environment variables are named configuration values supplied to the running process. By default, this method reads `AI_EMBEDDINGS_PROVIDER` (`"gemini"` or `"ollama"`), `AI_EMBEDDINGS_MODEL` (for example, `"gemini-embedding-2"` or `"nomic-embed-text"`), and, for Gemini, either `AI_KEY` (for example, `"your-gemini-api-key"`) or both `AI_PROJECT` (for example, `"my-google-cloud-project"`) and `AI_LOCATION` (for example, `"global"`). When `AI_EMBEDDINGS_PROVIDER` is unset or empty, embeddings use Ollama if `OLLAMA` is nonempty and Gemini otherwise. Values passed through `embeddings` override the corresponding environment values.

When BM25 search is enabled, its required full-text search index is created or reused automatically. Set `createIndex` to `true` to build an HNSW index for vector search using [duckdb-vss](https://github.com/duckdb/duckdb-vss). DuckDB can reuse an existing HNSW index even when returning vector scores. HNSW searches are approximate and can miss some of the closest matches.

The work is queued and runs in chain order at the next awaited observer or `run()` call.

## Parameters

### query

`string`

The search query text.

### idColumn

`string`

The name of the column containing unique identifiers for each row.

### textColumn

`string`

The name of the column containing the text content to search through.

### nbResults

`number`

The number of most similar rows to retrieve.

### options

Configuration options for the hybrid search.

#### b?

`number`

The BM25 b parameter controlling document length normalization (0-1 range). Defaults to `0.75`.

#### bm25?

`boolean`

If `true`, includes BM25 text search in the hybrid search. Defaults to `true`.

#### bm25MinScore?

`number`

A threshold to filter BM25 results. Only rows with a BM25 score above this value will be included in the final results. Defaults to `undefined` (no threshold).

#### bm25ScoreColumn?

`string`

Adds a column with this name containing the BM25 scores. Rows outside the BM25 results receive `NULL`.

#### conjunctive?

`boolean`

If `true`, all terms in the query string must be present in order for a document to be retrieved during the BM25 search. Defaults to `false`.

#### createIndex?

`boolean`

If `true`, creates or reuses an HNSW index on the selected embedding column, which must be a fixed-size `FLOAT` array. Defaults to `false`.

#### efConstruction?

`number`

The number of candidate vertices to consider during index construction. Higher values result in more accurate indexes but increase build time. Defaults to 128.

#### efSearch?

`number`

The number of candidates considered during HNSW search. Higher values can improve recall but increase search time. Defaults to 512 when building a new index. Reusing an index preserves its setting.

#### embeddingColumn?

`string`

Existing vector column. Required unless `vectorSearch` is `false`.

#### embeddings?

\{ `apiKey?`: `undefined`; `cache?`: `boolean`; `contextWindow?`: `undefined`; `credentials?`: `undefined`; `location?`: `undefined`; `model?`: `string`; `ollama?`: `undefined`; `project?`: `undefined`; `provider?`: `undefined`; `vertex?`: `undefined`; \} \| \{ `apiKey?`: `string`; `cache?`: `boolean`; `contextWindow?`: `undefined`; `credentials?`: `undefined`; `location?`: `undefined`; `model?`: `string`; `ollama?`: `undefined`; `project?`: `undefined`; `provider`: `"gemini"`; `vertex?`: `false`; \} \| \{ `apiKey?`: `string`; `cache?`: `boolean`; `contextWindow?`: `undefined`; `credentials?`: `string` \| \{ `email`: `string`; `privateKey`: `string`; \}; `location?`: `string`; `model?`: `string`; `ollama?`: `undefined`; `project?`: `string`; `provider`: `"gemini"`; `vertex`: `true`; \} \| \{ `apiKey?`: `undefined`; `cache?`: `boolean`; `contextWindow?`: `number`; `credentials?`: `undefined`; `location?`: `undefined`; `model?`: `string`; `ollama?`: \{ `embeddingEndpoint?`: `string`; `embed`(`request`): `Promise`\<\{ `embeddings`: `number`[][]; \}\>; \}; `project?`: `undefined`; `provider`: `"ollama"`; `vertex?`: `undefined`; \}

Gemini or Ollama configuration for the query. Set `embeddings.credentials` to a Vertex AI service-account JSON file path or an object with its `email` and `privateKey`. This requires `provider: "gemini"` and `vertex: true`, plus a project and location from the options or environment. Omit `embeddings.apiKey` when using service-account credentials.

#### ignore?

`string`

The regular expression of patterns to be ignored for the BM25 FTS index. Defaults to "(\\.|[^a-z])+".

#### k?

`number`

The BM25 k parameter controlling term frequency saturation. Defaults to `1.2`.

#### lower?

`boolean`

A boolean indicating whether to convert all text to lowercase for the BM25 FTS index. Defaults to true.

#### M?

`number`

The maximum number of neighbors to keep for each vertex in the graph. Higher values result in more accurate indexes but increase build time and memory usage. Defaults to 16.

#### metrics?

\{ `totalCacheHits?`: `number`; `totalCost?`: `number`; `totalDurationMs?`: `number`; `totalErrors?`: `number`; `totalFailures?`: `number`; `totalInputTokens?`: `number`; `totalOutputTokens?`: `number`; `totalRequests?`: `number`; `totalRetries?`: `number`; `totalUncachedCost?`: `number`; \}

Accumulate usage for the query embedding. Keyword-only search leaves the totals unchanged.
Reuse this object across AI methods. Omitted counters start at zero.
Tokens, cost and duration include cached results. Only fresh results add to
`totalUncachedCost`. Ollama adds no API cost. Estimates can miss billable
attempts when the provider omits usage data or response processing fails.

**Example**

```ts
const metrics = {};
await table.hybridSearch("zebra", "id", "text", 5, { embeddingColumn: "vector", metrics }).log();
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

#### outputTable?

`string`

The name of a new table where the results will be stored. If not provided, the current table will be replaced with the search results.

#### stemmer?

`"arabic"` \| `"basque"` \| `"catalan"` \| `"danish"` \| `"dutch"` \| `"english"` \| `"finnish"` \| `"french"` \| `"german"` \| `"greek"` \| `"hindi"` \| `"hungarian"` \| `"indonesian"` \| `"irish"` \| `"italian"` \| `"lithuanian"` \| `"nepali"` \| `"norwegian"` \| `"porter"` \| `"portuguese"` \| `"romanian"` \| `"russian"` \| `"serbian"` \| `"spanish"` \| `"swedish"` \| `"tamil"` \| `"turkish"` \| `"none"`

The language stemmer to apply for BM25 word normalization. Supports multiple languages or "none" to disable stemming. Defaults to `'porter'`.

#### stopwords?

`string`

The stopword list for the BM25 full-text index. Use `"english"` (the default), `"none"`, or the name of a custom stopwords table.

#### stripAccents?

`boolean`

A boolean indicating whether to remove accents for the BM25 FTS index. Defaults to true.

#### times?

\{ `bm25End?`: `number`; `bm25Start?`: `number`; `embeddingEnd?`: `number`; `embeddingStart?`: `number`; `start?`: `number`; `vectorSearchEnd?`: `number`; `vectorSearchStart?`: `number`; \}

An optional object to track timing information. If provided, it will be updated with detailed timing breakdowns (embeddingStart, embeddingEnd, vectorSearchStart, vectorSearchEnd, bm25Start, bm25End). Useful when calling from aiRAG to get combined timing information.

#### times.bm25End?

`number`

#### times.bm25Start?

`number`

#### times.embeddingEnd?

`number`

#### times.embeddingStart?

`number`

#### times.start?

`number`

#### times.vectorSearchEnd?

`number`

#### times.vectorSearchStart?

`number`

#### vectorMinSimilarity?

`number`

A threshold between 0.0 and 1.0 to filter out vector search results that are not similar enough. For example, 0.7 ensures only results with a 70% similarity or higher are included in the final results. Defaults to `undefined` (no threshold).

#### vectorSearch?

`boolean`

If `true`, includes vector similarity search in the hybrid search. Defaults to `true`.

#### vectorSimilarityColumn?

`string`

Adds a column with this name containing the vector similarity scores. Rows outside the vector results receive `NULL`.

#### verbose?

`boolean`

Log embedding dimensions, usage, result IDs and search timings. Defaults to `false`.

## Returns

`this`

The table that will contain the search results, so methods can be chained.

## Examples

```ts
// Set these environment variables before running:
// AI_EMBEDDINGS_PROVIDER=gemini
// AI_EMBEDDINGS_MODEL=gemini-embedding-2
// AI_KEY=your-gemini-api-key
// Load a dataset of recipes
const sdb = new SimpleDB();
const results = await sdb
  .newTable("recipes")
  .loadData("recipes.parquet")
  .aiEmbeddings("Recipe", "vector", { concurrency: 5, logProgress: true })
  .hybridSearch("buttery pastry for breakfast", "Dish", "Recipe", 10, {
    embeddingColumn: "vector",
    verbose: true,
  })
  .log();
```

```ts
// Search the original audio and the transcripts together.
const embeddings = { provider: "gemini", vertex: true, location: "global", model: "gemini-embedding-2" } as const;
await clips
  .aiEmbeddings("path", "audioVector", { file: true, embeddings, concurrency: 5 })
  .hybridSearch("electricity subsidies", "clipId", "transcript", 10, {
    embeddingColumn: "audioVector",
    embeddings,
    outputTable: "matches",
  })
  .selectColumns(["clipId", "path", "transcript"])
  .log();
```

```ts
await table.hybridSearch("buttery pastry", "Dish", "Recipe", 10, {
  vectorSearch: false,
}).log();
```
