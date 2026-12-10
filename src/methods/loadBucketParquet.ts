import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type SimpleTable from "../class/SimpleTable.ts";

type LoadBucketOptions = NonNullable<Parameters<SimpleTable["loadBucket"]>[1]>;

const scope = "https://www.googleapis.com/auth/devstorage.read_only";

export default async function loadBucketParquet(
  table: SimpleTable,
  source: string,
  { project, bucket, credentials, columns, conditions }: LoadBucketOptions,
): Promise<boolean> {
  const projectId = project ?? process.env.BUCKET_PROJECT;
  const bucketName = bucket ?? process.env.BUCKET_NAME;
  if (!projectId || !bucketName) return false;

  await table.sdb.start();
  const connection = table.sdb.connection;
  const cache = await connection.run("SELECT current_setting('enable_external_file_cache')");
  try {
    // DuckDB shares cached remote bytes across connections, regardless of credentials.
    if ((await cache.getRowsJS())[0][0] === true) return false;
  } finally {
    cache.closeSync();
  }

  const url = `https://storage.googleapis.com/${encodeURIComponent(bucketName)}/${encodeURIComponent(source)}`;
  const secret = `sda_bucket_${randomUUID().replaceAll("-", "")}`;
  let generation: string | null;
  try {
    const token = await getAccessToken(projectId, credentials);
    if (!token) return false;

    const metadata = await fetch(url, {
      method: "HEAD",
      headers: { Authorization: `Bearer ${token}` },
      redirect: "error",
    });
    generation = metadata.headers.get("x-goog-generation");
    const encoding =
      metadata.headers.get("x-goog-stored-content-encoding") ??
      metadata.headers.get("content-encoding");
    // Pin every range to the same generation. Transcoding may disable range reads.
    if (
      !metadata.ok ||
      !generation ||
      !/^\d+$/.test(generation) ||
      (encoding && encoding.toLowerCase() !== "identity")
    )
      return false;

    // Use the native connection and bound parameters to keep the token out of SQL logs.
    const result = await connection.run(
      `CREATE SECRET ${secret} IN connection (TYPE http, BEARER_TOKEN ?, SCOPE ?, VERIFY_SSL true)`,
      [token, url],
    );
    result.closeSync();
  } catch {
    // The existing downloader can handle objects or environments that lack direct access.
    return false;
  }

  try {
    table.loadData(`${url}?generation=${generation}`, { fileType: "parquet", columns, conditions });
    await table.run();
  } finally {
    const result = await connection.run(`DROP SECRET ${secret} FROM connection`);
    result.closeSync();
  }
  return true;
}

async function getAccessToken(
  projectId: string,
  credentials: LoadBucketOptions["credentials"],
): Promise<string | null | undefined> {
  const { GoogleAuth, JWT } = await import("google-auth-library");
  if (credentials === undefined) {
    return await new GoogleAuth({ projectId, scopes: [scope] }).getAccessToken();
  }

  if (typeof credentials === "string") {
    const key: unknown = JSON.parse(await readFile(credentials, "utf8"));
    if (
      typeof key !== "object" ||
      key === null ||
      !("client_email" in key) ||
      typeof key.client_email !== "string" ||
      !("private_key" in key) ||
      typeof key.private_key !== "string"
    )
      return undefined;
    credentials = { email: key.client_email, privateKey: key.private_key };
  }

  const { token } = await new JWT({
    email: credentials.email,
    key: credentials.privateKey,
    scopes: [scope],
  }).getAccessToken();
  return token;
}
