#!/usr/bin/env node
import { cpSync, existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const here = path.dirname(fileURLToPath(import.meta.url));
const stop = (message) => {
  console.error(`\n  ${message}\n`);
  process.exit(1);
};

const usage = "Usage: create-ferrojs <app-name> [--supabase | --firebase]";
let args;
try {
  args = parseArgs({ allowPositionals: true, options: { supabase: { type: "boolean" }, firebase: { type: "boolean" } } });
} catch (error) {
  stop(`${error.message}\n  ${usage}`);
}
const { supabase, firebase } = args.values;
if (supabase && firebase) stop(`Choose one of --supabase and --firebase.\n  ${usage}`);
let target = args.positionals[0];
if (!target && process.stdin.isTTY) {
  const ask = createInterface({ input: process.stdin, output: process.stdout });
  target = (await ask.question("\n  What is your app called? (my-app) ")).trim();
  ask.close();
}
target ||= "my-app";

const dir = path.resolve(target);
const name = path.basename(dir).toLowerCase().replace(/[^a-z0-9-_.]+/g, "-").replace(/^[-_.]+|-+$/g, "") || "my-app";
if (existsSync(dir) && readdirSync(dir).some((f) => f !== ".git")) stop(`The folder "${target}" already has files in it. Choose another name.`);

cpSync(path.join(here, "template"), dir, { recursive: true });
const extra = supabase ? "with-supabase" : firebase ? "with-firebase" : null;
if (extra) {
  cpSync(path.join(here, extra), dir, { recursive: true });
  const edit = (name, from, to) => {
    const file = path.join(dir, name);
    writeFileSync(file, readFileSync(file, "utf8").replace(from, () => to));
  };
  edit("components/Header.tsx", '  { href: "/blog", name: "Blog" },\n', '  { href: "/blog", name: "Blog" },\n  { href: "/notes", name: "Notes" },\n');
  // Their packages are larger than a normal page.
  edit("ferrojs.config.ts", '"120KB"', '"200KB"');
}
// npm leaves out files named .gitignore when publishing, so it ships under another name.
renameSync(path.join(dir, "_gitignore"), path.join(dir, ".gitignore"));

const { ferrojs } = JSON.parse(readFileSync(path.join(here, "package.json"), "utf8"));
const file = path.join(dir, "package.json");
const pkg = JSON.parse(readFileSync(file, "utf8"));
pkg.name = name;
pkg.dependencies.ferrojs = process.env.FERROJS_PACKAGE ?? ferrojs;
if (supabase) pkg.dependencies["@supabase/supabase-js"] = "^2.121.0";
if (firebase) pkg.dependencies.firebase = "^13.5.1";
writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`);

const relative = path.relative(process.cwd(), dir);
console.log(`
  Created ${name}

  Next steps:
${relative ? `    cd ${/\s/.test(relative) ? `"${relative}"` : relative}\n` : ""}    npm install
    npm run dev
${extra ? "\n  Then open http://localhost:3000/notes and follow the steps there.\n" : ""}
  Then open http://localhost:3000
`);
