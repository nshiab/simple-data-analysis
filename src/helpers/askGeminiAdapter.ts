import { z } from "zod";
import { askGemini } from "@nshiab/journalism-ai";
import type { AskGeminiOptions } from "./aiOptions.ts";
import type { ScheduleAIRequest } from "./runAIRequestPool.ts";

type GeminiAdapterOptions = {
  generation: AskGeminiOptions;
  systemPrompt?: string;
  schemaJson?: unknown;
  disableCache?: boolean;
  scheduleRequest?: ScheduleAIRequest;
};

/** Calls `askGemini` with SDA-owned prompt and cache overrides. */
export default function askGeminiAdapter(
  prompt: string,
  options: GeminiAdapterOptions,
): ReturnType<typeof askGemini> {
  return askGemini(prompt, {
    ...options.generation,
    geminiParameters:
      options.generation.geminiParameters === undefined
        ? undefined
        : z.record(z.string(), z.unknown()).parse(options.generation.geminiParameters),
    systemPrompt: options.systemPrompt,
    schemaJson: options.schemaJson,
    cache: options.disableCache ? false : options.generation.cache,
    scheduleRequest: options.scheduleRequest,
  });
}
