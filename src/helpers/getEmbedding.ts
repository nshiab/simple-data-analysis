import type { ScheduleAIRequest } from "./runAIRequestPool.ts";
import resolveEmbeddingOptions from "./resolveEmbeddingOptions.ts";
import { getGeminiEmbedding, getOllamaEmbedding } from "@nshiab/journalism-ai";
import { type EmbeddingOptions } from "./aiOptions.ts";
import type resolveAIFile from "./resolveAIFile.ts";
import { type AIMetrics, beforeAIRequest, recordAIUsage } from "./initializeAIMetrics.ts";
import aiResultMetadata from "./aiResultMetadata.ts";

/** Dispatch a single file or text request and retain provider usage for callers. */
export default async function getEmbedding(
  input: string,
  options: {
    embeddings?: EmbeddingOptions;
    verbose?: boolean;
    metrics?: AIMetrics;
    file?: ReturnType<typeof resolveAIFile>;
    scheduleRequest?: ScheduleAIRequest;
  } = {},
) {
  const { provider, model, cache, beforeRequest, ...settings } = resolveEmbeddingOptions(
    options.embeddings,
  );
  const { metrics } = options;
  const common = {
    model,
    cache,
    beforeRequest: beforeAIRequest(metrics, beforeRequest, options.scheduleRequest),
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
  if (metrics) recordAIUsage(metrics, result);
  if (options.verbose) {
    console.log({ ...aiResultMetadata(result), dimensions: result.embedding.length });
  }
  return result;
}
