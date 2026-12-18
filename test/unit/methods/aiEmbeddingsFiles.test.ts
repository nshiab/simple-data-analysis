import { writeFileSync } from "node:fs";
import ollama from "ollama";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import SimpleDB from "../../../src/class/SimpleDB.ts";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const vertex = {
  provider: "gemini",
  vertex: true,
  apiKey: "test-key",
  model: "gemini-embedding-2",
} as const;

function recordVertexParts() {
  const parts: unknown[] = [];
  const request = z.object({ content: z.object({ parts: z.tuple([z.unknown()]) }) });
  vi.stubGlobal("fetch", async (_url: unknown, init?: RequestInit) => {
    if (typeof init?.body !== "string") throw new Error("Expected a JSON embedding request");
    parts.push(request.parse(JSON.parse(init.body)).content.parts[0]);
    return Response.json({ embedding: { values: [parts.length, 1] } });
  });
  return parts;
}

test("aiEmbeddings detects mixed files in row order and applies clip settings only to videos", async () => {
  const parts = recordVertexParts();
  const videoMetadata = { startOffset: "2s", endOffset: "5s", fps: 0.5 };
  const paths = ["notes.txt", "photo.PNG", "unknown.bin", "clip.mp4", "sound.MP3", "report.pdf"];
  for (const path of paths)
    writeFileSync(path, path === "notes.txt" ? "Montréal" : `bytes of ${path}`);
  const remote = "gs://reports/front-page.JPG?version=2#photo";
  const media = (path: string, mimeType: string) => ({
    inlineData: { data: Buffer.from(`bytes of ${path}`).toString("base64"), mimeType },
  });
  const sdb = new SimpleDB();
  try {
    const table = sdb.newTable().loadArray([...paths, remote].map((path) => ({ path })));
    const metrics = {};
    await table
      .aiEmbeddings("path", "vector", {
        file: { videoMetadata },
        embeddings: vertex,
        errorColumn: "error",
        metrics,
      })
      .run();
    expect(parts).toEqual([
      { text: "Montréal" },
      media("photo.PNG", "image/png"),
      { ...media("clip.mp4", "video/mp4"), videoMetadata },
      media("sound.MP3", "audio/mpeg"),
      media("report.pdf", "application/pdf"),
      { fileData: { fileUri: remote, mimeType: "image/jpeg" } },
    ]);
    expect(metrics).toMatchObject({ totalRequests: 6, totalCacheHits: 0, totalErrors: 1 });
    expect(await table.getValues("vector")).toEqual([
      [1, 1],
      [2, 1],
      null,
      [3, 1],
      [4, 1],
      [5, 1],
      [6, 1],
    ]);
    expect(await table.getValues("error")).toEqual([
      null,
      null,
      expect.stringMatching(/file\.type/i),
      null,
      null,
      null,
      null,
    ]);
  } finally {
    await sdb.close();
  }
});

test("aiEmbeddings supports explicit file types and refreshes a replaced file at the same path", async () => {
  const parts = recordVertexParts();
  const path = "notes";
  const sdb = new SimpleDB();
  try {
    const table = sdb.newTable().loadArray([{ path }]);
    writeFileSync(path, "first");
    await table.aiEmbeddings("path", "vector", { embeddings: vertex }).run();
    await table
      .removeColumns("vector")
      .aiEmbeddings("path", "vector", { file: false, embeddings: vertex })
      .run();
    await expect(
      table
        .removeColumns("vector")
        .aiEmbeddings("path", "vector", { file: true, embeddings: vertex })
        .run(),
    ).rejects.toThrow(/file\.type/i);
    const embed = () =>
      table
        .aiEmbeddings("path", "vector", {
          file: { type: "text" },
          embeddings: vertex,
        })
        .getValues("vector");
    expect(await embed()).toEqual([[2, 1]]);
    await expect(embed()).rejects.toThrow(/"vector".*removeColumns/);
    table.removeColumns("vector");
    expect(await embed()).toEqual([[2, 1]]);
    writeFileSync(path, "second");
    await expect(embed()).rejects.toThrow(/"vector".*removeColumns/);
    table.removeColumns("vector");
    expect(await embed()).toEqual([[3, 1]]);
    expect(parts).toEqual([{ text: path }, { text: "first" }, { text: "second" }]);
  } finally {
    await sdb.close();
  }
});

test("aiEmbeddings keeps configuration errors separate from row errors", async () => {
  const parts = recordVertexParts();
  const sdb = new SimpleDB();
  try {
    await expect(
      sdb
        .newTable()
        .loadArray([{ path: "image.png" }])
        .aiEmbeddings("path", "vector", {
          file: { type: "image", videoMetadata: { fps: 1 } },
          embeddings: vertex,
          errorColumn: "error",
        })
        .run(),
    ).rejects.toThrow(/videoMetadata/);
    expect(parts).toHaveLength(0);
  } finally {
    await sdb.close();
  }
});

test("aiEmbeddings caches Cloud Storage URIs by clip on Vertex", async () => {
  const parts = recordVertexParts();
  const path = "gs://reports/interview.MP4?version=1#clip";
  const sdb = new SimpleDB();
  try {
    const table = sdb.newTable().loadArray([{ path }]);
    const embed = (fps: number, cache?: boolean) =>
      table
        .aiEmbeddings("path", "vector", {
          file: { type: "auto", videoMetadata: { fps } },
          embeddings: { ...vertex, cache },
        })
        .getValues("vector");
    expect(await embed(1)).toEqual([[1, 1]]);
    table.removeColumns("vector");
    expect(await embed(1)).toEqual([[1, 1]]);
    table.removeColumns("vector");
    expect(await embed(1, false)).toEqual([[2, 1]]);
    table.removeColumns("vector");
    expect(await embed(2)).toEqual([[3, 1]]);
    expect(parts).toEqual(
      [1, 1, 2].map((fps) => ({
        fileData: { fileUri: path, mimeType: "video/mp4" },
        videoMetadata: { fps },
      })),
    );
  } finally {
    await sdb.close();
  }
});

test("aiEmbeddings forwards Cloud Storage URIs to the Gemini Developer API", async () => {
  const path = "gs://reports/report.pdf";
  const fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
    if (typeof init?.body !== "string") throw new Error("Expected JSON body");
    expect(JSON.parse(init.body)).toMatchObject({
      requests: [
        { content: { parts: [{ fileData: { fileUri: path, mimeType: "application/pdf" } }] } },
      ],
    });
    return Response.json({ embeddings: [{ values: [1, 2] }] });
  });
  vi.stubGlobal("fetch", fetch);
  const sdb = new SimpleDB();
  try {
    const values = await sdb
      .newTable()
      .loadArray([{ path }])
      .aiEmbeddings("path", "vector", { file: true, embeddings: { ...vertex, vertex: false } })
      .getValues("vector");
    expect(values).toEqual([[1, 2]]);
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally {
    await sdb.close();
  }
});

test("aiEmbeddings sends local media to Ollama and aiVectorSimilarity keeps the query literal", async () => {
  const inputs: unknown[] = [];
  const embeddings = {
    provider: "ollama",
    model: "local",
    ollama: {
      embeddingEndpoint: "http://files.example",
      async embed({ input }: { input: unknown }) {
        inputs.push(input);
        return {
          embeddings: [
            typeof input === "object" && input !== null && "image" in input ? [1, 0] : [0, 1],
          ],
        };
      },
    },
  } as const;
  writeFileSync("photo.jpg", "image");
  writeFileSync("voice.wav", "audio");
  const sdb = new SimpleDB();
  try {
    const top = await sdb
      .newTable()
      .loadArray([{ path: "photo.jpg" }, { path: "voice.wav" }])
      .aiEmbeddings("path", "vector", { file: true, embeddings })
      .aiVectorSimilarity("missing.wav", "vector", 1, { embeddings })
      .getValues("path");
    expect(top).toEqual(["voice.wav"]);
    expect(inputs).toEqual([
      { image: Buffer.from("image").toString("base64") },
      { audio: Buffer.from("audio").toString("base64") },
      "missing.wav",
    ]);
  } finally {
    await sdb.close();
  }
});

test("search reuses file vectors and never sends paths as text after a model change", async () => {
  const inputs: unknown[] = [];
  const settings = (model: string) => ({
    provider: "ollama" as const,
    model,
    cache: false,
    ollama: {
      embeddingEndpoint: "http://file-search.example",
      async embed({ input }: { input: unknown }) {
        inputs.push(input);
        return { embeddings: [[1, 0]] };
      },
    },
  });
  const sdb = new SimpleDB();
  try {
    writeFileSync("notes.txt", "document contents");
    const table = sdb.newTable().loadArray([{ id: 1, path: "notes.txt" }]);
    const index = (model: string) =>
      table
        .aiEmbeddings("path", "PATH_EMBEDDINGS", {
          file: true,
          embeddings: settings(model),
        })
        .run();
    const search = (model: string) =>
      table
        .hybridSearch("query", "id", "path", 1, {
          embeddingColumn: "path_embeddings",
          bm25: false,
          embeddings: settings(model),
        })
        .getValues("id");
    await index("first");
    expect(await search("first")).toEqual([1]);
    await expect(
      table
        .aiEmbeddings("path", "path_embeddings", { file: true, embeddings: settings("second") })
        .run(),
    ).rejects.toThrow(/"path_embeddings".*removeColumns/);
    expect(await search("second")).toEqual([1]);
    expect(
      await table
        .aiVectorSimilarity("query", "path_embeddings", 1, {
          embeddings: settings("second"),
        })
        .getValues("id"),
    ).toEqual([1]);
    expect(inputs).toEqual(["document contents", "query", "query", "query"]);
    table.removeColumns("path_embeddings");
    await index("second");
    expect(await search("second")).toEqual([1]);
    expect(inputs.slice(4)).toEqual(["document contents", "query"]);
  } finally {
    await sdb.close();
  }
});

test.each(["hybridSearch", "aiVectorSimilarity"])(
  "%s can search a named result without re-embedding its files",
  async (method) => {
    const parts = recordVertexParts();
    const sdb = new SimpleDB();
    try {
      writeFileSync("document.txt", "contents");
      const embeddings = { ...vertex, cache: false };
      const source = sdb.newTable().loadArray([{ id: 1, path: "document.txt" }]);
      await source.aiEmbeddings("path", "path_embeddings", { file: true, embeddings }).run();
      const options = { embeddings, outputTable: "result" };
      const result =
        method === "hybridSearch"
          ? source.hybridSearch("query", "id", "path", 1, {
              embeddingColumn: "path_embeddings",
              ...options,
              bm25: false,
            })
          : source.aiVectorSimilarity("query", "path_embeddings", 1, options);
      await result.run();
      expect(
        await result
          .hybridSearch("follow-up", "id", "path", 1, {
            embeddingColumn: "path_embeddings",
            bm25: false,
            embeddings,
          })
          .getValues("id"),
      ).toEqual([1]);
      expect(parts).toEqual([{ text: "contents" }, { text: "query" }, { text: "follow-up" }]);
      expect(await sdb.getTableNames()).not.toContain("__sda_embedding_column_metadata");
    } finally {
      await sdb.close();
    }
  },
);

test.each(["explicit", "environment"])(
  "aiEmbeddings forwards PDF and video with %s Ollama selection",
  async (selection) => {
    vi.stubEnv("AI_EMBEDDINGS_PROVIDER", selection === "explicit" ? "gemini" : "ollama");
    vi.stubEnv("AI_EMBEDDINGS_MODEL", "local");
    writeFileSync("report.pdf", "report");
    writeFileSync("clip.mp4", "clip");
    const embed = vi.spyOn(ollama, "embed").mockRejectedValue(new Error("Model rejected file"));
    const embeddings = selection === "explicit" ? { provider: "ollama" as const } : undefined;
    const sdb = new SimpleDB();
    try {
      const table = sdb.newTable().loadArray([{ path: "report.pdf" }, { path: "clip.mp4" }]);
      await table
        .aiEmbeddings("path", "vector", { file: {}, embeddings, errorColumn: "error" })
        .run();
      expect(await table.getValues("vector")).toEqual([null, null]);
      expect(await table.getValues("error")).toEqual([
        expect.stringMatching(/Model rejected file/),
        expect.stringMatching(/Model rejected file/),
      ]);
      expect(embed).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ input: { pdf: Buffer.from("report").toString("base64") } }),
      );
      expect(embed).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ input: { video: Buffer.from("clip").toString("base64") } }),
      );
      await expect(
        table
          .aiEmbeddings("path", "other", {
            file: { type: "video", videoMetadata: { fps: 1 } },
            embeddings,
          })
          .run(),
      ).rejects.toThrow(/videoMetadata/);
      expect(embed).toHaveBeenCalledTimes(2);
    } finally {
      await sdb.close();
    }
  },
);
