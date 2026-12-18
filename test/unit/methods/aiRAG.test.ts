import { writeFileSync } from "node:fs";
import { test, expect, vi } from "vite-plus/test";
import createAIEnrichmentFixture from "../helpers/createAIEnrichmentFixture.ts";
import { assertRejects } from "../../helpers/assertions.ts";
import SimpleDB from "../../../src/class/SimpleDB.ts";
import createGenerationClient from "../helpers/createGenerationClient.ts";
import { type ChatRequest, Ollama } from "ollama";
import { FakeOllamaEmbeddingClient } from "../helpers/fakeEmbeddingClients.ts";
import {
  geminiEmbeddingOptions,
  hasGoogleEmbeddingCredentials,
} from "../helpers/realEmbeddingOptions.ts";

test("aiRAG progress alone logs only stored-row embedding counts", async () => {
  const sdb = new SimpleDB();
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    const { ollama, requests } = createGenerationClient(() => "private answer");
    const client = new FakeOllamaEmbeddingClient("http://logging.local:11434", [1, 0]);
    const table = sdb.newTable().loadArray([{ id: 1, text: "private document" }]);
    const embeddings = {
      provider: "ollama",
      model: "logging-test",
      ollama: client,
      cache: false,
    } as const;
    const response = await table
      .aiEmbeddings("text", "vector", { embeddings, logProgress: true })
      .aiRAG("private query", "id", "text", 1, {
        bm25: false,
        embeddingColumn: "vector",
        embeddings,
        generation: { provider: "ollama", model: "generation-test", ollama, cache: false },
      });
    expect(response).toBe("private answer");
    expect(client.requests).toBe(2);
    expect(requests).toHaveLength(1);
    expect(log.mock.calls).toEqual([["Processed 1 of 1 requests."]]);
  } finally {
    log.mockRestore();
    await sdb.close();
  }
});

for (const mode of ["bm25", "vector", "fused"] as const) {
  for (const withScores of [false, true]) {
    test(`aiRAG sends documents in ${mode} relevance order (scores=${withScores})`, async () => {
      const sdb = new SimpleDB();
      try {
        const table = sdb.newTable("rag_ranking");
        const lowText = "zebra " + "unrelated ".repeat(100);
        await table
          .loadArray([
            { id: "low", text: lowText },
            { id: "high", text: "zebra" },
            { id: "vector", text: "semantic match" },
            ...Array.from({ length: 8 }, (_, i) => ({
              id: `noise${i}`,
              text: "other topic",
            })),
          ])
          .run();

        const prompts: string[] = [];
        const generationClient = new Ollama({
          host: "http://unused.local:11434",
        });
        Object.defineProperty(generationClient, "chat", {
          value: (request: ChatRequest) => {
            prompts.push(
              ...(request.messages ?? [])
                .filter((message) => message.role === "user")
                .map((message) => message.content),
            );
            return Promise.resolve({
              message: { role: "assistant", content: "grounded answer" },
              prompt_eval_count: 1,
              eval_count: 1,
            });
          },
        });

        const embeddings = {
          provider: "ollama",
          model: "ranking-test",
          cache: false,
          ollama: {
            embeddingEndpoint: "http://ranking.local:11434",
            embed({ input }: { input: unknown }) {
              if (typeof input !== "string") throw new Error("Expected text");
              const vector =
                input === "zebra"
                  ? [1, 0]
                  : input === "semantic match"
                    ? [0.9, 0.1]
                    : input === lowText
                      ? [0.8, 0.2]
                      : [0, 1];
              return Promise.resolve({ embeddings: [vector] });
            },
          },
        } as const;
        if (mode !== "bm25") await table.aiEmbeddings("text", "vector", { embeddings }).run();
        const response = await table.aiRAG("zebra", "id", "text", 3, {
          vectorSearch: mode !== "bm25",
          bm25: mode !== "vector",
          vectorMinSimilarity: 0.5,
          embeddingColumn: "vector",
          embeddings,
          generation: {
            provider: "ollama",
            model: "fake-generation",
            ollama: generationClient,
            cache: false,
          },
          ...(withScores
            ? {
                bm25ScoreColumn: "bm25_score",
                vectorSimilarityColumn: "vector_score",
              }
            : {}),
        });

        expect(response).toEqual("grounded answer");
        expect(prompts.length).toEqual(1);
        // Inspect the actual generation request after retrieval, projection,
        // and prompt assembly; source order differs from all three rankings.
        const documents = [...prompts[0].matchAll(/^id: (.+)\n\ntext:\n\n([^\n]*)/gm)].map(
          (match) => ({ id: match[1], text: match[2] }),
        );
        const high = { id: "high", text: "zebra" };
        const low = { id: "low", text: lowText };
        const vector = { id: "vector", text: "semantic match" };
        expect(documents).toEqual(
          mode === "bm25"
            ? [high, low]
            : mode === "vector"
              ? [high, vector, low]
              : [high, low, vector],
        );
      } finally {
        await sdb.close();
      }
    });
  }
}

test("aiRAG embeds only the query with the selected model and preserves geometries", async () => {
  const sdb = new SimpleDB();
  const table = sdb.newTable("rag_documents");
  table.loadArray(
    [
      {
        id: "a",
        text: "alpha",
        geometry: { type: "Point", coordinates: [-73.5, 45.5] },
      },
      {
        id: "b",
        text: "beta",
        geometry: { type: "Point", coordinates: [-73.5, 45.5] },
      },
    ],
    { columnTypes: { geometry: "GEOMETRY('EPSG:4326')" } },
  );
  const firstClient = new FakeOllamaEmbeddingClient("http://rag.local:11434", [1, 0]);
  await table
    .aiEmbeddings("text", "text_embeddings", {
      embeddings: {
        provider: "ollama",
        model: "rag-model-a",
        ollama: firstClient,
        cache: false,
      },
    })
    .run();

  const changedClient = new FakeOllamaEmbeddingClient("http://rag.local:11434", [0, 1]);
  const generationClient = new Ollama({ host: "http://unused.local:11434" });
  const chat = vi.fn(async () => ({
    message: { role: "assistant", content: "grounded answer" },
    prompt_eval_count: 1,
    eval_count: 1,
  }));
  Object.defineProperty(generationClient, "chat", { value: chat });

  const options = {
    embeddingColumn: "text_embeddings",
    embeddings: {
      provider: "ollama",
      model: "rag-model-b",
      ollama: changedClient,
      cache: false,
    },
    generation: {
      provider: "ollama",
      model: "fake-generation",
      ollama: generationClient,
      cache: false,
    },
    bm25: false,
  } as const;

  const response = await table.aiRAG("alpha", "id", "text", 1, options);
  expect(firstClient.requests).toBe(2);
  expect(changedClient.requests).toBe(1);
  expect(chat).toHaveBeenCalledOnce();
  expect(sdb.getTables().map(({ name }) => name)).toEqual(["rag_documents"]);
  expect(await sdb.getTableNames()).not.toContain("__sda_embedding_column_metadata");
  expect(response).toEqual("grounded answer");
  expect((await table.getTypes()).geometry).toEqual("GEOMETRY('EPSG:4326')");
  expect(
    await sdb.customQuery(`SELECT ST_AsText(geometry) AS wkt FROM "${table.name}"`, {
      returnData: true,
    }),
  ).toEqual([{ wkt: "POINT (-73.5 45.5)" }, { wkt: "POINT (-73.5 45.5)" }]);
  await sdb.close();
});

const documents = [
  { id: "croissant", text: "The croissant is a buttery flaky pastry served for breakfast." },
  { id: "salad", text: "The salad is made of fresh cucumber and tomato." },
  { id: "pasta", text: "The pasta is spaghetti with tomato sauce." },
];

for (const provider of ["gemini", "ollama"] as const) {
  const configured =
    provider === "gemini"
      ? hasGoogleEmbeddingCredentials
      : process.env.AI_PROVIDER === "ollama" && process.env.AI_EMBEDDINGS_PROVIDER === "ollama";
  test.skipIf(process.env.CI === "true" || !configured)(
    `live ${provider} RAG answers from the retrieved documents`,
    async () => {
      const sdb = new SimpleDB();
      try {
        const embeddings =
          provider === "gemini" ? geminiEmbeddingOptions : ({ provider, cache: false } as const);
        const answer = await sdb
          .newTable("recipes")
          .loadArray(documents)
          .aiEmbeddings("text", "vector", { embeddings, concurrency: 2 })
          .aiRAG(
            "Which dish is a buttery pastry for breakfast? Respond with only its name.",
            "id",
            "text",
            2,
            {
              generation:
                provider === "gemini"
                  ? { provider, model: "gemini-3-flash-preview", cache: false }
                  : { provider, thinkingLevel: false, cache: false },
              embeddings,
              embeddingColumn: "vector",
            },
          );
        expect(answer).toMatch(/croissant/i);
      } finally {
        await sdb.close();
      }
    },
  );
}

test("aiRAG forwards generation options and processes cached model answers on every call", async () => {
  const sdb = new SimpleDB();
  const client = createGenerationClient(() => "croissant");
  const processResponse = vi.fn((response: unknown) => String(response).toUpperCase());
  try {
    const table = sdb.newTable("recipes").loadArray(documents);
    const options = {
      vectorSearch: false,
      metrics: { totalRequests: 0, totalCost: 0, totalInputTokens: 0, totalOutputTokens: 0 },
      generation: {
        provider: "ollama",
        model: "rag-options",
        ollama: client.ollama,
        cache: true,
        thinkingLevel: true,
        systemPrompt: "Use only the supplied recipes.",
        processResponse,
      },
    } as const;
    expect(await table.aiRAG("buttery pastry", "id", "text", 1, options)).toEqual("CROISSANT");
    expect(await table.aiRAG("buttery pastry", "id", "text", 1, options)).toEqual("CROISSANT");
    expect(client.requests).toHaveLength(1);
    expect(client.requests[0].think).toEqual(true);
    expect(client.requests[0].messages).toContainEqual({
      role: "system",
      content: "Use only the supplied recipes.",
    });
    expect(processResponse).toHaveBeenCalledTimes(2);
    expect(options.metrics).toMatchObject({
      totalRequests: 1,
      totalCacheHits: 1,
      totalErrors: 0,
      totalUncachedCost: 0,
      totalCost: 0,
      totalInputTokens: 2,
      totalOutputTokens: 2,
    });
  } finally {
    await sdb.close();
  }
});

for (const mode of ["disabled", "reused", "generated", "regenerated"] as const) {
  test("aiRAG preserves exact geometry across CRS with vector search " + mode, async () => {
    const { sdb, table, assertGeometry, assertPreserved } = await createAIEnrichmentFixture(12);
    const client = new FakeOllamaEmbeddingClient("http://geometry.local:11434", [1, 0]);
    const embeddings = {
      provider: "ollama",
      model: "geometry-search",
      ollama: client,
      cache: false,
    } as const;
    try {
      if (mode === "reused" || mode === "regenerated") {
        await table
          .aiEmbeddings("text", "text_embeddings", {
            embeddings: {
              ...embeddings,
              model: mode === "reused" ? embeddings.model : "old-model",
            },
          })
          .run();
      }
      const before = client.requests;
      if (mode === "regenerated") table.removeColumns("text_embeddings");
      if (mode === "generated" || mode === "regenerated") {
        await table.aiEmbeddings("text", "text_embeddings", { embeddings }).run();
      }

      const generationClient = new Ollama({
        host: "http://unused.local:11434",
      });
      let generations = 0;
      Object.defineProperty(generationClient, "chat", {
        value: () => {
          generations++;
          return Promise.resolve({
            message: { role: "assistant", content: "answer" },
            prompt_eval_count: 1,
            eval_count: 1,
          });
        },
      });
      const generation = {
        provider: "ollama",
        model: "fake-generation",
        ollama: generationClient,
        cache: false,
      } as const;

      expect(
        await table.aiRAG("row", "i", "text", 3, {
          embeddingColumn: "text_embeddings",
          embeddings,
          generation,
          vectorSearch: mode !== "disabled",
        }),
      ).toEqual("answer");
      expect(generations).toEqual(1);

      expect(client.requests - before).toEqual(
        mode === "disabled" ? 0 : mode === "reused" ? 1 : 13,
      );
      await assertGeometry();
      await assertPreserved(mode === "disabled" ? [] : ["text_embeddings"]);
    } finally {
      await sdb.close();
    }
  });
}

test("aiRAG rejects a geometry embedding-column collision before provider requests", async () => {
  const { sdb, table, assertPreserved } = await createAIEnrichmentFixture(2);
  const client = new FakeOllamaEmbeddingClient("http://geometry.local:11434", [1, 0]);
  const embeddings = {
    provider: "ollama",
    model: "geometry-search",
    ollama: client,
    cache: false,
  } as const;
  try {
    await sdb.customQuery("ALTER TABLE enriched ADD COLUMN text_embeddings GEOMETRY('EPSG:3857')");

    const generationClient = new Ollama({ host: "http://unused.local:11434" });
    let generations = 0;
    Object.defineProperty(generationClient, "chat", {
      value: () => {
        generations++;
        return Promise.resolve({
          message: { role: "assistant", content: "answer" },
          prompt_eval_count: 1,
          eval_count: 1,
        });
      },
    });
    const generation = {
      provider: "ollama",
      model: "fake-generation",
      ollama: generationClient,
      cache: false,
    } as const;

    await assertRejects(
      () =>
        table.aiRAG("row", "i", "text", 3, {
          embeddingColumn: "text_embeddings",
          embeddings,
          generation,
        }),
      Error,
      "must contain numeric vectors",
    );
    expect(client.requests).toEqual(0);
    expect(generations).toEqual(0);
    expect((await table.getTypes()).text_embeddings).toEqual("GEOMETRY('EPSG:3857')");
    await assertPreserved(["text_embeddings"]);
  } finally {
    await sdb.close();
  }
});

test("audio vectors and transcript keywords retrieve different clips and ground the answer in text alone", async () => {
  const sdb = new SimpleDB();
  try {
    const inputs: unknown[] = [];
    const embeddings = {
      provider: "ollama",
      model: "audio-test",
      cache: false,
      ollama: {
        embeddingEndpoint: "http://audio.local",
        async embed({ input }: { input: unknown }) {
          inputs.push(input);
          return { embeddings: [[1, 0]] };
        },
      },
    } as const;
    writeFileSync("recording.wav", "audio bytes");
    const clips = sdb.newTable("clips").loadArray(
      [
        {
          clipId: "semantic",
          path: "recording.wav",
          transcript: "A local energy project",
          transcript_embeddings: [0, 1],
        },
        {
          clipId: "keyword",
          path: "missing.wav",
          transcript: "A subsidy for the project",
          transcript_embeddings: [1, 0],
        },
      ],
      { columnTypes: { transcript_embeddings: "FLOAT[2]" } },
    );
    await clips
      .aiEmbeddings("path", "audioVector", { file: true, embeddings, errorColumn: "error" })
      .run();
    expect(inputs).toEqual([{ audio: Buffer.from("audio bytes").toString("base64") }]);
    expect(await clips.getValues("audioVector")).toEqual([[1, 0], null]);
    inputs.length = 0;

    const options = { embeddingColumn: "audioVector", embeddings };
    const matches = clips.hybridSearch("subsidy", "clipId", "transcript", 2, {
      ...options,
      outputTable: "matches",
      vectorSimilarityColumn: "similarity",
      bm25ScoreColumn: "keywordScore",
    });
    const rows = await matches.getData({ columns: ["clipId", "similarity", "keywordScore"] });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({ clipId: "semantic", similarity: 1, keywordScore: null });
    expect(rows[1]).toMatchObject({ clipId: "keyword", similarity: null });
    expect(rows[1].keywordScore).toBeGreaterThan(0);
    const textMatches = clips.hybridSearch("subsidy", "clipId", "transcript", 1, {
      embeddings,
      embeddingColumn: "transcript_embeddings",
      bm25: false,
      outputTable: "text_matches",
    });
    expect(await textMatches.getValues("clipId")).toEqual(["keyword"]);
    const client = createGenerationClient(() => "answer");
    await clips.aiRAG("subsidy", "clipId", "transcript", 2, {
      ...options,
      generation: { provider: "ollama", model: "generation", ollama: client.ollama, cache: false },
    });
    expect(inputs).toEqual(["subsidy", "subsidy", "subsidy"]);
    expect(client.requests).toHaveLength(1);
    const message = client.requests[0].messages?.find(({ role }) => role === "user");
    expect(message?.content).toContain("clipId: semantic\n\ntranscript:\n\nA local energy project");
    expect(message?.content).toContain(
      "clipId: keyword\n\ntranscript:\n\nA subsidy for the project",
    );
    expect(message?.content).not.toMatch(/\.wav|audioVector|transcript_embeddings/);
    expect(message?.images).toBeUndefined();
    expect(await clips.getValues("audioVector")).toEqual([[1, 0], null]);
  } finally {
    await sdb.close();
  }
});

test("aiRAG rejects conflicting scores and missing vectors before retrieval or generation", async () => {
  const sdb = new SimpleDB();
  try {
    const table = sdb.newTable("clips").loadArray([{ id: 1, text: "apple", vector: [1, 0] }], {
      columnTypes: { vector: "FLOAT[2]" },
    });
    const client = new FakeOllamaEmbeddingClient("http://scores.local", [1, 0]);
    const answer = createGenerationClient(() => "unexpected");
    for (const [options, error] of [
      [
        { embeddingColumn: "vector", bm25ScoreColumn: "VECTOR" },
        /aiRAG\(\).*"VECTOR".*removeColumns/,
      ],
      [{ embeddingColumn: "missing" }, /"missing".*aiEmbeddings/],
    ] as const) {
      await expect(
        table.aiRAG("query", "id", "text", 1, {
          ...options,
          embeddings: { provider: "ollama", model: "test", ollama: client, cache: false },
          generation: { provider: "ollama", model: "answer", ollama: answer.ollama, cache: false },
        }),
      ).rejects.toThrow(error);
    }
    expect(client.requests).toBe(0);
    expect(answer.requests).toEqual([]);
    expect(table.indexes).toEqual([]);
    expect(sdb.getTables().map(({ name }) => name)).toEqual(["clips"]);
  } finally {
    await sdb.close();
  }
});

test("vector-only RAG requires the selected text before making any model request", async () => {
  const sdb = new SimpleDB();
  try {
    const table = sdb
      .newTable()
      .loadArray([{ id: 1, vector: [1, 0] }], { columnTypes: { vector: "FLOAT[2]" } });
    const client = new FakeOllamaEmbeddingClient("http://missing-text.local", [1, 0]);
    const answer = createGenerationClient(() => "unexpected");
    await expect(
      table.aiRAG("query", "id", "transcript", 1, {
        bm25: false,
        embeddingColumn: "vector",
        embeddings: { provider: "ollama", model: "test", ollama: client, cache: false },
        generation: { provider: "ollama", model: "answer", ollama: answer.ollama, cache: false },
      }),
    ).rejects.toThrow(/Text column "transcript" does not exist/);
    expect(client.requests).toBe(0);
    expect(answer.requests).toEqual([]);
  } finally {
    await sdb.close();
  }
});

test("aiRAG accepts unique text as the row identifier", async () => {
  const sdb = new SimpleDB();
  try {
    const client = createGenerationClient(() => "answer");
    const table = sdb.newTable().loadArray(documents);
    const response = await table.aiRAG("croissant", "text", "text", 1, {
      vectorSearch: false,
      generation: { provider: "ollama", model: "generation", ollama: client.ollama, cache: false },
    });
    expect(response).toBe("answer");
    expect(client.requests[0].messages?.find(({ role }) => role === "user")?.content).toContain(
      documents[0].text,
    );
  } finally {
    await sdb.close();
  }
});

test("aiRAG shares embedding and generation usage across fresh, mixed and cached calls", async () => {
  const sdb = new SimpleDB();
  vi.useFakeTimers({ toFake: ["Date"] });
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    if (new Request(input, init).url.includes("gemini-embedding")) {
      vi.setSystemTime(Date.now() + 5);
      return Response.json({
        embeddings: [{ values: [1, 0] }],
        usageMetadata: { promptTokenCount: 10 },
      });
    }
    vi.setSystemTime(Date.now() + 20);
    return Response.json({
      candidates: [{ content: { parts: [{ text: "Alex" }] } }],
      usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 2 },
    });
  });
  try {
    const embeddings = { provider: "gemini", model: "gemini-embedding-2", apiKey: "fake" } as const;
    const metrics = { totalRequests: 3, totalCost: 0, totalUncachedCost: 0 };
    const table = sdb.newTable().loadArray([{ id: 1, text: "Alex approved it." }]);
    await table.aiEmbeddings("text", "vector", { embeddings, metrics }).run();
    const embeddingCost = metrics.totalCost;
    expect(embeddingCost).toBeGreaterThan(0);
    const ask = (systemPrompt: string) =>
      table.aiRAG("Who approved it?", "id", "text", 1, {
        embeddingColumn: "vector",
        embeddings,
        generation: { provider: "gemini", model: "gemini-3-flash", apiKey: "fake", systemPrompt },
        bm25: false,
        metrics,
      });

    expect(await ask("Answer briefly.")).toBe("Alex");
    const answerCost = metrics.totalCost - 2 * embeddingCost;
    expect(answerCost).toBeGreaterThan(0);
    expect(metrics).toMatchObject({
      totalRequests: 6,
      totalCacheHits: 0,
      totalErrors: 0,
      totalInputTokens: 50,
      totalOutputTokens: 2,
      totalDurationMs: 30,
      totalUncachedCost: metrics.totalCost,
    });

    await ask("Answer with a name.");
    expect(metrics).toMatchObject({ totalRequests: 7, totalCacheHits: 1 });
    expect(metrics.totalUncachedCost).toBeCloseTo(2 * embeddingCost + 2 * answerCost, 12);
    const freshCost = metrics.totalUncachedCost;

    await ask("Answer with a name.");
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(metrics.totalCost).toBeCloseTo(4 * embeddingCost + 3 * answerCost, 12);
    expect(metrics).toMatchObject({
      totalRequests: 7,
      totalCacheHits: 3,
      totalErrors: 0,
      totalInputTokens: 130,
      totalOutputTokens: 6,
      totalDurationMs: 80,
      totalUncachedCost: freshCost,
    });
  } finally {
    vi.useRealTimers();
    fetch.mockRestore();
    await sdb.close();
  }
});

test.each(["embedding", "answer"])("aiRAG counts a failed %s once", async (stage) => {
  const sdb = new SimpleDB();
  const embeddingClient = new FakeOllamaEmbeddingClient("http://rag.local:11434", [1, 0]);
  if (stage === "embedding") {
    vi.spyOn(embeddingClient, "embed").mockRejectedValue(new Error("Embedding failed"));
  }
  const { ollama, requests } = createGenerationClient(() => {
    throw new Error("Generation failed");
  });
  try {
    const metrics = {};
    const table = sdb.newTable().loadArray([{ id: 1, text: "Alex", vector: [1, 0] }], {
      columnTypes: { vector: "FLOAT[2]" },
    });
    await expect(
      table.aiRAG("Who?", "id", "text", 1, {
        embeddingColumn: "vector",
        embeddings: {
          provider: "ollama",
          cache: false,
          model: "test-embed",
          ollama: embeddingClient,
        },
        generation: { provider: "ollama", model: "test-gen", ollama, cache: false },
        bm25: false,
        metrics,
      }),
    ).rejects.toThrow(stage === "embedding" ? "Embedding failed" : "Generation failed");
    expect(requests).toHaveLength(stage === "embedding" ? 0 : 1);
    expect(metrics).toMatchObject({
      totalRequests: stage === "embedding" ? 1 : 2,
      totalCacheHits: 0,
      totalRetries: 0,
      totalErrors: 1,
      totalFailures: 1,
    });
  } finally {
    await sdb.close();
  }
});
