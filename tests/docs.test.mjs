// Puts every example that names its file into a new app, then type-checks and builds it. Also checks links.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { copyApp, ferro, root } from "./helpers.mjs";

const docs = path.join(root, "docs");
const pages = readdirSync(docs).filter((f) => f.endsWith(".md") && !["PROPOSAL.md", "BRIEF.md"].includes(f));

test("examples in the docs work", async () => {
  const dir = await copyApp("docs", "packages/create-ferrojs/template");
  let count = 0;
  for (const page of pages) {
    const text = readFileSync(path.join(docs, page), "utf8");
    for (const [, name, code] of text.matchAll(/```(?:tsx|ts|css)\n(?:\/\/|\/\*) ([\w./[\]-]+\.\w+)(?: \*\/)?\n([\s\S]*?)```/g)) {
      const file = path.join(dir, name);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, code);
      count++;
    }
  }
  assert.ok(count > 20, `found only ${count} examples`);
  const [check, build] = await Promise.all([ferro(dir, "check"), ferro(dir, "build")]);
  assert.equal(check.code, 0, check.output);
  assert.equal(build.code, 0, build.output);
  assert.doesNotMatch(build.output, /Warning/);
});

test("links in the docs lead somewhere", () => {
  const slug = (h) => h.toLowerCase().replace(/[^\w\- ]/g, "").replaceAll(" ", "-");
  for (const page of [...pages.map((p) => `docs/${p}`), "README.md"]) {
    const text = readFileSync(path.join(root, page), "utf8");
    for (const [, link] of text.matchAll(/\]\((?!https?:)([^)]+)\)/g)) {
      const [target, hash] = link.split("#");
      const file = target ? path.resolve(root, path.dirname(page), target) : path.join(root, page);
      assert.ok(existsSync(file), `${page} links to ${link}`);
      if (hash) assert.ok([...readFileSync(file, "utf8").matchAll(/^#+ (.+)$/gm)].some((m) => slug(m[1]) === hash), `${page}: ${link}`);
    }
  }
});
