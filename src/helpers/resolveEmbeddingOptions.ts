import type { EmbeddingOptions } from "./aiOptions.ts";
import resolveProvider from "./resolveProvider.ts";

/** Choose the same provider and Google backend for stored vectors and queries. */
export default function resolveEmbeddingOptions(embeddings: EmbeddingOptions = {}) {
  if (embeddings.provider === "ollama") return embeddings;
  if (embeddings.provider === "gemini") {
    // Explicit Gemini requests in SDA select the Developer API unless Vertex is enabled.
    return { ...embeddings, vertex: embeddings.vertex ?? false };
  }
  const provider =
    !process.env.AI_EMBEDDINGS_PROVIDER && process.env.OLLAMA
      ? "ollama"
      : resolveProvider("AI_EMBEDDINGS_PROVIDER", process.env);
  return { ...embeddings, provider };
}
