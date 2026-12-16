import { fromJSONSchema } from "zod";
import { type AIMetrics, beforeAIRequest, recordAIUsage } from "./aiMetrics.ts";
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
      provider === "ollama" && scheduleRequest ? () => scheduleRequest(() => undefined) : undefined,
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

  if (logRowRequest) {
    const {
      prompt: _prompt,
      systemPrompt: _systemPrompt,
      thoughts: _thoughts,
      ...details
    } = result;
    console.dir(details, { depth: 3 });
  } else if (options.verbose) {
    if (options.includeThoughts) {
      console.log(result);
    } else {
      const { thoughts: _thoughts, ...resultWithoutThoughts } = result;
      console.log(resultWithoutThoughts);
    }
  }

  if (processResponse || schemaJson === undefined) return result.response as TResponse;
  const parsedResponse =
    provider === "ollama" ? parseOllamaStructuredResponse(result.response) : result.response;
  return fromJSONSchema(schemaJson as Parameters<typeof fromJSONSchema>[0]).parse(
    parsedResponse,
  ) as TResponse;
}
