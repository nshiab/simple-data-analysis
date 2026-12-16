import { getGeminiEmbedding, getOllamaEmbedding } from "@nshiab/journalism-ai";
import { type EmbeddingOptions, resolveEmbeddingOptions } from "./aiOptions.ts";
import type resolveAIFile from "./resolveAIFile.ts";

/** Dispatch a single file or text request and retain provider usage for callers. */
export default async function getEmbedding(
  input: string,
  options: {
    embeddings?: EmbeddingOptions;
    file?: ReturnType<typeof resolveAIFile>;
    beforeRequest?: () => Promise<void>;
  } = {},
) {
  const { provider, model, cache, verbose, beforeRequest, ...settings } = resolveEmbeddingOptions(
    options.embeddings,
  );
  const common = {
    model,
    cache,
    verbose,
    beforeRequest:
      options.beforeRequest === undefined
        ? beforeRequest
        : async () => {
            await beforeRequest?.();
            await options.beforeRequest?.();
          },
  };
  const file = options.file;
  if (provider === "ollama") {
    if (file?.type === "pdf" || file?.type === "video") {
      throw new Error(`Ollama does not support ${file.type} files for embeddings.`);
    }
    return getOllamaEmbedding(input, {
      ...common,
      ollama: settings.ollama,
      contextWindow: settings.contextWindow,
      file: file && { type: file.type },
    });
  }
  return getGeminiEmbedding(input, {
    ...common,
    file,
    apiKey: settings.apiKey,
    vertex: settings.vertex,
    credentials: settings.credentials,
    project: settings.project,
    location: settings.location,
  });
}
