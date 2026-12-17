import { fromJSONSchema } from "zod";
import { isRemoteAIFile } from "./resolveAIFile.ts";
import aiResultMetadata from "./aiResultMetadata.ts";
import { type AIMetrics, beforeAIRequest, recordAIUsage } from "./initializeAIMetrics.ts";
import {
  type AIRequestMetrics,
  type AskGeminiOptions,
  type AskOllamaOptions,
  type GenerationOptions,
  resolveGenerationProvider,
  withoutProvider,
} from "./aiOptions.ts";
import askGeminiAdapter from "./askGeminiAdapter.ts";
import askOllamaAdapter, { parseOllamaStructuredResponse } from "./askOllamaAdapter.ts";
import type { ScheduleAIRequest } from "./runAIRequestPool.ts";
export {
  normalizeOllamaStructuredText,
  parseOllamaStructuredResponse,
} from "./askOllamaAdapter.ts";

// Remote attachment URLs can contain credentials and signed query parameters.
function loggedFilePath(path: string) {
  if (!isRemoteAIFile(path)) return path;
  const url = URL.parse(path);
  if (!url) return "[remote file]";
  url.username = "";
  url.password = "";
  url.hash = "";
  const videoId = url.hostname === "www.youtube.com" ? url.searchParams.get("v") : null;
  url.search = "";
  if (videoId) url.searchParams.set("v", videoId);
  return url.href;
}

type AskAIOptions<TResponse = unknown> = {
  generation?: GenerationOptions;
  systemPrompt?: string;
  schemaJson?: unknown;
  verbose?: boolean | "row";
  includeThoughts?: boolean;
  metrics?: AIMetrics;
  ragMetrics?: AIRequestMetrics;
  processResponse?: (response: unknown) => TResponse | Promise<TResponse>;
  scheduleRequest?: ScheduleAIRequest;
};

export default async function askAI<TResponse = unknown>(
  prompt: string,
  options: AskAIOptions<TResponse> = {},
): Promise<TResponse> {
  const provider = resolveGenerationProvider(options.generation);
  const generationOptions = options.generation ? withoutProvider(options.generation) : {};
  const schemaJson = options.schemaJson ?? generationOptions.schemaJson;
  const systemPrompt = options.systemPrompt ?? generationOptions.systemPrompt;
  const promptWithSchema =
    provider === "ollama" && schemaJson !== undefined
      ? `${prompt}\n\nReturn JSON matching this schema exactly:\n${JSON.stringify(schemaJson)}`
      : prompt;
  const logRowRequest = options.verbose === "row";
  if (logRowRequest) {
    console.log(`\nPrompt:\n${promptWithSchema}\n\nSystem prompt:\n${systemPrompt ?? ""}`);
  }

  const { metrics, processResponse, scheduleRequest } = options;
  const processGeneration = generationOptions.processResponse;
  // Validate the whole batch before Journalism AI saves the original answer.
  const generation = {
    ...generationOptions,
    cache:
      processResponse && options.generation?.credentials !== undefined
        ? false
        : generationOptions.cache,
    processResponse:
      processResponse && processGeneration
        ? async (response: unknown) => processResponse(await processGeneration(response))
        : (processResponse ?? processGeneration),
    // Gemini paces the actual HTTP sends after authentication, including SDK retries.
    beforeRequest: beforeAIRequest(
      metrics,
      generationOptions.beforeRequest,
      provider === "ollama" ? scheduleRequest : undefined,
    ),
  };
  const result =
    provider === "ollama"
      ? await askOllamaAdapter(prompt, {
          generation: generation as AskOllamaOptions,
          systemPrompt,
          schemaJson,
          deferValidation: processResponse !== undefined,
        })
      : await askGeminiAdapter(prompt, {
          generation: generation as AskGeminiOptions,
          systemPrompt,
          schemaJson,
          scheduleRequest,
        });

  if (metrics) recordAIUsage(metrics, result);
  const { ragMetrics } = options;
  if (ragMetrics) {
    ragMetrics.totalCost += "estimatedCost" in result ? (result.estimatedCost ?? 0) : 0;
    ragMetrics.totalInputTokens += result.promptTokenCount;
    ragMetrics.totalOutputTokens += result.outputTokenCount;
    ragMetrics.totalRequests++;
  }

  if (options.verbose) {
    const details = {
      ...aiResultMetadata(result),
      response: result.response,
      files: result.files.map((file) => {
        const attachment = { path: loggedFilePath(file.path), type: file.type };
        if (file.type !== "video" || !file.videoMetadata) return attachment;
        const { startOffset, endOffset, fps } = file.videoMetadata;
        return { ...attachment, videoMetadata: { startOffset, endOffset, fps } };
      }),
      tokensPerSecond: result.tokensPerSecond,
      thinkingLevel: result.thinkingLevel,
      ...("thoughtsTokenCount" in result
        ? {
            thoughtsTokenCount: result.thoughtsTokenCount,
            webSearch: result.webSearch,
            safetyEnabled: result.safetyEnabled,
          }
        : { contextWindow: result.contextWindow, temperature: result.temperature }),
    };
    if (logRowRequest) {
      console.dir(details, { depth: 3 });
    } else {
      console.log({
        ...details,
        prompt: result.prompt,
        systemPrompt: result.systemPrompt,
        ...(options.includeThoughts && { thoughts: result.thoughts }),
      });
    }
  }

  if (processResponse || schemaJson === undefined) return result.response as TResponse;
  const parsedResponse =
    provider === "ollama" ? parseOllamaStructuredResponse(result.response) : result.response;
  return fromJSONSchema(schemaJson as Parameters<typeof fromJSONSchema>[0]).parse(
    parsedResponse,
  ) as TResponse;
}
