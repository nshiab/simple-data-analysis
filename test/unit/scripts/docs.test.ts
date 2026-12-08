import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vite-plus/test";
import pkg from "../../../package.json" with { type: "json" };

test("indexes method pages for the release and documentation archive", () => {
  const files = {
    "README.md": "# Example\n",
    LICENSE: "Example license\n",
    "llm.md": "# Reference\n",
    "docs/llms.txt": [
      "# Reference",
      "",
      "- [README](../README.md): Installation",
      "",
      "## API",
      "- [SimpleDB](classes/SimpleDB.md): SimpleDB class",
      "- [SimpleTable](classes/SimpleTable.md): SimpleTable class",
    ].join("\n"),
    "docs/classes/SimpleDB.md": "# Class: SimpleDB\n",
    "docs/classes/SimpleDB/customQuery.md": "# Method: customQuery()\n",
    "docs/classes/SimpleTable.md": "# Class: SimpleTable\n",
    "docs/classes/SimpleTable/loadData.md": "# Method: loadData()\n",
    "docs/classes/SimpleTable/getData.md":
      "# Method: getData()\n\n## Overload 1\n\n## Overload 2\n",
    "docs/classes/SimpleTable/name.md": "# Accessor: name\n",
  };
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }

  execFileSync(process.execPath, [
    fileURLToPath(new URL("../../../scripts/docs.ts", import.meta.url)),
  ]);
  const index = readFileSync("llms.txt", "utf8");
  const repository = new URL(pkg.repository.url).pathname.replace(/\.git$/, "");
  const releaseUrl = `https://raw.githubusercontent.com${repository}/v${pkg.version}`;
  const methodLinks = (root: string) => [
    `- [SimpleDB.customQuery()](${root}/docs/classes/SimpleDB/customQuery.md)`,
    `- [SimpleTable.getData()](${root}/docs/classes/SimpleTable/getData.md)`,
    `- [SimpleTable.loadData()](${root}/docs/classes/SimpleTable/loadData.md)`,
  ];
  const [databaseMethod, ...tableMethods] = methodLinks(releaseUrl);
  expect(index).toContain(`[README](${releaseUrl}/README.md)`);
  expect(index).toContain(`[SimpleDB](${releaseUrl}/docs/classes/SimpleDB.md)`);
  expect(index).toContain(`[SimpleTable](${releaseUrl}/docs/classes/SimpleTable.md)`);
  expect(index).toContain(`## SimpleDB methods\n${databaseMethod}`);
  expect(index).toContain(`## SimpleTable methods\n${tableMethods.join("\n")}`);
  expect(index).not.toContain("SimpleTable/name.md");
  expect(index.match(/\[SimpleTable\.getData\(\)\]/g)).toHaveLength(1);
  expect(readFileSync("site/llms.txt", "utf8")).toBe(index);

  execFileSync(process.execPath, [
    fileURLToPath(new URL("../../../scripts/archive-docs.ts", import.meta.url)),
    "documentation.tar.gz",
  ]);
  mkdirSync("archive");
  execFileSync("tar", ["-xf", "documentation.tar.gz", "-C", "archive"]);
  const archiveIndex = readFileSync("archive/llms.txt", "utf8");
  for (const method of methodLinks(".")) {
    expect(archiveIndex).toContain(method);
  }
  expect(readFileSync("archive/docs/classes/SimpleTable/getData.md", "utf8")).toBe(
    files["docs/classes/SimpleTable/getData.md"],
  );
});
