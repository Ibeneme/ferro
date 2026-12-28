#!/usr/bin/env node
import { cpSync, existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const stop = (message) => {
  console.error(`\n  ${message}\n`);
  process.exit(1);
};

let target = process.argv[2];
if (!target && process.stdin.isTTY) {
  const ask = createInterface({ input: process.stdin, output: process.stdout });
  target = (await ask.question("\n  What is your app called? (my-app) ")).trim();
  ask.close();
}
target ||= "my-app";
if (target.startsWith("-")) stop("Usage: create-ferrojs <app-name>");

const dir = path.resolve(target);
const name = path.basename(dir).toLowerCase().replace(/[^a-z0-9-_.]+/g, "-").replace(/^[-_.]+|-+$/g, "") || "my-app";
if (existsSync(dir) && readdirSync(dir).some((f) => f !== ".git")) stop(`The folder "${target}" already has files in it. Choose another name.`);

cpSync(path.join(here, "template"), dir, { recursive: true });
// npm leaves out files named .gitignore when publishing, so it ships under another name.
renameSync(path.join(dir, "_gitignore"), path.join(dir, ".gitignore"));

const { ferrojs } = JSON.parse(readFileSync(path.join(here, "package.json"), "utf8"));
const file = path.join(dir, "package.json");
const pkg = JSON.parse(readFileSync(file, "utf8"));
pkg.name = name;
pkg.dependencies.ferrojs = process.env.FERROJS_PACKAGE ?? ferrojs;
writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`);

const relative = path.relative(process.cwd(), dir);
console.log(`
  Created ${name}

  Next steps:
${relative ? `    cd ${/\s/.test(relative) ? `"${relative}"` : relative}\n` : ""}    npm install
    npm run dev

  Then open http://localhost:3000
`);
