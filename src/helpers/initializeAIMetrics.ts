import type { ScheduleAIRequest } from "./runAIRequestPool.ts";
import type SimpleTable from "../class/SimpleTable.ts";

export type AIMetrics = Required<
  NonNullable<NonNullable<Parameters<SimpleTable["aiEmbeddings"]>[2]>["metrics"]>
>;

/** Fill omitted counters once per operation, preserving the caller's running totals. */
export function initializeAIMetrics(metrics: Partial<AIMetrics>): AIMetrics {
  return Object.assign(metrics, {
    totalRequests: metrics.totalRequests ?? 0,
    totalCacheHits: metrics.totalCacheHits ?? 0,
    totalRetries: metrics.totalRetries ?? 0,
    totalErrors: metrics.totalErrors ?? 0,
    totalFailures: metrics.totalFailures ?? 0,
    totalInputTokens: metrics.totalInputTokens ?? 0,
    totalOutputTokens: metrics.totalOutputTokens ?? 0,
    totalCost: metrics.totalCost ?? 0,
    totalUncachedCost: metrics.totalUncachedCost ?? 0,
    totalDurationMs: metrics.totalDurationMs ?? 0,
  });
}

/** Track one request outside a row pool. Only request failures count as AI errors. */
export async function runSingleAIRequest<T>(
  metrics: Partial<AIMetrics> | undefined,
  request: (options: { metrics?: AIMetrics; scheduleRequest?: ScheduleAIRequest }) => Promise<T>,
): Promise<T> {
  if (!metrics) return request({});
  const totals = initializeAIMetrics(metrics);
  // Other operations can update the same totals while this request is pending.
  let dispatched = false;
  const scheduleRequest: ScheduleAIRequest = (start) => {
    dispatched = true;
    return Promise.resolve(start());
  };
  try {
    return await request({ metrics: totals, scheduleRequest });
  } catch (error) {
    if (dispatched) {
      totals.totalErrors++;
      totals.totalFailures++;
    }
    throw error;
  }
}

/** Pace uncached calls and count only requests that actually start. */
export function aiRequestHooks(
  provider: "gemini" | "ollama",
  beforeRequest: (() => void | Promise<void>) | undefined,
  options: { metrics?: AIMetrics; scheduleRequest?: ScheduleAIRequest; isRetry?: boolean },
) {
  const { metrics, scheduleRequest, isRetry } = options;
  // Each SDA attempt gets fresh hooks. Gemini can send several HTTP requests
  // for one SDK call, so only count the first dispatch.
  let started = false;
  const recordStart = () => {
    if (!metrics || started) return;
    started = true;
    metrics.totalRequests++;
    if (isRetry) metrics.totalRetries++;
  };
  if (provider === "gemini" && scheduleRequest) {
    const schedule: ScheduleAIRequest = (send) =>
      scheduleRequest(() => {
        recordStart();
        return send();
      });
    return { beforeRequest, scheduleRequest: schedule };
  }
  if (!metrics && !scheduleRequest) return { beforeRequest };
  return {
    beforeRequest: async () => {
      if (beforeRequest) await beforeRequest();
      if (scheduleRequest) await scheduleRequest(recordStart);
      else recordStart();
    },
  };
}

/** Only successful results report usage, including the original usage of cache hits. */
export function recordAIUsage(
  metrics: AIMetrics,
  result: {
    fromCache: boolean;
    promptTokenCount: number | null;
    outputTokenCount?: number | null;
    estimatedCost?: number | null;
    durationMs: number | null;
  },
): void {
  const cost = result.estimatedCost ?? 0;
  if (result.fromCache) metrics.totalCacheHits++;
  else metrics.totalUncachedCost += cost;
  metrics.totalCost += cost;
  metrics.totalInputTokens += result.promptTokenCount ?? 0;
  metrics.totalOutputTokens += result.outputTokenCount ?? 0;
  metrics.totalDurationMs += result.durationMs ?? 0;
}
