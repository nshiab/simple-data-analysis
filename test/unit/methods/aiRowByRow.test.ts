import { test, expect, vi } from "vite-plus/test";
import createAIEnrichmentFixture from "../helpers/createAIEnrichmentFixture.ts";
import { FakeOllamaEmbeddingClient } from "../helpers/fakeEmbeddingClients.ts";
import { assert, assertRejects } from "../../helpers/assertions.ts";
import fs, { existsSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import delayVertexAuthentication from "../helpers/delayVertexAuthentication.ts";
import { Ollama } from "ollama";
import type { GenerationOptions } from "../../../src/helpers/aiOptions.ts";
import SimpleDB from "../../../src/class/SimpleDB.ts";
import { z } from "zod";

type Place = {
  country: string;
  continent: string;
  population: number;
};

const places: Record<string, Place> = {
  Marrakech: { country: "Morocco", continent: "Africa", population: 929_987 },
  Kyoto: { country: "Japan", continent: "Asia", population: 1_463_723 },
  Auckland: {
    country: "New Zealand",
    continent: "Oceania",
    population: 1_478_800,
  },
  Paris: { country: "France", continent: "Europe", population: 2_102_650 },
};

type ProviderFixture = {
  generation: GenerationOptions;
  requestCount: () => number;
  run: <T>(callback: () => Promise<T>) => Promise<T>;
};

type OllamaChatResponse = {
  message: { role: "assistant"; content: string };
  prompt_eval_count: number;
  eval_count: number;
};

function extractValues(prompt: string): string[] {
  const marker = "values as a JSON array:\n";
  const start = prompt.indexOf(marker);
  if (start < 0) {
    throw new Error("The row-processing prompt did not contain input values.");
  }
  const jsonStart = start + marker.length;
  const jsonEnd = prompt.indexOf("\n\n", jsonStart);
  return JSON.parse(prompt.slice(jsonStart, jsonEnd < 0 ? undefined : jsonEnd)) as string[];
}

function responseForPrompt(prompt: string): Record<string, unknown>[] {
  const includeContinent = prompt.includes("continent");
  const includePopulation = prompt.includes("population");
  return extractValues(prompt).map((city) => {
    const place = places[city];
    return {
      country: place.country,
      ...(includeContinent ? { continent: place.continent } : {}),
      ...(includePopulation ? { population: place.population } : {}),
    };
  });
}

function createGeminiFixture(): ProviderFixture {
  let requests = 0;
  return {
    generation: {
      provider: "gemini",
      model: "fake-gemini-generation",
      apiKey: "fake-key",
    },
    requestCount: () => requests,
    run: async <T>(callback: () => Promise<T>): Promise<T> => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = (
        _input: string | URL | Request,
        init?: RequestInit,
      ): Promise<Response> => {
        requests++;
        const body = JSON.parse(typeof init?.body === "string" ? init.body : "{}") as {
          contents: { parts: { text: string }[] }[];
        };
        const prompt = body.contents.at(-1)?.parts.at(0)?.text ?? "";
        return Promise.resolve(
          new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      { thought: true, text: "private thoughts" },
                      { text: JSON.stringify(responseForPrompt(prompt)) },
                    ],
                  },
                },
              ],
              usageMetadata: {
                promptTokenCount: 1,
                candidatesTokenCount: 1,
                totalTokenCount: 2,
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      };
      try {
        return await callback();
      } finally {
        globalThis.fetch = originalFetch;
      }
    },
  };
}

function createOllamaFixture(): ProviderFixture {
  let requests = 0;
  const client = new Ollama({ host: "http://unused.local:11434" });
  Object.defineProperty(client, "chat", {
    configurable: true,
    writable: true,
    value: (request: { messages: { content: string }[] }) => {
      requests++;
      const prompt = request.messages.at(-1)?.content ?? "";
      return Promise.resolve({
        message: {
          role: "assistant",
          content: JSON.stringify(responseForPrompt(prompt)),
          thinking: "private thoughts",
        },
        prompt_eval_count: 1,
        eval_count: 1,
      });
    },
  });
  return {
    generation: {
      provider: "ollama",
      model: "fake-ollama-generation",
      ollama: client,
    },
    requestCount: () => requests,
    run: <T>(callback: () => Promise<T>) => callback(),
  };
}

type GeminiRequestPart = {
  text?: string;
  fileData?: { fileUri: string; mimeType?: string };
  inlineData?: { data: string; mimeType: string };
};

function mockGeminiResponse(
  respond: (parts: GeminiRequestPart[], schema: unknown) => unknown,
  usageMetadata?: { promptTokenCount: number; candidatesTokenCount: number },
) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = (await new Request(input, init).json()) as {
      contents: { parts: GeminiRequestPart[] }[];
      generationConfig: { responseJsonSchema: unknown };
    };
    const response = respond(
      request.contents[0].parts,
      request.generationConfig.responseJsonSchema,
    );
    return Response.json({
      candidates: [{ content: { parts: [{ text: JSON.stringify(response) }] } }],
      usageMetadata,
    });
  });
}

const fileGeneration = {
  provider: "gemini",
  model: "fake-gemini-attachments",
  apiKey: "fake-key",
} as const;

function createOllamaClient(
  respond: (prompt: string) => OllamaChatResponse | Promise<OllamaChatResponse>,
): Ollama {
  const client = new Ollama({ host: "http://unused.local:11434" });
  Object.defineProperty(client, "chat", {
    configurable: true,
    writable: true,
    value: (request: { messages: { content: string }[] }) =>
      respond(request.messages.at(-1)?.content ?? ""),
  });
  return client;
}

function ollamaResponse(content: unknown): OllamaChatResponse {
  return {
    message: {
      role: "assistant",
      content: JSON.stringify(content),
    },
    prompt_eval_count: 1,
    eval_count: 1,
  };
}

function registerRowProcessingContract(
  provider: string,
  createFixture: () => ProviderFixture,
): void {
  test(`aiRowByRow shared batching contract (${provider})`, async () => {
    const fixture = createFixture();
    await fixture.run(async () => {
      const sdb = new SimpleDB();
      const table = sdb.newTable(`row_contract_${provider}`);
      table.loadArray([
        { city: "Marrakech" },
        { city: "Kyoto" },
        { city: "Auckland" },
        { city: "Paris" },
      ]);
      const metrics = {
        totalCost: 0,
        totalInputTokens: 0,
        totalOutputTokens: 0,
        totalRequests: 0,
      };

      const returned = table
        .aiRowByRow("city", "country", "Give me the country of the city.", {
          generation: { ...fixture.generation, cache: false },
          batchSize: 2,
          concurrency: 2,
          metrics,
        })
        .filter("country IS NOT NULL");

      expect(returned).toEqual(table);
      expect(fixture.requestCount()).toEqual(0);
      expect(await returned.getData()).toEqual([
        { city: "Marrakech", country: "Morocco" },
        { city: "Kyoto", country: "Japan" },
        { city: "Auckland", country: "New Zealand" },
        { city: "Paris", country: "France" },
      ]);
      expect(fixture.requestCount()).toEqual(2);
      expect(metrics.totalRequests).toEqual(2);
      await sdb.close();
    });
  });

  test(`aiRowByRow logs progress independently of verbose batch results (${provider})`, async () => {
    const fixture = createFixture();
    await fixture.run(async () => {
      const sdb = new SimpleDB();
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      try {
        const prompt = "Identify each city's country.";
        const progress = [["Processed 1 of 2 requests."], ["Processed 2 of 2 requests."]];
        let originalDuration: unknown;
        // Keep the prompts identical so changing either flag must reuse both cached batches.
        for (const flags of [
          { verbose: true },
          {},
          { logProgress: true },
          { verbose: true, logProgress: true },
        ]) {
          log.mockClear();
          const cached = fixture.requestCount() > 0;
          const metrics = {};
          const result = await sdb
            .newTable()
            .loadArray([{ city: "Kyoto" }, { city: "Paris" }, { city: "Auckland" }])
            .aiRowByRow("city", "country", prompt, {
              generation: fixture.generation,
              batchSize: 2,
              metrics,
              ...flags,
            })
            .getValues("country");
          expect(result).toEqual(["Japan", "France", "New Zealand"]);
          expect(fixture.requestCount()).toBe(2);
          expect(metrics).toMatchObject({
            totalRequests: cached ? 0 : 2,
            totalCacheHits: cached ? 2 : 0,
          });

          const expectedProgress = flags.logProgress ? progress : [];
          expect(log.mock.calls.filter(([message]) => typeof message === "string")).toEqual(
            expectedProgress,
          );
          const results = log.mock.calls.filter(([value]) => typeof value === "object");
          expect(results).toHaveLength(flags.verbose ? 2 : 0);
          if (!flags.verbose) continue;
          expect(results[0][0]).toMatchObject({
            model: fixture.generation.model,
            response: [{ country: "Japan" }, { country: "France" }],
            thoughts: "private thoughts",
            fromCache: cached,
            promptTokenCount: 1,
            outputTokenCount: 1,
            totalTokens: 2,
          });
          const details = results[0][0] as Record<string, unknown>;
          if (!cached) originalDuration = details.durationMs;
          expect(details.durationMs).toEqual(expect.any(Number));
          expect(details.durationMs).toBe(originalDuration);
          expect(details.cacheDurationMs).toEqual(cached ? expect.any(Number) : null);
          expect(JSON.stringify(log.mock.calls)).not.toContain("fake-key");
        }
      } finally {
        log.mockRestore();
        await sdb.close();
      }
    });
  });

  test(`aiRowByRow shared cache contract (${provider})`, async () => {
    if (existsSync("./.journalism-cache")) {
      rmSync("./.journalism-cache", { recursive: true });
    }
    try {
      const fixture = createFixture();
      await fixture.run(async () => {
        const metrics = {};
        for (const tableName of ["first", "second"]) {
          const sdb = new SimpleDB();
          const table = sdb.newTable(`row_cache_${provider}_${tableName}`);
          table.loadArray([{ city: "Marrakech" }, { city: "Kyoto" }]);
          const start = performance.now();
          await table
            .aiRowByRow("city", "country", "Give me the country of the city.", {
              generation: { ...fixture.generation },
              batchSize: 1,
              metrics: tableName === "second" ? metrics : undefined,
              rateLimitPerMinute: tableName === "second" ? 120 : undefined,
            })
            .run();
          if (tableName === "second") {
            const duration = performance.now() - start;
            assert(
              duration < 250,
              `Cached requests took ${duration}ms and appear to have been rate-limited.`,
            );
          }
          expect(await table.getValues("country")).toEqual(["Morocco", "Japan"]);
          await sdb.close();
        }
        expect(fixture.requestCount()).toEqual(2);
        expect(metrics).toMatchObject({ totalRequests: 0, totalCacheHits: 2 });
      });
    } finally {
      if (existsSync("./.journalism-cache")) {
        rmSync("./.journalism-cache", { recursive: true });
      }
    }
  });

  test(`aiRowByRow processes async responses and revalidates cache (${provider})`, async () => {
    const fixture = createFixture();
    await fixture.run(async () => {
      const sdb = new SimpleDB();
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      let callbacks = 0;
      let rejectCached = true;
      const rawCountries: string[] = [];
      const metrics = {};
      try {
        for (const suffix of ["first", "second", "recovered"]) {
          const table = sdb.newTable(`processed_${suffix}`);
          await table
            .loadArray([{ city: "Marrakech" }, { city: "Kyoto" }])
            .aiRowByRow("city", "country", "Return the country for response processing.", {
              generation: fixture.generation,
              batchSize: 2,
              metrics,
              retry: 1,
              logProgress: true,
              retryCheck: (error) => error instanceof Error && error.message === "Retry processing",
              processResponse: async (response) => {
                await Promise.resolve();
                callbacks++;
                const row = z.object({ country: z.string() }).parse(response);
                rawCountries.push(row.country);
                if (suffix === "recovered" && rejectCached && row.country === "Japan") {
                  rejectCached = false;
                  throw new Error("Retry processing");
                }
                response.country = `${row.country}:${suffix}`;
                return response;
              },
            })
            .run();
          expect(await table.getValues("country")).toEqual([
            `Morocco:${suffix}`,
            `Japan:${suffix}`,
          ]);
          expect(fixture.requestCount()).toBe(suffix === "recovered" ? 2 : 1);
        }
        expect(log.mock.calls).toEqual(Array(3).fill(["Processed 1 of 1 requests."]));
        expect(callbacks).toBe(8);
        expect(rawCountries).toEqual(Array(4).fill(["Morocco", "Japan"]).flat());
        expect(metrics).toMatchObject({
          totalRequests: 2,
          totalCacheHits: 1,
          totalRetries: 1,
          totalErrors: 1,
          totalFailures: 0,
          totalInputTokens: 3,
          totalOutputTokens: 3,
        });
      } finally {
        log.mockRestore();
        await sdb.close();
      }
    });
  });

  test(`aiRowByRow stores async processing failures after retries (${provider})`, async () => {
    const fixture = createFixture();
    await fixture.run(async () => {
      const sdb = new SimpleDB();
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      let callbacks = 0;
      const metrics = {};
      try {
        const table = sdb.newTable("processing_errors");
        await table
          .loadArray([{ city: "Kyoto" }, { city: "Paris" }])
          .aiRowByRow("city", "country", "Return the country for rejected processing.", {
            generation: fixture.generation,
            batchSize: 2,
            metrics,
            retry: 1,
            logProgress: true,
            errorColumn: "error",
            processResponse: async () => {
              await Promise.resolve();
              callbacks++;
              throw new Error("Rejected response");
            },
          })
          .run();
        expect(log.mock.calls).toEqual([["Processed 1 of 1 requests."]]);
        expect(callbacks).toBe(2);
        expect(fixture.requestCount()).toBe(2);
        expect(metrics).toEqual({
          totalRequests: 2,
          totalCacheHits: 0,
          totalRetries: 1,
          totalErrors: 2,
          totalFailures: 1,
          totalInputTokens: 0,
          totalOutputTokens: 0,
          totalDurationMs: 0,
          totalCost: 0,
          totalUncachedCost: 0,
        });
        expect(await table.getData()).toEqual([
          { city: "Kyoto", country: null, error: "Rejected response" },
          { city: "Paris", country: null, error: "Rejected response" },
        ]);
      } finally {
        log.mockRestore();
        await sdb.close();
      }
    });
  });

  test(`aiRowByRow shared multiple-column contract (${provider})`, async () => {
    const fixture = createFixture();
    await fixture.run(async () => {
      const sdb = new SimpleDB();
      const table = sdb.newTable(`row_columns_${provider}`);
      table.loadArray([{ city: "Marrakech" }, { city: "Kyoto" }]);

      await table
        .aiRowByRow(
          "city",
          ["country", "continent"],
          "Give me the country and continent of the city.",
          { generation: fixture.generation, batchSize: 2 },
        )
        .run();

      expect(await table.getData()).toEqual([
        { city: "Marrakech", country: "Morocco", continent: "Africa" },
        { city: "Kyoto", country: "Japan", continent: "Asia" },
      ]);
      await sdb.close();
    });
  });

  test(`aiRowByRow shared custom-schema contract (${provider})`, async () => {
    const fixture = createFixture();
    await fixture.run(async () => {
      const sdb = new SimpleDB();
      const table = sdb.newTable(`row_schema_${provider}`);
      table.loadArray([{ city: "Marrakech" }, { city: "Kyoto" }]);
      const schemaJson = z.toJSONSchema(
        z.array(
          z.object({
            country: z.string(),
            population: z.number(),
          }),
        ),
      );

      await table
        .aiRowByRow(
          "city",
          ["country", "population"],
          "Give me the country and population of the city.",
          {
            generation: { ...fixture.generation, schemaJson },
            batchSize: 2,
          },
        )
        .run();

      expect(await table.getData()).toEqual([
        { city: "Marrakech", country: "Morocco", population: 929_987 },
        { city: "Kyoto", country: "Japan", population: 1_463_723 },
      ]);
      await sdb.close();
    });
  });
}

registerRowProcessingContract("gemini", createGeminiFixture);
registerRowProcessingContract("ollama", createOllamaFixture);

test("aiRowByRow includes cached batch usage and separates fresh Gemini costs", async () => {
  const metrics = { totalUncachedCost: 0 };
  const fetch = mockGeminiResponse(
    () => {
      vi.setSystemTime(Date.now() + 10);
      return [{ country: "Japan" }, { country: "France" }];
    },
    { promptTokenCount: 7, candidatesTokenCount: 3 },
  );
  const sdb = new SimpleDB();
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const table = sdb.newTable().loadArray([{ city: "Kyoto" }, { city: "Paris" }]);
    const generate = (cache: boolean) =>
      table
        .aiRowByRow("city", "country", "Which country?", {
          generation: { ...fileGeneration, model: "gemini-3-flash", cache },
          batchSize: 2,
          metrics,
        })
        .run();
    await generate(true);
    const cost = metrics.totalUncachedCost;
    expect(cost).toBeGreaterThan(0);
    table.removeColumns("country");
    await generate(true);
    expect(fetch).toHaveBeenCalledOnce();
    expect(metrics).toEqual({
      totalRequests: 1,
      totalCacheHits: 1,
      totalRetries: 0,
      totalErrors: 0,
      totalFailures: 0,
      totalInputTokens: 14,
      totalOutputTokens: 6,
      totalDurationMs: 20,
      totalCost: 2 * cost,
      totalUncachedCost: cost,
    });
    table.removeColumns("country");
    await generate(false);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(metrics).toMatchObject({
      totalRequests: 2,
      totalCost: 3 * cost,
      totalUncachedCost: 2 * cost,
    });
  } finally {
    vi.useRealTimers();
    fetch.mockRestore();
    await sdb.close();
  }
});

test("aiRowByRow skips both dispatch and metrics on a table cache hit", async () => {
  const fixture = createOllamaFixture();
  for (const cached of [false, true]) {
    const sdb = new SimpleDB();
    const metrics = {};
    try {
      const table = sdb.newTable("cached_rows");
      await table.cache(async () => {
        await table
          .loadArray([{ city: "Kyoto" }])
          .aiRowByRow("city", "country", "Which country?", {
            generation: { ...fixture.generation, cache: false },
            metrics,
          })
          .run();
      });
      expect(await table.getValues("country")).toEqual(["Japan"]);
      expect(fixture.requestCount()).toBe(1);
      if (cached) expect(metrics).toEqual({});
      else expect(metrics).toMatchObject({ totalRequests: 1 });
    } finally {
      await sdb.close();
    }
  }
});

test("aiRowByRow retries malformed batches and lets callbacks repair Ollama columns", async () => {
  const metrics = {};
  let attempts = 0;
  const client = createOllamaClient(() => {
    if (++attempts === 1) return ollamaResponse([{ country: "Japan" }]);
    const response = ollamaResponse([{ country: "Japan" }, { raw: "France" }]);
    response.message.content = `\`\`\`json\n${response.message.content}\n\`\`\``;
    return response;
  });
  const repair = vi.fn((row: Record<string, unknown>) => ({ country: row.country ?? row.raw }));
  const sdb = new SimpleDB();
  try {
    const table = sdb.newTable().loadArray([{ city: "Kyoto" }, { city: "Paris" }]);
    const generate = () =>
      table
        .aiRowByRow("city", "country", "Which country?", {
          generation: { provider: "ollama", model: "batch-repair", ollama: client },
          batchSize: 2,
          retry: 1,
          processResponse: repair,
          metrics,
        })
        .getValues("country");
    expect(await generate()).toEqual(["Japan", "France"]);
    table.removeColumns("country");
    expect(await generate()).toEqual(["Japan", "France"]);
    expect(attempts).toBe(2);
    expect(repair).toHaveBeenCalledTimes(4);
    expect(metrics).toMatchObject({
      totalRequests: 2,
      totalCacheHits: 1,
      totalRetries: 1,
      totalErrors: 1,
      totalFailures: 0,
    });
  } finally {
    await sdb.close();
  }
});

test("aiRowByRow infers each file independently and limits clip settings to videos", async () => {
  const videoMetadata = { startOffset: "0s", endOffset: "5s", fps: 0.5 };
  const rows = [
    { path: "gs://example/report.PDF", title: "Report" },
    { path: "gs://example/unknown", title: "Unknown" },
    { path: "https://example.org/clip.MP4?ref=x.jpg", title: "Clip" },
    { path: "https://example.org/photo.JPG#detail", title: "Photo" },
    { path: "gs://example/interview.mp3", title: "Interview" },
  ];
  const fetch = mockGeminiResponse((parts) => {
    const attachment = parts[1];
    const row = rows.find(({ path }) => attachment.fileData?.fileUri === path);
    if (!row) throw new Error("Missing row attachment");
    expect(parts[0].text).toContain(row.title);
    expect(parts[0].text).not.toContain(row.path);
    if (row.title === "Clip") {
      expect(attachment).toHaveProperty("videoMetadata", videoMetadata);
    } else {
      expect(attachment).not.toHaveProperty("videoMetadata");
    }
    return [{ label: attachment.fileData?.mimeType }];
  });
  const sdb = new SimpleDB();
  try {
    const table = sdb
      .newTable()
      .loadArray(rows)
      .aiRowByRow(["path", "title"], "label", "Identify each type.", {
        file: { column: "path", videoMetadata },
        generation: { ...fileGeneration, vertex: true, cache: false },
        concurrency: 2,
        errorColumn: "error",
      });
    const results = await table.getData();
    expect(results.map((row) => row.label)).toEqual([
      "application/pdf",
      null,
      "video/mp4",
      "image/jpeg",
      "audio/mpeg",
    ]);
    expect(results[1].error).toMatch(/set file\.type explicitly/i);
    expect(fetch).toHaveBeenCalledTimes(4);
  } finally {
    fetch.mockRestore();
    await sdb.close();
  }
});

test("aiRowByRow forwards local files and reports Ollama errors by row", async () => {
  writeFileSync("notes.TXT", "Council notes.");
  for (const path of ["meeting.mp3", "clip.mp4", "report.pdf"]) writeFileSync(path, path);
  const metrics = {};
  const media: string[] = [];
  const client = new Ollama({
    host: "http://unused.local:11434",
    fetch: async (url, init) => {
      const { messages } = z
        .object({
          messages: z.array(
            z.object({ content: z.string(), images: z.array(z.string()).optional() }),
          ),
        })
        .parse(await new Request(url, init).json());
      for (const message of messages) {
        if (message.images) {
          media.push(...message.images);
          return Response.json({ error: "Model rejected attachment" }, { status: 400 });
        }
      }
      expect(messages.at(-1)?.content).toContain("Council notes.");
      return Response.json(ollamaResponse([{ label: "council" }]));
    },
  });
  const sdb = new SimpleDB();
  try {
    const generation = { provider: "ollama", model: "fake", ollama: client, cache: false } as const;
    const rows = await sdb
      .newTable()
      .loadArray([{ path: "notes.TXT" }, { path: "meeting.mp3" }, { path: "clip.mp4" }])
      .aiRowByRow("path", "label", "Classify.", {
        file: true,
        generation,
        errorColumn: "error",
        metrics,
      })
      .getData();
    expect(rows.map((row) => row.label)).toEqual(["council", null, null]);
    expect(rows[1].error).toMatch(/Model rejected attachment/);
    expect(rows[2].error).toMatch(/Model rejected attachment/);
    expect(metrics).toMatchObject({ totalRequests: 3, totalErrors: 2 });
    await expect(
      sdb
        .newTable()
        .loadArray([{ path: "report.pdf" }])
        .aiRowByRow("path", "label", "Classify.", { file: true, generation, metrics })
        .run(),
    ).rejects.toThrow(/Model rejected attachment/);
    expect(metrics).toMatchObject({ totalRequests: 4, totalErrors: 3 });
    await expect(
      sdb
        .newTable()
        .loadArray([{ path: "clip.mp4" }])
        .aiRowByRow("path", "label", "Classify.", {
          file: { videoMetadata: { startOffset: "1s" } },
          generation,
        })
        .run(),
    ).rejects.toThrow(/videoMetadata/);
    expect(media).toEqual(
      ["meeting.mp3", "clip.mp4", "report.pdf"].map((path) => Buffer.from(path).toString("base64")),
    );
    await expect(
      sdb
        .newTable()
        .loadArray([{ path: "unknown.zip" }])
        .aiRowByRow("path", "label", "Classify.", { file: {}, generation })
        .run(),
    ).rejects.toThrow(/set file\.type explicitly/i);
  } finally {
    await sdb.close();
  }
});

test("aiRowByRow sends each video to Vertex AI with its row context and shared attachments", async () => {
  const rows = [
    { path: "https://www.youtube.com/watch?v=0cBh_LwbkfE", title: "First video", secret: "hidden" },
    { path: "gs://example-bucket/other-video", title: "Second video", secret: "private" },
  ];
  const sharedPath = "https://example.com/editorial-guidelines.pdf";
  const videoMetadata = { startOffset: "0s", endOffset: "5s", fps: 0.5 };
  const schemaJson = {
    type: "array",
    items: {
      type: "object",
      properties: { verdict: { type: "string", enum: ["first", "second"] } },
      required: ["verdict"],
    },
  };
  const fetch = mockGeminiResponse((parts, schema) => {
    const video = parts.find((part) => part.fileData && part.fileData.fileUri !== sharedPath);
    const rowIndex = rows.findIndex(({ path }) => path === video?.fileData?.fileUri);
    expect(rowIndex).toBeGreaterThanOrEqual(0);
    const { path, title, secret } = rows[rowIndex];
    expect(parts[0].text).toContain(title);
    expect(parts[0].text).toContain('"title"');
    expect(parts[0].text).not.toContain(path);
    expect(parts[0].text).not.toContain(secret);
    expect(parts.slice(1)).toHaveLength(2);
    const fileData =
      rowIndex === 0 ? { fileUri: path } : { fileUri: path, mimeType: "application/octet-stream" };
    expect(video).toEqual({ fileData, videoMetadata });
    expect(parts).toContainEqual({
      fileData: { fileUri: sharedPath, mimeType: "application/pdf" },
    });
    expect(schema).toEqual(schemaJson);
    return [{ verdict: rowIndex === 0 ? "first" : "second" }];
  });
  const sdb = new SimpleDB();
  try {
    const table = sdb
      .newTable("row_videos")
      .loadArray(rows)
      .aiRowByRow(["path", "title"], "verdict", "Assess each video's title.", {
        file: { column: "path", type: "video", videoMetadata },
        generation: {
          ...fileGeneration,
          vertex: true,
          schemaJson,
          files: [{ path: sharedPath, type: "pdf" }],
          cache: false,
        },
        concurrency: 2,
      });
    expect(await table.getValues("verdict")).toEqual(["first", "second"]);
    expect(fetch).toHaveBeenCalledTimes(2);
    for (const [input, init] of fetch.mock.calls) {
      expect(new URL(new Request(input, init).url).hostname).toBe("aiplatform.googleapis.com");
    }
  } finally {
    fetch.mockRestore();
    await sdb.close();
  }
});

test("aiRowByRow includes names and values from multiple text input columns", async () => {
  const fetch = mockGeminiResponse((parts) => {
    expect(parts).toHaveLength(1);
    expect(parts[0].text).toMatch(/"title":\s*"City vote"/);
    expect(parts[0].text).toMatch(/"description":\s*"Council meets"/);
    expect(parts[0].text).toMatch(/"title":\s*"County vote"/);
    expect(parts[0].text).toMatch(/"description":\s*"Board meets"/);
    return [{ topic: "city" }, { topic: "county" }];
  });
  const sdb = new SimpleDB();
  try {
    const table = sdb
      .newTable("row_text_inputs")
      .loadArray([
        { title: "City vote", description: "Council meets" },
        { title: "County vote", description: "Board meets" },
      ])
      .aiRowByRow(["title", "description"], "topic", "Classify.", {
        file: false,
        generation: { ...fileGeneration, cache: false },
        batchSize: 2,
      });
    expect(await table.getValues("topic")).toEqual(["city", "county"]);
    expect(fetch).toHaveBeenCalledOnce();
  } finally {
    fetch.mockRestore();
    await sdb.close();
  }
});

test("aiRowByRow logs each prompt once and shows video metadata with verbose output", async () => {
  const path = "https://www.youtube.com/watch?v=0cBh_LwbkfE";
  const videoMetadata = { startOffset: "0s", endOffset: "5s", fps: 0.5 };
  const fetch = mockGeminiResponse(() => [{ summary: "A council meeting." }]);
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const sdb = new SimpleDB();
  try {
    await sdb
      .newTable()
      .loadArray([{ path }])
      .aiRowByRow("path", "summary", "Summarize the clip.", {
        file: { type: "video", videoMetadata },
        generation: { ...fileGeneration, cache: false },
        verbose: true,
      })
      .run();

    expect(log).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        prompt: "Summarize the clip.",
        systemPrompt:
          "Use the attached file to answer. Return a JSON array containing exactly one object.",
        files: [{ path, type: "video", videoMetadata }],
        thoughts: null,
      }),
    );
  } finally {
    log.mockRestore();
    fetch.mockRestore();
    await sdb.close();
  }
});

test("aiRowByRow logs the schema instructions sent to Ollama", async () => {
  let sentPrompt: string | undefined;
  const client = createOllamaClient((prompt) => {
    sentPrompt = prompt;
    return ollamaResponse([{ summary: "A council meeting." }]);
  });
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const sdb = new SimpleDB();
  try {
    await sdb
      .newTable()
      .loadArray([{ title: "Council vote" }])
      .aiRowByRow("title", "summary", "Summarize this.", {
        generation: { provider: "ollama", model: "mock-ollama", ollama: client, cache: false },
        verbose: true,
      })
      .run();

    expect(sentPrompt).toContain("Return JSON matching this schema exactly:");
    expect(log).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ prompt: sentPrompt }));
  } finally {
    log.mockRestore();
    await sdb.close();
  }
});

test("aiRowByRow rejects invalid attachment options before requesting Gemini", async () => {
  const fetch = mockGeminiResponse(() => [{ verdict: "unexpected" }]);
  const sdb = new SimpleDB();
  try {
    const source = () =>
      sdb.newTable().loadArray([{ path: "https://example.com/video", title: "Video" }]);
    await expect(
      source()
        .aiRowByRow("path", "verdict", "Assess.", {
          file: { type: "video" },
          batchSize: 2,
          generation: fileGeneration,
        })
        .run(),
    ).rejects.toThrow(/batchSize/);
    await expect(
      source()
        .aiRowByRow(["path", "title"], "verdict", "Assess.", {
          file: { type: "video" },
          generation: fileGeneration,
        })
        .run(),
    ).rejects.toThrow(/file\.column/);
    await expect(
      source()
        .aiRowByRow("path", "verdict", "Assess.", {
          file: { type: "image", videoMetadata: { fps: 0.5 } },
          generation: fileGeneration,
        })
        .run(),
    ).rejects.toThrow(/videoMetadata/);
    await expect(
      source()
        .aiRowByRow("path", "verdict", "Assess.", {
          // @ts-expect-error A JavaScript caller may pass a non-string type.
          file: { type: ["video"] },
          generation: fileGeneration,
        })
        .run(),
    ).rejects.toThrow(/file\.type/);
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    fetch.mockRestore();
    await sdb.close();
  }
});

test("aiRowByRow reports missing and unreadable attachment paths by row", async () => {
  const missingFile = "row-attachment-does-not-exist.pdf";
  const validUrl = "https://example.com/valid-report.pdf";
  const metrics = {};
  const fetch = mockGeminiResponse((parts) => {
    expect(parts[1].fileData?.fileUri).toBe(validUrl);
    return [{ label: "valid" }];
  });
  const sdb = new SimpleDB();
  try {
    const table = sdb
      .newTable("row_invalid_attachments")
      .loadArray([{ path: null }, { path: missingFile }, { path: validUrl }])
      .aiRowByRow("path", "label", "Classify the attachment.", {
        file: { type: "pdf" },
        errorColumn: "error",
        metrics,
        generation: { ...fileGeneration, cache: false },
      });
    const rows = await table.getData();
    expect(rows.map((row) => row.label)).toEqual([null, null, "valid"]);
    expect(rows[0].error).toMatch(/path/i);
    expect(rows[1].error).toContain(missingFile);
    expect(rows[2].error).toBeNull();
    expect(fetch).toHaveBeenCalledOnce();
    expect(metrics).toMatchObject({
      totalRequests: 1,
      totalErrors: 2,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCost: 0,
      totalUncachedCost: 0,
    });
  } finally {
    fetch.mockRestore();
    await sdb.close();
  }
});

test("aiRowByRow attaches local text files with Ollama and reports remote paths by row", async () => {
  const path = "row-attachment-ollama-notes";
  writeFileSync(path, "Notes from today's meeting.");
  let requests = 0;
  const client = createOllamaClient((message) => {
    requests++;
    expect(message).toContain("Notes from today's meeting.");
    return ollamaResponse([{ label: "meeting" }]);
  });
  const sdb = new SimpleDB();
  try {
    const table = sdb
      .newTable("row_ollama_attachments")
      .loadArray([{ path }, { path: "https://example.com/remote-notes" }])
      .aiRowByRow("path", "label", "Classify these notes.", {
        file: { type: "text" },
        errorColumn: "error",
        generation: { provider: "ollama", model: "fake-ollama-attachments", ollama: client },
      });
    const rows = await table.getData();
    expect(rows.map((row) => row.label)).toEqual(["meeting", null]);
    expect(rows[0].error).toBeNull();
    expect(rows[1].error).toMatch(/ollama|local/i);
    expect(requests).toBe(1);
  } finally {
    await sdb.close();
  }
});

test("aiRowByRow refreshes a cached attachment when the file changes in place", async () => {
  const path = "row-attachment-updated-in-place";
  const fetch = mockGeminiResponse((parts) => {
    const { data, mimeType } = parts[1].inlineData!;
    expect(mimeType).toBe("application/octet-stream");
    return [{ label: Buffer.from(data, "base64").toString("utf-8") }];
  });
  const sdb = new SimpleDB();
  try {
    const table = sdb.newTable("row_updated_attachment").loadArray([{ path }]);
    const generate = () =>
      table
        .aiRowByRow("path", "label", "Classify the local attachment.", {
          file: { type: "video" },
          generation: fileGeneration,
        })
        .getValues("label");

    writeFileSync(path, "before");
    expect(await generate()).toEqual(["before"]);
    table.removeColumns("label");
    expect(await generate()).toEqual(["before"]);
    expect(fetch).toHaveBeenCalledOnce();

    writeFileSync(path, "after");
    table.removeColumns("label");
    expect(await generate()).toEqual(["after"]);
    expect(fetch).toHaveBeenCalledTimes(2);
  } finally {
    fetch.mockRestore();
    await sdb.close();
  }
});

test("aiRowByRow caches remote attachments by URL and video metadata", async () => {
  const first = "https://example.com/first-video";
  const second = "https://example.com/second-video";
  let requests = 0;
  const fetch = mockGeminiResponse(() => [{ label: `request ${++requests}` }]);
  const sdb = new SimpleDB();
  try {
    const run = async (path: string, endOffset: string, expected: string) => {
      const table = sdb
        .newTable()
        .loadArray([{ path }])
        .aiRowByRow("path", "label", "Classify the remote attachment.", {
          file: { type: "video", videoMetadata: { endOffset } },
          generation: fileGeneration,
        });
      expect(await table.getValues("label")).toEqual([expected]);
    };
    await run(first, "5s", "request 1");
    await run(first, "5s", "request 1");
    await run(first, "10s", "request 2");
    await run(second, "5s", "request 3");
    expect(fetch).toHaveBeenCalledTimes(3);
  } finally {
    fetch.mockRestore();
    await sdb.close();
  }
});

test.each([
  { outputs: "CITY", errorColumn: "error", conflict: '"CITY" already exists' },
  { outputs: ["country", "COUNTRY"], errorColumn: "error", conflict: '"country" and "COUNTRY"' },
  { outputs: ["country", "code"], errorColumn: "CODE", conflict: '"code" and "CODE"' },
  { outputs: "country", errorColumn: "City", conflict: '"City" already exists' },
])(
  "aiRowByRow checks all outputs before dispatch for $conflict",
  async ({ outputs, errorColumn, conflict }) => {
    const sdb = new SimpleDB();
    const fixture = createOllamaFixture();
    try {
      const table = sdb.newTable().loadArray([{ city: "Kyoto" }]);
      table.aiRowByRow("city", outputs, "Identify the country.", {
        generation: { ...fixture.generation, cache: false },
        errorColumn,
        retry: 2,
      });
      await expect(table.run()).rejects.toThrow(conflict);
      expect(fixture.requestCount()).toBe(0);
      expect(await table.getData()).toEqual([{ city: "Kyoto" }]);
    } finally {
      await sdb.close();
    }
  },
);

test("aiRowByRow checks the current schema even on an empty table", async () => {
  const sdb = new SimpleDB();
  try {
    const table = sdb
      .newTable()
      .loadArray([{ city: "Kyoto" }])
      .filter("false")
      .addColumn("country", "string", "NULL")
      .aiRowByRow("city", "country", "Identify the country.");
    await expect(table.run()).rejects.toThrow(/aiRowByRow\(\).*"country".*removeColumns\(\)/);
  } finally {
    await sdb.close();
  }
});

test("aiRowByRow requires explicit removal even when the response is cached", async () => {
  const sdb = new SimpleDB();
  const fixture = createOllamaFixture();
  const options = { generation: fixture.generation, metrics: {} };
  try {
    const table = sdb.newTable().loadArray([{ city: "Kyoto" }]);
    const label = () => table.aiRowByRow("city", "country", "Identify the country.", options).run();
    await label();
    await expect(label()).rejects.toThrow(/aiRowByRow\(\).*"country".*removeColumns\(\)/);
    expect(options.metrics).toMatchObject({ totalRequests: 1, totalCacheHits: 0 });
    table.removeColumns("country");
    await label();
    expect(await table.getValues("country")).toEqual(["Japan"]);
    expect(options.metrics).toMatchObject({ totalRequests: 1, totalCacheHits: 1 });
    expect(fixture.requestCount()).toBe(1);
  } finally {
    await sdb.close();
  }
});

test("aiRowByRow can reuse a removed embedding column name", async () => {
  const sdb = new SimpleDB();
  const client = new FakeOllamaEmbeddingClient("http://unused.local", [1, 2]);
  try {
    const table = sdb.newTable().loadArray([{ city: "Kyoto" }]);
    await table
      .aiEmbeddings("city", "country", {
        embeddings: { provider: "ollama", model: "test", ollama: client, cache: false },
      })
      .removeColumns("country")
      .aiRowByRow("city", "country", "Identify the country.", {
        generation: { ...createOllamaFixture().generation, cache: false },
      })
      .run();
    expect(await table.getValues("country")).toEqual(["Japan"]);
    expect(await sdb.getTableNames()).not.toContain("__sda_embedding_column_metadata");
  } finally {
    await sdb.close();
  }
});

test("a chained aiEmbeddings call cannot overwrite aiRowByRow errors", async () => {
  const sdb = new SimpleDB();
  const client = createOllamaClient(() => {
    throw new Error("Could not classify city");
  });
  const embeddings = new FakeOllamaEmbeddingClient("http://unused.local", [1, 2]);
  try {
    const table = sdb
      .newTable()
      .loadArray([{ city: "Kyoto" }])
      .aiRowByRow("city", "country", "Identify the country.", {
        generation: { provider: "ollama", model: "test", ollama: client, cache: false },
        errorColumn: "error",
      })
      .aiEmbeddings("city", "vector", {
        embeddings: { provider: "ollama", model: "test", ollama: embeddings, cache: false },
        errorColumn: "ERROR",
        retry: 2,
      });
    await expect(table.run()).rejects.toThrow(/aiEmbeddings\(\).*"ERROR".*removeColumns\(\)/);
    expect(embeddings.requests).toBe(0);
    expect(await table.getData()).toEqual([
      { city: "Kyoto", country: null, error: "Could not classify city" },
    ]);
  } finally {
    await sdb.close();
  }
});

test("aiRowByRow stores failed batches and continues", async () => {
  const client = createOllamaClient((prompt) => {
    const city = extractValues(prompt)[0];
    if (city === "Kyoto") {
      throw new Error("provider rejected Kyoto");
    }
    return ollamaResponse([{ country: places[city].country }]);
  });
  const sdb = new SimpleDB();
  const table = sdb.newTable("row_errors");
  table.loadArray([{ city: "Marrakech" }, { city: "Kyoto" }, { city: "Auckland" }]);

  await table
    .aiRowByRow("city", "country", "Give me the country of the city.", {
      generation: {
        provider: "ollama",
        model: "fake-ollama-generation",
        ollama: client,
        cache: false,
      },
      concurrency: 2,
      errorColumn: "error",
    })
    .run();

  expect(await table.getData()).toEqual([
    { city: "Marrakech", country: "Morocco", error: null },
    { city: "Kyoto", country: null, error: "provider rejected Kyoto" },
    { city: "Auckland", country: "New Zealand", error: null },
  ]);
  await sdb.close();
});

test.each([new Error("provider failed"), undefined])(
  "aiRowByRow stops queued batches and settles active requests without errorColumn (reason: %s)",
  async (reason) => {
    const metrics = {};
    let calls = 0;
    const client = createOllamaClient(async (prompt) => {
      if (++calls === 1) return Promise.reject(reason);
      await new Promise<void>((resolve) => setImmediate(resolve));
      return ollamaResponse(responseForPrompt(prompt));
    });
    const sdb = new SimpleDB();
    try {
      const table = sdb.newTable().loadArray(Object.keys(places).map((city) => ({ city })));
      table.aiRowByRow("city", "country", "Give me the country of the city.", {
        generation: {
          provider: "ollama",
          model: "fake-ollama-generation",
          ollama: client,
          cache: false,
        },
        concurrency: 2,
        metrics,
      });
      await expect(table.run()).rejects.toBe(reason);
      expect(calls).toBe(2);
      expect(metrics).toMatchObject({ totalRequests: 2, totalErrors: 1, totalInputTokens: 1 });
    } finally {
      await sdb.close();
    }
  },
);

test("aiRowByRow rejects an invalid AI_PROVIDER before processing rows with an error column", async () => {
  vi.stubEnv("AI_PROVIDER", "invalid");
  const retryCheck = vi.fn(() => true);
  const metrics = {};
  const sdb = new SimpleDB();
  try {
    await expect(
      sdb
        .newTable()
        .loadArray([{ city: "Paris" }])
        .aiRowByRow("city", "country", "Which country?", {
          errorColumn: "error",
          retry: 1,
          retryCheck,
          metrics,
        })
        .run(),
    ).rejects.toThrow(/AI_PROVIDER/);
    expect(retryCheck).not.toHaveBeenCalled();
    expect(metrics).toEqual({});
  } finally {
    vi.unstubAllEnvs();
    await sdb.close();
  }
});

test("aiRowByRow rejects invalid retry settings even with an error column", async () => {
  const fixture = createOllamaFixture();
  const sdb = new SimpleDB();
  try {
    await expect(
      sdb
        .newTable()
        .loadArray([{ city: "Paris" }])
        .aiRowByRow("city", "country", "Which country?", {
          generation: fixture.generation,
          errorColumn: "error",
          retry: -1,
        })
        .run(),
    ).rejects.toThrow(/retry/);
    expect(fixture.requestCount()).toBe(0);
  } finally {
    await sdb.close();
  }
});

test("aiRowByRow retries when retryCheck accepts the error", async () => {
  const metrics = {};
  let attempts = 0;
  let checkedError: unknown;
  const client = createOllamaClient(() => {
    attempts++;
    if (attempts === 1) {
      throw new Error("temporary failure");
    }
    return ollamaResponse([{ country: "Morocco" }]);
  });
  const sdb = new SimpleDB();
  const table = sdb.newTable("row_retry");
  table.loadArray([{ city: "Marrakech" }]);

  await table
    .aiRowByRow("city", "country", "Give me the country of the city.", {
      generation: {
        provider: "ollama",
        model: "fake-ollama-generation",
        ollama: client,
        cache: false,
      },
      retry: 1,
      metrics,
      retryCheck: (error) => {
        checkedError = error;
        return true;
      },
    })
    .run();

  expect(attempts).toEqual(2);
  expect(metrics).toMatchObject({
    totalRequests: 2,
    totalRetries: 1,
    totalErrors: 1,
    totalFailures: 0,
    totalInputTokens: 1,
  });
  assert(checkedError instanceof Error);
  expect(await table.getValues("country")).toEqual(["Morocco"]);
  await sdb.close();
});

test("aiRowByRow bounds concurrent requests", async () => {
  let active = 0;
  let maximumActive = 0;
  const client = createOllamaClient(async (prompt) => {
    active++;
    maximumActive = Math.max(maximumActive, active);
    await new Promise((resolve) => setTimeout(resolve, 10));
    active--;
    const city = extractValues(prompt)[0];
    return ollamaResponse([{ country: places[city].country }]);
  });
  const sdb = new SimpleDB();
  const table = sdb.newTable("row_concurrent");
  table.loadArray(Object.keys(places).map((city) => ({ city })));

  await table
    .aiRowByRow("city", "country", "Give me the country of the city.", {
      generation: {
        provider: "ollama",
        model: "fake-ollama-generation",
        ollama: client,
        cache: false,
      },
      concurrency: 2,
    })
    .run();

  expect(maximumActive).toEqual(2);
  await sdb.close();
});

test("aiRowByRow globally spaces provider request starts", async () => {
  const starts: number[] = [];
  const client = createOllamaClient((prompt) => {
    starts.push(performance.now());
    const city = extractValues(prompt)[0];
    return ollamaResponse([{ country: places[city].country }]);
  });
  const sdb = new SimpleDB();
  const table = sdb.newTable("row_rate_limit");
  table.loadArray([{ city: "Marrakech" }, { city: "Kyoto" }, { city: "Auckland" }]);

  await table
    .aiRowByRow("city", "country", "Give me the country of the city.", {
      generation: {
        provider: "ollama",
        model: "fake-ollama-generation",
        ollama: client,
        cache: false,
      },
      concurrency: 3,
      rateLimitPerMinute: 1_200,
    })
    .run();

  expect(starts.length).toEqual(3);
  assert(starts[1] - starts[0] >= 40);
  assert(starts[2] - starts[1] >= 40);
  await sdb.close();
});

test("aiRowByRow spaces Vertex HTTP starts when authentication delays the first request", async () => {
  const authenticate = delayVertexAuthentication();
  const starts: number[] = [];
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
    starts.push(performance.now());
    return Promise.resolve(
      Response.json({ candidates: [{ content: { parts: [{ text: '[{"label":"ready"}]' }] } }] }),
    );
  });
  const sdb = new SimpleDB();
  vi.stubEnv("AI_PROJECT", "offline-test");
  vi.stubEnv("AI_LOCATION", "global");
  try {
    const table = sdb
      .newTable("vertex_request_spacing")
      .loadArray([{ text: "First" }, { text: "Second" }])
      .aiRowByRow("text", "label", "Label each row.", {
        generation: {
          provider: "gemini",
          vertex: true,
          model: "fake-gemini-generation",
          cache: false,
        },
        concurrency: 2,
        rateLimitPerMinute: 1_200,
      });

    expect(await table.getValues("label")).toEqual(["ready", "ready"]);
    expect(authenticate).toHaveBeenCalledTimes(2);
    expect(new Request(fetch.mock.calls[0][0]).url).toContain(
      "/projects/offline-test/locations/global/",
    );
    expect(starts).toHaveLength(2);
    expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(45);
  } finally {
    vi.unstubAllEnvs();
    authenticate.mockRestore();
    fetch.mockRestore();
    await sdb.close();
  }
}, 5_000);

test.each([
  ["ollama", "shared"],
  ["ollama", "per-row"],
  ["gemini", "shared"],
  ["gemini", "per-row"],
] as const)("aiRowByRow paces %s requests after slow %s attachments", async (provider, mode) => {
  const path = `slow-${provider}-${mode}.txt`;
  writeFileSync(path, "attachment contents");
  const originalRead = fs.readFileSync;
  let attachmentReads = 0;
  const read = vi.spyOn(fs, "readFileSync").mockImplementation((file, options) => {
    if (file === path && ++attachmentReads === 1) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 140);
    }
    return originalRead(file, options);
  });
  syncBuiltinESMExports();

  const starts: number[] = [];
  const respond = () => {
    starts.push(performance.now());
    return [{ label: "ready" }];
  };
  const geminiFetch = provider === "gemini" ? mockGeminiResponse(respond) : undefined;
  const generation =
    provider === "gemini"
      ? fileGeneration
      : {
          provider: "ollama" as const,
          model: "fake-ollama-attachments",
          ollama: createOllamaClient(() => ollamaResponse(respond())),
        };

  const sdb = new SimpleDB();
  try {
    await sdb
      .newTable("slow_attachment_requests")
      .loadArray([
        { path, row: 1 },
        { path, row: 2 },
      ])
      .aiRowByRow(mode === "shared" ? "row" : "path", "label", "Classify the attachment.", {
        concurrency: 2,
        rateLimitPerMinute: 1_200,
        ...(mode === "per-row" ? { file: { type: "text" as const } } : {}),
        generation: {
          ...generation,
          cache: false,
          ...(mode === "shared" ? { files: [{ path, type: "text" as const }] } : {}),
        },
      })
      .run();

    expect(attachmentReads).toBe(2);
    expect(starts).toHaveLength(2);
    expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(45);
  } finally {
    read.mockRestore();
    syncBuiltinESMExports();
    geminiFetch?.mockRestore();
    await sdb.close();
  }
});

test("aiRowByRow preserves geometry columns", async () => {
  const fixture = createOllamaFixture();
  const sdb = new SimpleDB();
  try {
    const table = sdb.newTable("geometry_rows");
    await table
      .loadArray(
        [
          {
            city: "Paris",
            geometry: { type: "Point", coordinates: [2.25, 48.5] },
          },
        ],
        { columnTypes: { geometry: "GEOMETRY('EPSG:4326')" } },
      )
      .aiRowByRow("city", "country", "Give me the country of the city.", {
        generation: { ...fixture.generation, cache: false },
      })
      .run();
    expect(await table.getValues("country")).toEqual(["France"]);
    expect((await table.getTypes()).geometry).toEqual("GEOMETRY('EPSG:4326')");
    expect(
      await sdb.customQuery(`SELECT ST_AsText(geometry) AS wkt FROM "${table.name}"`, {
        returnData: true,
      }),
    ).toEqual([{ wkt: "POINT (2.25 48.5)" }]);
  } finally {
    await sdb.close();
  }
});

test("aiRowByRow preserves SQL values and queued order across transfer batches", async () => {
  const { sdb, table, assertPreserved } = await createAIEnrichmentFixture();
  const metrics = { totalRequests: 1 };
  const sizes: number[] = [];
  const logs: string[] = [];
  const originalLog = console.log;
  console.log = (message: string) => logs.push(message);
  const client = createOllamaClient((prompt) => {
    const values = extractValues(prompt);
    sizes.push(values.length);
    return ollamaResponse(values.map((text) => ({ label: text })));
  });
  try {
    const queued = table
      .replace("text", { "row-0": "changed" })
      .aiRowByRow("text", "label", "Copy the text.", {
        generation: {
          provider: "ollama",
          model: "lossless-test",
          ollama: client,
          cache: false,
        },
        processResponse: (row) => ({ ...row, extra: "must not be stored" }),
        batchSize: 300,
        concurrency: 2,
        metrics,
        errorColumn: "error",
        rateLimitPerMinute: 1200,
        logProgress: true,
      })
      .replace("text", { changed: "row-0" });
    expect(sizes).toEqual([]);
    expect(metrics).toEqual({ totalRequests: 1 });
    await queued.run();
    expect(sizes).toEqual([300, 300, 300, 103]);
    expect(metrics).toMatchObject({
      totalRequests: 5,
      totalInputTokens: 4,
      totalOutputTokens: 4,
      totalCacheHits: 0,
      totalErrors: 0,
      totalCost: 0,
      totalUncachedCost: 0,
    });
    expect(logs).toEqual([1, 2, 3, 4].map((n) => `Processed ${n} of 4 requests.`));
    await assertPreserved(["label", "error"]);
    expect(
      await sdb.customQuery(
        `SELECT count(*) AS valid FROM enriched
      WHERE label = CASE WHEN i = 0 THEN 'changed' ELSE text END AND error IS NULL`,
        { returnData: true },
      ),
    ).toEqual([{ valid: 1003 }]);
  } finally {
    console.log = originalLog;
    await sdb.close();
  }
});

for (const failure of ["generation", "staging"]) {
  test(`aiRowByRow preserves original data after late ${failure} failure`, async () => {
    const { sdb, table, assertPreserved } = await createAIEnrichmentFixture();
    let requests = 0;
    const client = createOllamaClient((prompt) => {
      requests++;
      if (requests > 2 && failure === "generation") {
        throw new Error("late provider failure");
      }
      return ollamaResponse(extractValues(prompt).map(() => ({ label: "generated" })));
    });
    try {
      await assertRejects(
        () =>
          table
            .aiRowByRow("text", "label", "Label the text.", {
              generation: {
                provider: "ollama",
                model: "lossless-test",
                ollama: client,
                cache: false,
              },
              batchSize: 500,
              processResponse: (response) =>
                requests > 2 && failure === "staging" ? { label: 42 } : response,
            })
            .run(),
        Error,
        failure === "generation" ? "late provider failure" : "changed type",
      );
      expect(requests).toEqual(3);
      await assertPreserved();
    } finally {
      await sdb.close();
    }
  });
}

for (const target of ["input", "output", "errorColumn"] as const) {
  test(`aiRowByRow rejects geometry ${target} before provider requests`, async () => {
    const { sdb, table, assertPreserved } = await createAIEnrichmentFixture(2);
    const fixture = createOllamaFixture();
    try {
      await assertRejects(
        () =>
          table
            .aiRowByRow(
              target === "input" ? "GEOMETRY" : "text",
              target === "output" ? "PROJECTED" : "label",
              "Label the input.",
              {
                generation: { ...fixture.generation, cache: false },
                errorColumn: target === "errorColumn" ? "NULL_GEOMETRY" : undefined,
              },
            )
            .run(),
        Error,
        target === "input" ? "cannot be an input or output" : "already exists",
      );
      expect(fixture.requestCount()).toEqual(0);
      await assertPreserved();
    } finally {
      await sdb.close();
    }
  });
}

test("aiRowByRow logs compact geometry separately from stored SQL values", async () => {
  const { sdb, table, assertGeometry } = await createAIEnrichmentFixture(2);
  const client = createOllamaClient((prompt) =>
    ollamaResponse(extractValues(prompt).map(() => ({ label: "place" }))),
  );
  const logs: string[] = [];
  const originalLog = console.log;
  try {
    await table
      .aiRowByRow("text", "label", "Label the input.", {
        generation: {
          provider: "ollama",
          model: "geometry-log",
          ollama: client,
          cache: false,
        },
      })
      .run();
    console.log = (...values: unknown[]) => logs.push(values.map(String).join(" "));
    await table
      .selectColumns(["i", "label", "geometry", "projected", "unknown_crs", "null_geometry"])
      .log({ count: 2, types: false });
    const output = logs.join("\n");
    assert(output.includes("GEOM(EPSG:4326)"));
    assert(output.includes("GEOM(EPSG:3857)"));
    assert(!output.includes("2.123456789012345"));
    assert(!output.includes("coordinates"));
    await assertGeometry();
  } finally {
    console.log = originalLog;
    await sdb.close();
  }
});

test("aiRowByRow infers output types after a null-only first transfer batch", async () => {
  const { sdb, table, assertPreserved } = await createAIEnrichmentFixture();
  let requests = 0;
  const client = createOllamaClient((prompt) => {
    requests++;
    return ollamaResponse(extractValues(prompt).map(() => ({ label: requests <= 2 ? null : 42 })));
  });
  try {
    await table
      .aiRowByRow("text", "label", "Label each row.", {
        generation: {
          provider: "ollama",
          model: "null-batch",
          schemaJson: z.toJSONSchema(z.array(z.object({ label: z.number().nullable() }))),
          ollama: client,
          cache: false,
        },
        batchSize: 500,
      })
      .run();
    expect(requests).toEqual(3);
    expect(
      await sdb.customQuery(
        "SELECT count(*) FILTER (WHERE label IS NULL) AS empty, count(*) FILTER (WHERE label = 42) AS filled FROM enriched",
        { returnData: true },
      ),
    ).toEqual([{ empty: 1000, filled: 3 }]);
    await assertPreserved(["label"]);
  } finally {
    await sdb.close();
  }
});
