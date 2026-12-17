import { createRequire } from "node:module";
import { vi } from "vite-plus/test";

/** Release two concurrent requests together, after any pre-authentication pacing. */
export default function delayVertexAuthentication() {
  // Mock the copy used by the Vertex SDK, even when npm installs it separately.
  const requireJournalismAI = createRequire(import.meta.resolve("@nshiab/journalism-ai"));
  const requireVertexSDK = createRequire(requireJournalismAI.resolve("@google/genai"));
  const { GoogleAuth } = requireVertexSDK("google-auth-library") as {
    GoogleAuth: { prototype: { getRequestHeaders(): Promise<Headers> } };
  };
  const bothAuthenticating = Promise.withResolvers<void>();
  let authenticationCalls = 0;
  return vi.spyOn(GoogleAuth.prototype, "getRequestHeaders").mockImplementation(async () => {
    if (++authenticationCalls === 2) bothAuthenticating.resolve();
    await bothAuthenticating.promise;
    return new Headers({ authorization: "Bearer offline-test" });
  });
}
