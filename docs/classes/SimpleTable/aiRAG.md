[**Simple Data Analysis v6.0.41**](../../index.md)

***

[Simple Data Analysis](../../globals.md) / [SimpleTable](../SimpleTable.md) / aiRAG

# Method: aiRAG()

> **aiRAG**(`query`, `idColumn`, `textColumn`, `nbResults`, `options`): `Promise`\<`string`\>

Defined in: [src/class/SimpleTable.ts:1260](https://github.com/nshiab/simple-data-analysis/blob/v6.0.41/src/class/SimpleTable.ts#L1260)

Performs Retrieval-Augmented Generation (RAG) using `hybridSearch` to retrieve relevant rows. By default, retrieval runs semantic vector search and BM25 full-text search in parallel and combines their results using Reciprocal Rank Fusion (RRF). Set `vectorSearch` or `bm25` to `false` to use a single search method. [`journalism-ai`](https://github.com/nshiab/journalism-ai) generates an answer using the retrieved identifiers and text.

Vector search embeds only the query. Set `embeddingColumn` to an existing vector column and use the same model that created it.
Use [hybridSearch()](hybridSearch.md) to retrieve the matching rows without generating an answer.

Query embeddings are cached in `.journalism-cache` by default. Set `embeddings.cache: false` to disable this cache.

**Generation caching**: model calls can be slow and costly, so original responses are cached in `.journalism-cache` by default. `generation.processResponse` reruns on every call, including cache hits, and its output is never cached. Keep it lightweight and optimize heavier processing, especially for large workloads. Set `generation.cache: false` to disable generation caching.

Remove `.journalism-cache` to clear cached requests. Remember to add it to your `.gitignore`.

Generation and embeddings are independently configurable.

Environment variables are named configuration values supplied to the running process. By default, generation reads `AI_PROVIDER` (`"gemini"` or `"ollama"`; defaults to `"gemini"`) and `AI_MODEL` (for example, `"gemini-3-flash-preview"` or `"gemma3:4b"`), while embeddings read `AI_EMBEDDINGS_PROVIDER` (`"gemini"` or `"ollama"`) and `AI_EMBEDDINGS_MODEL` (for example, `"gemini-embedding-2"` or `"nomic-embed-text"`). Gemini generation and embeddings also read either `AI_KEY` (for example, `"your-gemini-api-key"`) or both `AI_PROJECT` (for example, `"my-google-cloud-project"`) and `AI_LOCATION` (for example, `"global"`). When `AI_EMBEDDINGS_PROVIDER` is unset or empty, embeddings use Ollama if `OLLAMA` is nonempty and Gemini otherwise. Values passed through either option override its environment defaults.

For example, `generation.provider` can be `"gemini"` while `embeddings.provider` is `"ollama"`; the same mix can be selected through `AI_PROVIDER=gemini` and `AI_EMBEDDINGS_PROVIDER=ollama`.

The sampling temperature defaults to 0 for Gemini and Ollama. Gemini requests default to `"low"` thinking when both `generation.thinkingLevel` and `generation.thinkingBudget` are omitted. To override the thinking default, set either option to a value your model supports.

When BM25 search is enabled, its required full-text search index is created or reused automatically. Set `createIndex` to `true` to build an HNSW index for vector search using [duckdb-vss](https://github.com/duckdb/duckdb-vss). DuckDB can reuse an existing HNSW index even when returning vector scores. HNSW searches are approximate and can miss some of the closest matches.

## Parameters

### query

`string`

The question or query to answer using the retrieved context.

### idColumn

`string`

The name of the column containing unique identifiers for each row.

### textColumn

`string`

The name of the column containing the text content to search through and use as context.

### nbResults

`number`

The maximum number of retrieved rows to use as context for the AI.

### options

Configuration options for the RAG process.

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

The name of an optional BM25 score column in the intermediate search results.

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

#### generation?

(\{ systemPrompt?: string \| undefined; model?: string \| undefined; cache?: boolean \| undefined; processResponse?: ((response: unknown) =\> unknown) \| undefined; temperature?: number \| undefined; \} & (\{ ...; \} \| ... 2 more ... \| \{ ...; \})) \| undefined

Optional Gemini or Ollama generation configuration. Use `generation.files` to attach files to the final answer request. Set `generation.credentials` to a Vertex AI service-account JSON file path or an object with its `email` and `privateKey`. This selects Vertex AI and uses `generation.project` and `generation.location` or `AI_PROJECT` and `AI_LOCATION`. The option requires omitting `generation.apiKey` and leaving `generation.vertex` enabled or unspecified.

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

Accumulate usage for the query embedding and the answer. With `vectorSearch: false`, only the answer contributes.
Reuse this object across AI methods. Omitted counters start at zero.
Tokens, cost and duration include cached results. Only fresh results add to
`totalUncachedCost`. Ollama adds no API cost. Estimates can miss billable
attempts when the provider omits usage data or response processing fails.

**Example**

```ts
const metrics = {};
const answer = await table.aiRAG("Who approved it?", "id", "text", 5, { embeddingColumn: "vector", metrics });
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

#### stemmer?

`"arabic"` \| `"basque"` \| `"catalan"` \| `"danish"` \| `"dutch"` \| `"english"` \| `"finnish"` \| `"french"` \| `"german"` \| `"greek"` \| `"hindi"` \| `"hungarian"` \| `"indonesian"` \| `"irish"` \| `"italian"` \| `"lithuanian"` \| `"nepali"` \| `"norwegian"` \| `"porter"` \| `"portuguese"` \| `"romanian"` \| `"russian"` \| `"serbian"` \| `"spanish"` \| `"swedish"` \| `"tamil"` \| `"turkish"` \| `"none"`

The language stemmer to apply for BM25 word normalization. Supports multiple languages or "none" to disable stemming. Defaults to `'porter'`.

#### stopwords?

`string`

The stopword list for the BM25 full-text index. Use `"english"` (the default), `"none"`, or the name of a custom stopwords table.

#### stripAccents?

`boolean`

A boolean indicating whether to remove accents for the BM25 FTS index. Defaults to true.

#### vectorMinSimilarity?

`number`

A threshold between 0.0 and 1.0 to filter out vector search results that are not similar enough. For example, 0.7 ensures only results with a 70% similarity or higher are included in the final results. Defaults to `undefined` (no threshold).

#### vectorSearch?

`boolean`

If `true`, includes vector similarity search in the hybrid search. Defaults to `true`.

#### vectorSimilarityColumn?

`string`

The name of an optional vector similarity score column in the intermediate search results.

#### verbose?

`boolean`

Log embedding dimensions, usage, search timings and the generation result, including any thought summaries returned by the model. Defaults to `false`.

## Returns

`Promise`\<`string`\>

A promise that resolves to the AI's answer to the query based on the retrieved context.

## Examples

```ts
// Set these environment variables before running:
// AI_PROVIDER=gemini
// AI_MODEL=gemini-3-flash-preview
// AI_KEY=your-gemini-api-key
// AI_EMBEDDINGS_PROVIDER=ollama
// AI_EMBEDDINGS_MODEL=nomic-embed-text
// Load a dataset of recipes
const sdb = new SimpleDB();
const answer = await sdb
  .newTable("recipes")
  .loadData("recipes.parquet")
  .aiEmbeddings("Recipe", "vector", { concurrency: 5, logProgress: true })
  .aiRAG(
    "I want a buttery pastry for breakfast.",
    "Dish", // Column with unique IDs
    "Recipe", // Column with text to search
    10, // The 10 most relevant recipes passed to the LLM
    { embeddingColumn: "vector", verbose: true },
  );

console.log(answer);
// Example output: "I recommend croissants.
// They are a classic buttery pastry perfect for breakfast..."
```

```ts
// Search recipe vectors already created with nomic-embed-text.
const answer = await table.aiRAG(
  "I want a buttery pastry for breakfast.",
  "Dish",
  "Recipe",
  10,
  {
    embeddingColumn: "vector",
    generation: { provider: "ollama", model: "gemma3:4b" },
    embeddings: { provider: "ollama", model: "nomic-embed-text" },
  },
);
```

```ts
const answer = await table.aiRAG("What can I bake for breakfast?", "Dish", "Recipe", 5, {
  embeddingColumn: "vector",
  embeddings: { provider: "gemini", vertex: true, credentials: "./embedding-service-account.json" },
  generation: { credentials: "./generation-service-account.json" },
});
console.log(answer);
```

```ts
// Share usage totals across document embeddings, retrieval and the answer.
const metrics = {};
const answer = await documents
  .aiEmbeddings("text", "vector", { metrics })
  .aiRAG("Who approved the project?", "id", "text", 5, {
    embeddingColumn: "vector",
    metrics,
  });
console.log(answer);
console.table(metrics);
```
