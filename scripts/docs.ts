import {
  copyFileSync,
  cpSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import pkg from "../package.json" with { type: "json" };
import config from "../typedoc.json" with { type: "json" };

const repository = pkg.repository.url
  .replace("https://github.com/", "https://raw.githubusercontent.com/")
  .replace(/\.git$/, "");
const baseUrl = `${repository}/v${pkg.version}/docs/`;

// Keep the standalone reference's images accessible without duplicating assets.
const reference = readFileSync("llm.md", "utf8").replaceAll(
  /\]\(_media\/([^)]+)\)/g,
  (_, file: string) =>
    `](${repository}/${file.startsWith("benchmark-") ? "main" : `v${pkg.version}`}/assets/${file})`,
);
writeFileSync("llm.md", reference);
rmSync("_media", { recursive: true, force: true });

const methodSections = ["SimpleDB", "SimpleTable"].map((className) => {
  const directory = `classes/${className}`;
  const methodPrefix = "Method: ";
  const links = readdirSync(`docs/${directory}`, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => entry.name)
    .sort()
    .flatMap((filename) => {
      const target = `${directory}/${filename}`;
      const heading = readFileSync(`docs/${target}`, "utf8").match(/^# (.+)$/m)?.[1];
      if (!heading?.startsWith(methodPrefix)) return [];
      const method = heading.slice(methodPrefix.length);
      return [`- [${className}.${method}](${target})`];
    });
  return [`## ${className} methods`, ...links].join("\n");
});

renameSync("docs/llms.txt", "llms.txt");
const index = [readFileSync("llms.txt", "utf8").trimEnd(), ...methodSections]
  .join("\n\n")
  .replace(/^# .+$/m, `# ${config.name} v${pkg.version}`)
  .replaceAll(/\]\(([^)]+)\)/g, (_, target: string) => `](${new URL(target, baseUrl).href})`);

writeFileSync("llms.txt", `${index}\n`);
cpSync("docs", "site", { recursive: true });
for (const file of ["llm.md", "llms.txt"]) copyFileSync(file, `site/${file}`);
