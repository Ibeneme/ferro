// Compares FerroJS with Next.js on the same pages. Linux with 4 CPUs, `wrk` and `taskset`.
// Servers use CPUs 0-1 and the load generator CPUs 2-3, so that they do not disturb each other.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, copyFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const cli = path.join(root, "packages/ferrojs/bin/ferrojs.js");
const PORT = 4600;
const SECONDS = Number(process.env.SECONDS ?? 6);
const ROUNDS = Number(process.env.ROUNDS ?? 3);
const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
// fetch() asks for gzip and reuses connections (which may have timed out during a load test) unless told otherwise.
const get = (url, headers) => fetch(url, { headers: { "accept-encoding": "identity", connection: "close", ...headers } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

for (const app of ["ferro", "next"]) for (const f of ["Table.jsx", "Counter.jsx"]) copyFileSync(path.join(here, f), path.join(here, app, f));
execFileSync("npm", ["install", "--no-audit", "--no-fund"], { cwd: path.join(here, "next"), stdio: "inherit" });
execFileSync("npx", ["next", "build"], { cwd: path.join(here, "next"), stdio: "inherit", env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" } });
cpSync(path.join(here, "next/.next/static"), path.join(here, "next/.next/standalone/.next/static"), { recursive: true });
execFileSync("node", [cli, "build"], { cwd: path.join(here, "ferro"), stdio: "inherit" });

const ferro = (workers) => () => {
  const file = path.join(here, "ferro/.ferro/build/manifest.json");
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  manifest.config.runtime.workers = workers;
  writeFileSync(file, JSON.stringify(manifest));
  return ["node", [cli, "start", "--port", String(PORT)], "ferro", { FERRO_SERVER: path.join(root, "target/release/ferro-server") }];
};
const next = (processes) => () =>
  processes === 1 ? ["node", [".next/standalone/server.js"], "next", {}] : ["node", ["cluster.js"], "next", { PROCESSES: String(processes) }];
const servers = { "FerroJS, 1 worker": ferro(1), "Next.js, 1 process": next(1), "FerroJS, 2 workers": ferro(2), "Next.js, 2 processes": next(2) };

const gzip = { "accept-encoding": "gzip" };
const pages = {
  "Static page": ["/", {}, "Static"],
  "Static page, gzip": ["/", gzip, "Static"],
  "Cached page": ["/cached/1", {}, "Cached 1"],
  "Cached page, gzip": ["/cached/1", gzip, "Cached 1"],
  "Dynamic page": ["/dynamic", { cookie: "user=ada" }, "Dynamic ada"],
};

function memory(pid) {
  // Adds each process's proportional share, so shared memory is not counted twice.
  const children = execFileSync("ps", ["-eo", "pid=,ppid="]).toString().trim().split("\n").map((l) => l.trim().split(/\s+/).map(Number));
  const all = [pid];
  for (let i = 0; i < all.length; i++) all.push(...children.filter(([, parent]) => parent === all[i]).map(([p]) => p));
  return all.reduce((sum, p) => {
    try {
      return sum + Number(/^Pss:\s+(\d+)/m.exec(readFileSync(`/proc/${p}/smaps_rollup`, "utf8"))[1]) / 1024;
    } catch {
      return sum;
    }
  }, 0);
}

function load(url, headers, seconds) {
  const args = ["-c", "2,3", "wrk", "-t2", "-c64", `-d${seconds}s`, "--latency"];
  for (const [k, v] of Object.entries(headers)) args.push("-H", `${k}: ${v}`);
  const out = execFileSync("taskset", [...args, `http://127.0.0.1:${PORT}${url}`]).toString();
  // Answers slower than wrk's 2 seconds are a result to report. Anything else means the test is broken.
  assert.doesNotMatch(out, /Non-2xx|(connect|read|write) [1-9]/, out);
  const slow = Number(/timeout (\d+)/.exec(out)?.[1] ?? 0);
  const ms = (label) => {
    const [, n, unit] = new RegExp(`${label}%\\s+([\\d.]+)(us|ms|s)`).exec(out);
    return n * { us: 0.001, ms: 1, s: 1000 }[unit];
  };
  return { rps: Number(/Requests\/sec:\s+([\d.]+)/.exec(out)[1]), p50: ms(50), p99: ms(99), slow };
}

const samples = [];
const extra = {};
for (let round = 0; round < ROUNDS; round++) {
  // Change the order each round, so that slow drift of the machine hits everyone.
  const order = Object.entries(servers);
  for (let i = 0; i < round; i++) order.push(order.shift());
  for (const [name, command] of order) {
    const [file, args, dir, env] = command();
    const started = performance.now();
    const child = spawn("taskset", ["-c", "0,1", file, ...args], {
      cwd: path.join(here, dir), stdio: ["ignore", "ignore", "inherit"], detached: true,
      env: { ...process.env, NODE_ENV: "production", PORT: String(PORT), HOSTNAME: "127.0.0.1", ...env },
    });
    try {
      const base = `http://127.0.0.1:${PORT}`;
      while (!(await get(`${base}/dynamic`).then((r) => r.ok, () => false))) {
        assert.ok(performance.now() - started < 30_000, `${name} did not start`);
        await sleep(10);
      }
      const e = (extra[name] ??= { start: [], idle: [], busy: [] });
      e.start.push(performance.now() - started);
      await sleep(1500);
      e.idle.push(memory(child.pid));
      for (const [page, [url, headers, expected]] of Object.entries(pages)) {
        const res = await get(base + url, headers);
        const text = (await res.text()).replaceAll("<!-- -->", "");
        assert.ok(res.ok && text.includes(expected), `${name} ${page}: ${text.slice(0, 200)}`);
        assert.equal(res.headers.get("content-encoding") ?? "", headers["accept-encoding"] ?? "", `${name} ${page} encoding`);
        load(url, headers, 3); // warm up
        samples.push({ round, server: name, page, ...load(url, headers, SECONDS) });
      }
      e.busy.push(memory(child.pid));
      if (!e.js) {
        const html = await (await get(base)).text();
        // Every script the HTML names, except those only old browsers load.
        const tags = html.match(/<[^>]+\.js[^>]*>/g).filter((tag) => !/nomodule/i.test(tag));
        const files = new Set(tags.flatMap((tag) => [...tag.matchAll(/(?:src|href)="([^"]+\.js)[^"]*"/g)].map((m) => m[1])));
        e.js = 0;
        for (const f of files) e.js += gzipSync(Buffer.from(await (await get(base + f)).arrayBuffer())).length / 1024;
        e.html = gzipSync(html).length / 1024;
      }
    } finally {
      process.kill(-child.pid, "SIGTERM");
      await new Promise((r) => (child.exitCode === null && child.signalCode === null ? child.on("exit", r) : r()));
      await sleep(500);
    }
  }
}

const names = Object.keys(servers);
const table = (title, rows) => `### ${title}\n\n| | ${names.join(" | ")} |\n|---|${names.map(() => "---:").join("|")}|\n${rows.map((r) => `| ${r.join(" | ")} |`).join("\n")}\n`;
const each = (key, digits) => Object.keys(pages).map((page) => [page, ...names.map((n) => {
  const values = samples.filter((s) => s.server === n && s.page === page).map((s) => s[key]);
  const f = (v) => (digits ? v.toFixed(digits) : Math.round(v).toLocaleString("en"));
  return `${f(median(values))} (${f(Math.min(...values))}–${f(Math.max(...values))})`;
})]);
const one = (label, get) => [label, ...names.map((n) => get(extra[n]))];
const report = [
  `Node ${process.version}, Next.js 16.5.3, React 19.3.1, ${os.cpus()[0].model}, ${os.cpus().length} CPUs, Linux ${os.release()}.`,
  `${ROUNDS} rounds of ${SECONDS}s, 64 connections. Median (lowest–highest).\n`,
  table("Requests per second (higher is better)", each("rps", 0)),
  table("Median time in ms (lower is better)", each("p50", 2)),
  table("Slowest 1% in ms (lower is better)", each("p99", 2)),
  table("Other", [
    ["Answers that took over 2 seconds, all rounds", ...names.map((n) => samples.filter((s) => s.server === n).reduce((sum, s) => sum + s.slow, 0))],
    one("Start until first answer, ms", (e) => Math.round(median(e.start))),
    one("Memory at rest, MB", (e) => Math.round(median(e.idle))),
    one("Memory after load, MB", (e) => Math.round(median(e.busy))),
    one("JavaScript named in the HTML of a page with one button, KB gzip", (e) => e.js.toFixed(1)),
    one("HTML of that page, KB gzip", (e) => e.html.toFixed(1)),
  ]),
].join("\n");
mkdirSync(path.join(here, "results"), { recursive: true });
writeFileSync(path.join(here, "results/latest.json"), JSON.stringify({ samples, extra }, null, 1));
writeFileSync(path.join(here, "results/latest.md"), report);
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
