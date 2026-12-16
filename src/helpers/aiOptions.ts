import type { askGemini, askOllama, getEmbeddingIdentity } from "@nshiab/journalism-ai";
import type SimpleTable from "../class/SimpleTable.ts";
import resolveProvider from "./resolveProvider.ts";
import resolveAIProvider, { type AIProvider } from "./resolveAIProvider.ts";

/** Canonical embedding identity returned by the installed provider library. */
export type EmbeddingIdentity = ReturnType<typeof getEmbeddingIdentity>;

/**
 * Gemini options with SDA's untyped SDK parameter passthrough.
 *
 * @example
 * ```ts
 * const options: AskGeminiOptions = { thinkingLevel: "low" };
 * ```
 */
export type AskGeminiOptions = Omit<
  NonNullable<Parameters<typeof askGemini>[1]>,
  "geminiParameters" | "scheduleRequest"
> & { geminiParameters?: unknown };

/**
 * Ollama options with SDA's untyped SDK parameter passthrough.
 *
 * @example
 * ```ts
 * const options: AskOllamaOptions = { thinkingLevel: true };
 * ```
 */
export type AskOllamaOptions = Omit<
  NonNullable<Parameters<typeof askOllama>[1]>,
  "ollamaParameters"
> & { ollamaParameters?: unknown };

/**
 * Exposes the options for Gemini generation.
 *
 * @example
 * ```ts
 * const generation: GeminiGenerationOptions = {
 *   provider: "gemini",
 *   model: "gemini-3-flash-preview",
 *   thinkingLevel: "low",
 * };
 * ```
 */
type GeminiGenerationOptions = AskGeminiOptions & {
  /** Selects Gemini or Vertex AI for generation. */
  provider?: "gemini" | undefined;
};

/**
 * Exposes the options for Ollama generation.
 *
 * @example
 * ```ts
 * const generation: OllamaGenerationOptions = {
 *   provider: "ollama",
 *   model: "gemma4:12b-mlx",
 *   thinkingLevel: true,
 * };
 * ```
 */
type OllamaGenerationOptions = AskOllamaOptions & {
  /** Selects Ollama for generation. */
  provider?: "ollama" | undefined;
  /** Google service-account credentials require Vertex AI. */
  credentials?: never;
};

/**
 * Provider-specific or environment-selected generation options.
 *
 * @example
 * ```ts
 * const generation: GenerationOptions = {
 *   provider: "ollama",
 *   model: "gemma4:12b-mlx",
 * };
 * ```
 */
export type GenerationOptions = GeminiGenerationOptions | OllamaGenerationOptions;

type WithoutSchemaJson<T> = T extends GenerationOptions ? Omit<T, "schemaJson"> : never;

/**
 * Generation options for methods whose output shape is owned by SDA.
 *
 * @example
 * ```ts
 * const generation: UnstructuredGenerationOptions = {
 *   provider: "gemini",
 *   model: "gemini-3-flash-preview",
 * };
 * ```
 */
export type UnstructuredGenerationOptions = WithoutSchemaJson<GenerationOptions>;

/**
 * Provider-specific or environment-selected embedding options.
 *
 * @example
 * ```ts
 * const embeddings: EmbeddingOptions = {
 *   provider: "ollama",
 *   model: "nomic-embed-text",
 * };
 * ```
 */
export type EmbeddingOptions = NonNullable<
  NonNullable<Parameters<SimpleTable["aiEmbeddings"]>[2]>["embeddings"]
> & { beforeRequest?: () => void | Promise<void> };

/** Choose the same provider and Google backend for stored vectors and queries. */
export function resolveEmbeddingOptions(embeddings: EmbeddingOptions = {}) {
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

/**
 * Mutable aggregate metrics populated by SDA generation methods.
 *
 * @example
 * ```ts
 * const metrics: AIRequestMetrics = {
 *   totalCost: 0,
 *   totalInputTokens: 0,
 *   totalOutputTokens: 0,
 *   totalRequests: 0,
 * };
 * ```
 */
export type AIRequestMetrics = {
  /** Estimated cumulative cost in US dollars when supplied by the provider. */
  totalCost: number;
  /** Cumulative number of input tokens. */
  totalInputTokens: number;
  /** Cumulative number of output tokens. */
  totalOutputTokens: number;
  /** Number of generation responses included in the totals. */
  totalRequests: number;
};

const preservedOptionReferences = new Set(["metrics", "ollama", "times"]);

function cloneAIOptionValue(
  value: unknown,
  key: string | undefined,
  seen: WeakMap<object, unknown>,
): unknown {
  if (key !== undefined && preservedOptionReferences.has(key)) {
    return value;
  }
  if (Array.isArray(value)) {
    const existing = seen.get(value);
    if (existing !== undefined) {
      return existing;
    }
    const clone: unknown[] = [];
    seen.set(value, clone);
    for (const item of value) {
      clone.push(cloneAIOptionValue(item, undefined, seen));
    }
    return clone;
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return value;
  }
  const existing = seen.get(value);
  if (existing !== undefined) {
    return existing;
  }
  const clone: { [key: string]: unknown } = {};
  seen.set(value, clone);
  for (const [childKey, childValue] of Object.entries(value)) {
    clone[childKey] = cloneAIOptionValue(childValue, childKey, seen);
  }
  return clone;
}

/**
 * Captures mutable AI configuration for deferred execution.
 * Plain objects and arrays are copied recursively. Provider clients and the
 * documented `metrics` and `times` accumulator objects retain their identity.
 *
 * @param options AI method options to capture.
 * @returns A snapshot safe to close over from a queued operation.
 * @internal
 */
export function snapshotAIOptions<T extends object>(options: T): T {
  return cloneAIOptionValue(options, undefined, new WeakMap()) as T;
}

/** Resolves the provider, treating explicit service-account credentials as Vertex AI. */
export function resolveGenerationProvider(generation?: GenerationOptions): AIProvider {
  const provider = generation?.provider;
  if (generation?.credentials !== undefined) {
    if (provider === "ollama") {
      throw new Error("Vertex AI credentials cannot be used with Ollama.");
    }
    return "gemini";
  }
  return provider ?? resolveAIProvider();
}

/** Removes SDA's provider discriminator before calling journalism-ai. */
export function withoutProvider<T extends { provider?: string }>(options: T): Omit<T, "provider"> {
  const { provider: _provider, ...providerOptions } = options;
  return providerOptions;
}
