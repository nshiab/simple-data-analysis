/** Starts a provider request when the next pacing slot is available. */
export type ScheduleAIRequest = <T>(start: () => T) => Promise<Awaited<T>>;

type PoolOptions = {
  metrics?: { totalErrors: number; totalFailures: number };
  retry?: number;
  retryCheck?: (error: unknown) => Promise<boolean> | boolean;
  minRequestIntervalMs?: number;
  logProgress?: boolean;
  /** Stops taking new tasks after a terminal failure and settles active work. */
  stopOnError?: boolean;
  /** Shares request pacing and progress across sequential transfer batches. */
  state?: { nextRequestStart: number; completed: number; total: number };
};

/** Runs indexed AI request tasks with bounded concurrency and retry handling. */
export default async function runAIRequestPool<T>(
  tasks: ((scheduleRequest: ScheduleAIRequest, isRetry: boolean) => Promise<T>)[],
  poolSize: number,
  options: PoolOptions = {},
): Promise<{
  results: (T | undefined)[];
  errors: unknown[];
}> {
  if (!Number.isSafeInteger(poolSize) || poolSize < 1) {
    throw new Error("poolSize must be a positive safe integer.");
  }
  const interval = options.minRequestIntervalMs ?? 0;
  if (!Number.isFinite(interval) || interval < 0) {
    throw new Error("minRequestIntervalMs must be finite and non-negative.");
  }

  const results: (T | undefined)[] = Array.from({ length: tasks.length }, () => undefined);
  const errors: unknown[] = Array.from({ length: tasks.length }, () => undefined);
  let nextIndex = 0;
  let failure: { error: unknown } | undefined;
  const pendingWaits = new Set<() => void>();
  const state = options.state ?? {
    nextRequestStart: 0,
    completed: 0,
    total: tasks.length,
  };

  // A cancelled pacing wait is distinct from a provider failure already in flight.
  const cancelled = new Error("AI request cancelled before dispatch.");
  const scheduleRequest = async <T>(start: () => T): Promise<Awaited<T>> => {
    while (true) {
      if (failure) throw cancelled;
      const wait = state.nextRequestStart - Date.now();
      if (wait <= 0) {
        try {
          return Promise.resolve(start());
        } finally {
          // Synchronous preparation can delay dispatch. Start the gap after
          // this call returns, while its response is still in flight.
          state.nextRequestStart = Date.now() + interval;
        }
      }
      await new Promise<void>((resolve) => {
        const finish = () => {
          clearTimeout(timer);
          pendingWaits.delete(finish);
          resolve();
        };
        const timer = setTimeout(finish, wait);
        pendingWaits.add(finish);
      });
      // Recheck after waking: delayed timers must not release a burst of requests.
    }
  };

  const recordCompletion = (failed: boolean) => {
    if (failed && options.metrics) options.metrics.totalFailures++;
    state.completed++;
    if (options.logProgress) {
      console.log(`Processed ${state.completed} of ${state.total} requests.`);
    }
  };

  const worker = async () => {
    try {
      while (!failure && nextIndex < tasks.length) {
        const index = nextIndex++;
        let retries = 0;
        let failed = false;

        while (true) {
          // An SDK retry can be cancelled after the first send of this SDA attempt.
          let dispatched = false;
          const scheduleAttempt: ScheduleAIRequest = (start) =>
            scheduleRequest(() => {
              dispatched = true;
              return start();
            });
          try {
            results[index] = await tasks[index](scheduleAttempt, retries > 0);
            break;
          } catch (error) {
            if (error === cancelled && !dispatched) {
              // Only a previous failed SDA attempt needs a final outcome.
              if (retries > 0) recordCompletion(true);
              return;
            }
            if (options.metrics) options.metrics.totalErrors++;
            const shouldRetry =
              !failure &&
              retries < (options.retry ?? 0) &&
              (options.retryCheck ? await options.retryCheck(error) : true);
            if (!shouldRetry || failure) {
              if (options.stopOnError) throw error;
              failed = true;
              errors[index] = error;
              break;
            }
            retries++;
          }
        }

        recordCompletion(failed);
      }
    } catch (error) {
      failure ??= { error };
      recordCompletion(true);
      for (const finish of pendingWaits) finish();
    }
  };

  await Promise.all(Array.from({ length: Math.min(poolSize, tasks.length) }, () => worker()));
  if (failure) throw failure.error;
  return { results, errors };
}
