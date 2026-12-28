import { spawn } from "node:child_process";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const cli = path.join(root, "packages/ferrojs/bin/ferrojs.js");
const exe = process.platform === "win32" ? "ferro-server.exe" : "ferro-server";
const FERRO_SERVER = process.env.FERRO_SERVER ?? path.join(root, "target/release", exe);

/** Runs a program to the end and returns its output and exit code. */
export function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, env: { ...process.env, ...options.env } });
    let output = "";
    for (const s of [child.stdout, child.stderr]) s.on("data", (d) => (output += d));
    child.on("error", reject).on("close", (code) => resolve({ code, output }));
  });
}

/** A private copy of an app inside the repository, so it finds node_modules. */
export async function copyApp(name, from = "tests/fixture") {
  const dir = path.join(root, "tests/.tmp", `${name}-${process.pid}`);
  await rm(dir, { recursive: true, force: true });
  await cp(path.join(root, from), dir, { recursive: true });
  return dir;
}

export const ferro = (dir, ...args) => run(process.execPath, [cli, ...args], { cwd: dir, env: { ...process.env, FERRO_SERVER } });

/** Starts a program and waits until `url` answers. */
async function launch(args, dir, ready, env = {}) {
  const child = spawn(process.execPath, args, { cwd: dir, env: { ...process.env, FERRO_SERVER, ...env } });
  let log = "";
  for (const s of [child.stdout, child.stderr]) s.on("data", (d) => (log += d));
  const exited = new Promise((resolve) => child.on("exit", resolve));
  let base;
  const deadline = Date.now() + 40_000;
  while (true) {
    base ??= /https?:\/\/[\w.[\]]+:\d+/.exec(log.replace(/\x1b\[\d*m/g, ""))?.[0];
    if (base && (await fetch(base + ready).then((r) => r.ok, () => false))) break;
    if (Date.now() > deadline || child.exitCode !== null) {
      child.kill();
      throw new Error(`did not start:\n${log}`);
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  return {
    base,
    child,
    exited,
    log: () => log,
    get: (url, options) => fetch(base + url, { redirect: "manual", ...options }),
    text: async (url, options) => (await fetch(base + url, { redirect: "manual", ...options })).text(),
    async stop() {
      // Windows cannot ask a program to stop, so end it together with everything it started.
      if (process.platform === "win32") await run("taskkill", ["/pid", String(child.pid), "/T", "/F"]);
      else child.kill("SIGTERM");
      return exited;
    },
  };
}

/** Runs a finished build, optionally with other settings (merged into the manifest). */
export async function start(dir, config = {}, name = "run", files = {}) {
  const copy = `${dir}-${name}`;
  await rm(copy, { recursive: true, force: true });
  await mkdir(path.join(copy, ".ferro"), { recursive: true });
  await cp(path.join(dir, ".ferro/build"), path.join(copy, ".ferro/build"), { recursive: true });
  const file = path.join(copy, ".ferro/build/manifest.json");
  const manifest = JSON.parse(await readFile(file, "utf8"));
  for (const [key, value] of Object.entries(config)) {
    manifest.config[key] = typeof value === "object" && !Array.isArray(value) ? { ...manifest.config[key], ...value } : value;
  }
  await writeFile(file, JSON.stringify(manifest));
  for (const [name, text] of Object.entries(files)) await writeFile(path.join(copy, name), text);
  return launch([cli, "start", "--port", "0"], copy, "/_ferro/ready");
}

export const dev = (dir, port) => launch([cli, "dev", "--port", String(port)], dir, "/");

/** A picture with smooth colours and sharp lines, written by hand to need no library. */
export function png(width, height, lines = true) {
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * (width * 3 + 1) + 1 + x * 3;
      const line = lines && (x ^ y) % 64 === 0 ? 90 : 0;
      rows[at] = (x * 255) / width; rows[at + 1] = (y * 255) / height; rows[at + 2] = 100 + line + ((x * 7919 + y * 104729) % 23) + (lines ? 0 : 50 * Math.sin(x / 9) * Math.cos(y / 7));
    }
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(zlib.crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}
