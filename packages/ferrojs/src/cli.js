import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const here = path.dirname(fileURLToPath(import.meta.url));
const { version } = JSON.parse(readFileSync(path.join(here, "../package.json"), "utf8"));

const HELP = `
  ferrojs ${version}

  ferrojs dev      Start the development server
  ferrojs build    Build for production
  ferrojs start    Run the production build with the Rust server
  ferrojs check    Check TypeScript types

  Options for dev and start
    --port <number>   Port to use (default 3000)
    --host <address>  Address to listen on
`;

/** Finds the Rust server for this computer. */
export function serverBinary() {
  if (process.env.FERRO_SERVER) return process.env.FERRO_SERVER;
  const name = `${process.platform}-${process.arch}`;
  const file = path.join(here, "../bin", name, process.platform === "win32" ? "ferro-server.exe" : "ferro-server");
  if (existsSync(file)) return file;
  throw new Error(
    `There is no ready-made Rust server for ${name}.\n  Build it from https://github.com/Ibeneme/ferro with "cargo build --release",\n  then set FERRO_SERVER to the path of the ferro-server program.`,
  );
}

async function start(root, { port, host }) {
  const { loadEnvFiles } = await import("./config.js");
  const dist = path.join(root, ".ferro/build");
  if (!existsSync(path.join(dist, "manifest.json"))) throw new Error('No build found. Run "npm run build" first.');
  // Settings were saved by the build. The config file may need build tools that are no longer installed.
  loadEnvFiles(root, "production");
  const args = ["--dist", dist, "--node", process.execPath, "--worker", path.join(here, "worker.js")];
  if (port !== undefined) args.push("--port", String(port));
  if (host !== undefined) args.push("--host", host);
  // Replaces this process with the server, which saves its memory and delivers stop signals directly.
  // Not on Windows, and only in newer Node.js versions.
  if (process.execve && process.platform !== "win32") {
    const program = path.resolve(serverBinary());
    process.chdir(root);
    process.removeAllListeners("warning").on("warning", () => {}); // "execve is experimental"
    process.execve(program, [program, ...args], process.env);
  }
  const child = spawn(serverBinary(), args, { stdio: "inherit", cwd: root });
  // Ctrl+C reaches the child directly. Other signals must be passed on.
  process.on("SIGINT", () => {});
  process.on("SIGTERM", () => child.kill("SIGTERM"));
  const code = await new Promise((resolve, reject) => child.on("error", reject).on("exit", (c, signal) => resolve(c ?? (signal ? 1 : 0))));
  process.exit(code);
}

export async function main(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      port: { type: "string", short: "p" }, host: { type: "string", short: "H" },
      help: { type: "boolean", short: "h" }, version: { type: "boolean", short: "v" },
    },
  });
  if (values.version) return console.log(version);
  const [command] = positionals;
  if (values.help || !command) return console.log(HELP);
  let port;
  if (values.port !== undefined) {
    port = Number(values.port);
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`"${values.port}" is not a valid port.`);
  }
  const root = process.cwd();
  if (command === "dev") {
    const { startDev } = await import("./dev.js");
    const server = await startDev(root, { port, host: values.host });
    console.log(`\n  ferrojs ${version} development server`);
    server.printUrls();
    console.log("  Press Ctrl+C to stop\n");
  } else if (command === "build") {
    const { buildApp } = await import("./build.js");
    await buildApp(root);
    // The app may have opened database connections that would keep this process alive.
    process.exit(0);
  } else if (command === "start") {
    await start(root, { port, host: values.host });
  } else if (command === "check") {
    const require = createRequire(path.join(root, "package.json"));
    let tsc;
    try {
      const file = require.resolve("typescript/package.json");
      const bin = JSON.parse(readFileSync(file, "utf8")).bin;
      tsc = path.join(path.dirname(file), typeof bin === "string" ? bin : bin.tsc);
    } catch {
      throw new Error("TypeScript is not installed. Run: npm install --save-dev typescript");
    }
    process.exit(spawnSync(process.execPath, [tsc, "--noEmit"], { stdio: "inherit", cwd: root }).status ?? 1);
  } else {
    throw new Error(`Unknown command "${command}".\n${HELP}`);
  }
}
