import { getGeminiEmbedding, getOllamaEmbedding } from "@nshiab/journalism-ai";
import { type EmbeddingOptions, resolveEmbeddingOptions } from "./aiOptions.ts";
import type SimpleTable from "../class/SimpleTable.ts";
import type resolveAIFile from "./resolveAIFile.ts";

type EmbeddingMetrics = Required<
  NonNullable<NonNullable<Parameters<SimpleTable["aiEmbeddings"]>[2]>["metrics"]>
>;

/** Fill omitted counters without resetting an accumulator shared across calls. */
export function initializeEmbeddingMetrics(metrics: Partial<EmbeddingMetrics>): EmbeddingMetrics {
  return Object.assign(metrics, {
    totalRows: metrics.totalRows ?? 0,
    totalRequests: metrics.totalRequests ?? 0,
    totalResponses: metrics.totalResponses ?? 0,
    totalCacheHits: metrics.totalCacheHits ?? 0,
    totalInputTokens: metrics.totalInputTokens ?? 0,
    totalCost: metrics.totalCost ?? 0,
    totalDurationMs: metrics.totalDurationMs ?? 0,
    missingInputTokens: metrics.missingInputTokens ?? 0,
    missingCost: metrics.missingCost ?? 0,
    missingDurationMs: metrics.missingDurationMs ?? 0,
  });
}

function recordUsage(
  metrics: EmbeddingMetrics,
  result: Awaited<ReturnType<typeof getGeminiEmbedding | typeof getOllamaEmbedding>>,
) {
  if (result.fromCache) {
    metrics.totalCacheHits++;
    return;
  }
  metrics.totalResponses++;
  if (result.promptTokenCount === null) metrics.missingInputTokens++;
  else metrics.totalInputTokens += result.promptTokenCount;
  if (result.durationMs === null) metrics.missingDurationMs++;
  else metrics.totalDurationMs += result.durationMs;
  if ("estimatedCost" in result) {
    if (result.estimatedCost === null) metrics.missingCost++;
    else metrics.totalCost += result.estimatedCost;
  }
}

/** Dispatch a single file or text request and retain provider usage for callers. */
export default async function getEmbedding(
  input: string,
  options: {
    embeddings?: EmbeddingOptions;
    metrics?: EmbeddingMetrics;
    file?: ReturnType<typeof resolveAIFile>;
    beforeRequest?: () => Promise<void>;
  } = {},
) {
  const { provider, model, cache, verbose, beforeRequest, ...settings } = resolveEmbeddingOptions(
    options.embeddings,
  );
  const { metrics } = options;
  const common = {
    model,
    cache,
    verbose,
    beforeRequest:
      !metrics && options.beforeRequest === undefined
        ? beforeRequest
        : async () => {
            await beforeRequest?.();
            await options.beforeRequest?.();
            if (metrics) metrics.totalRequests++;
          },
  };
  const file = options.file;
  let result;
  if (provider === "ollama") {
    if (file?.type === "pdf" || file?.type === "video") {
      throw new Error(`Ollama does not support ${file.type} files for embeddings.`);
    }
    result = await getOllamaEmbedding(input, {
      ...common,
      ollama: settings.ollama,
      contextWindow: settings.contextWindow,
      file: file && { type: file.type },
    });
  } else {
    result = await getGeminiEmbedding(input, {
      ...common,
      file,
      apiKey: settings.apiKey,
      vertex: settings.vertex,
      credentials: settings.credentials,
      project: settings.project,
      location: settings.location,
    });
  }
  if (metrics) recordUsage(metrics, result);
  return result;
}
