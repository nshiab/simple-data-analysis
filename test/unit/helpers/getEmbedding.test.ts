import { afterEach, expect, test, vi } from "vite-plus/test";
import {
  getEmbeddingIdentity,
  getGeminiEmbedding,
  getOllamaEmbedding,
} from "@nshiab/journalism-ai";
import resolveEmbeddingOptions from "../../../src/helpers/resolveEmbeddingOptions.ts";
import getEmbedding from "../../../src/helpers/getEmbedding.ts";

vi.mock("@nshiab/journalism-ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@nshiab/journalism-ai")>()),
  getGeminiEmbedding: vi.fn(),
  getOllamaEmbedding: vi.fn(),
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

test("explicit Google and environment defaults use the same backend for dispatch and identity", async () => {
  vi.stubEnv("AI_EMBEDDINGS_PROVIDER", "gemini");
  vi.stubEnv("OLLAMA", "true");
  vi.stubEnv("AI_EMBEDDINGS_MODEL", "configured-model");
  vi.stubEnv("AI_PROJECT", "test-project");
  vi.stubEnv("AI_LOCATION", "global");
  await getEmbedding("news");
  const ambient = vi.mocked(getGeminiEmbedding).mock.calls[0][1];
  expect(ambient).not.toHaveProperty("provider");
  expect(ambient).not.toHaveProperty("verbose");
  expect(ambient).not.toHaveProperty("logProgress");
  expect(getEmbeddingIdentity({ ...ambient, provider: "gemini" })).toEqual(
    getEmbeddingIdentity(resolveEmbeddingOptions()),
  );
  expect(getEmbeddingIdentity(resolveEmbeddingOptions())).toMatchObject({
    backend: "vertex",
    model: "configured-model",
  });
  vi.stubEnv("AI_EMBEDDINGS_PROVIDER", "ollama");
  const embeddings = { provider: "gemini", apiKey: "fake-key" } as const;
  await getEmbedding("news", { embeddings });
  const explicit = vi.mocked(getGeminiEmbedding).mock.calls[1][1];
  expect(explicit).toMatchObject({ apiKey: "fake-key", vertex: false });
  expect(explicit).not.toHaveProperty("ollama");
  expect(getEmbeddingIdentity(resolveEmbeddingOptions(embeddings)).backend).toBe("gemini-api");
  expect(getOllamaEmbedding).not.toHaveBeenCalled();
});

test("legacy Ollama selection, provider validation and explicit overrides", async () => {
  vi.stubEnv("AI_EMBEDDINGS_PROVIDER", undefined);
  vi.stubEnv("OLLAMA", "true");
  await getEmbedding("news");
  const options = vi.mocked(getOllamaEmbedding).mock.calls[0][1];
  expect(options).not.toHaveProperty("provider");
  expect(options).not.toHaveProperty("verbose");
  expect(options).not.toHaveProperty("logProgress");
  expect(options).not.toHaveProperty("apiKey");
  vi.stubEnv("AI_EMBEDDINGS_PROVIDER", "invalid");
  await expect(getEmbedding("news")).rejects.toThrow(/AI_EMBEDDINGS_PROVIDER/);
  await getEmbedding("news", {
    embeddings: { provider: "ollama", model: "local", contextWindow: 8192 },
  });
  expect(vi.mocked(getOllamaEmbedding).mock.calls[1][1]).toMatchObject({
    model: "local",
    contextWindow: 8192,
  });
  expect(getGeminiEmbedding).not.toHaveBeenCalled();
});
