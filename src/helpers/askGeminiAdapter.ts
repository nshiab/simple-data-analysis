import { z } from "zod";
import { askGemini } from "@nshiab/journalism-ai";
import type { AskGeminiOptions } from "./aiOptions.ts";
import type { ScheduleAIRequest } from "./runAIRequestPool.ts";

type GeminiAdapterOptions = {
  generation: AskGeminiOptions;
  systemPrompt?: string;
  schemaJson?: unknown;
  scheduleRequest?: ScheduleAIRequest;
};

/** Calls `askGemini` with SDA’s prompt and HTTP pacing. */
export default function askGeminiAdapter(
  prompt: string,
  options: GeminiAdapterOptions,
): ReturnType<typeof askGemini> {
  // Explicit Vertex mode otherwise only reads the Google SDK's environment variables.
  const { vertex, apiKey, project, location } = options.generation;
  return askGemini(prompt, {
    ...options.generation,
    ...(vertex &&
      !apiKey && {
        project: project ?? process.env.AI_PROJECT,
        location: location ?? process.env.AI_LOCATION,
      }),
    geminiParameters:
      options.generation.geminiParameters === undefined
        ? undefined
        : z.record(z.string(), z.unknown()).parse(options.generation.geminiParameters),
    systemPrompt: options.systemPrompt,
    schemaJson: options.schemaJson,
    scheduleRequest: options.scheduleRequest,
  });
}
