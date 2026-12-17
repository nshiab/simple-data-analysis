/** Select usage fields for verbose logs without exposing request options or vectors. */
export default function aiResultMetadata(result: {
  model: string;
  fromCache: boolean;
  durationMs: number | null;
  cacheDurationMs?: number | null;
  promptTokenCount: number | null;
  outputTokenCount?: number | null;
  totalTokens: number | null;
  estimatedCost?: number | null;
}) {
  const {
    model,
    fromCache,
    durationMs,
    cacheDurationMs,
    promptTokenCount,
    outputTokenCount,
    totalTokens,
    estimatedCost,
  } = result;
  return {
    model,
    fromCache,
    ...(fromCache ? { originalDurationMs: durationMs } : { durationMs }),
    ...(cacheDurationMs !== undefined && { cacheDurationMs }),
    promptTokenCount,
    ...(outputTokenCount !== undefined && { outputTokenCount }),
    totalTokens,
    ...(estimatedCost !== undefined &&
      (fromCache ? { originalEstimatedCost: estimatedCost } : { estimatedCost })),
  };
}
