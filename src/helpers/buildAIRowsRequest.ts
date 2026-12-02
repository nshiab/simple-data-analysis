import { array, object, string, toJSONSchema } from "zod";
import type { GenerationOptions } from "./aiOptions.ts";

type AIRow = { [key: string]: unknown };

type AIRowsRequestOptions = {
  generation?: GenerationOptions;
  extraInstructions?: string;
  hasAttachment?: boolean;
};

/** Builds the shared structured request used by SDA's row-processing methods. */
export default function buildAIRowsRequest(
  batch: AIRow[],
  columns: string[],
  newColumns: string[],
  prompt: string,
  options: AIRowsRequestOptions,
) {
  const schemaJson =
    options.generation?.schemaJson ??
    toJSONSchema(array(object(Object.fromEntries(newColumns.map((name) => [name, string()])))));
  const hasContext = columns.length > 0;
  const singleColumn = columns.length === 1 && !options.hasAttachment;
  const outputInstruction =
    batch.length === 1
      ? "Return a JSON array containing exactly one object."
      : `Return a JSON array containing exactly ${batch.length} objects, one per ${singleColumn ? "input value" : "input row"}, in the same order.`;
  const requiredSystemPrompt = options.hasAttachment
    ? `Use the attached file${hasContext ? " and the row context" : ""} to answer. ${outputInstruction}`
    : outputInstruction;
  const systemPrompt = options.generation?.systemPrompt
    ? `${options.generation.systemPrompt}\n\n${requiredSystemPrompt}`
    : requiredSystemPrompt;

  const promptSections = [prompt];
  if (hasContext) {
    const heading = options.hasAttachment
      ? "Row context:"
      : singleColumn
        ? `Here are the ${columns[0]} values as a JSON array:`
        : "Input rows:";
    const data = singleColumn
      ? batch.map((row) => row[columns[0]])
      : batch.map((row) => Object.fromEntries(columns.map((column) => [column, row[column]])));
    const json = JSON.stringify(
      data,
      (_key, value: unknown) => (typeof value === "bigint" ? value.toString() : value),
      2,
    );
    promptSections.push(`${heading}\n${json}`);
  }
  if (options.extraInstructions) promptSections.push(options.extraInstructions);

  return { prompt: promptSections.join("\n\n"), schemaJson, systemPrompt };
}
