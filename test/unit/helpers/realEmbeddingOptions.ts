const project = process.env["AI_PROJECT"];
const location = process.env["AI_LOCATION"];
const usesVertex = Boolean(project && location);

export const hasGoogleEmbeddingCredentials = Boolean(process.env["AI_KEY"] || usesVertex);

// Use AI_LOCATION=global on Vertex so generation and embeddings share one location.
export const geminiEmbeddingOptions = {
  provider: "gemini",
  model: "gemini-embedding-2",
  cache: false,
  ...(usesVertex && { vertex: true }),
} as const;
