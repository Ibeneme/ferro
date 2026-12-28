// Does what a new user does: create an app from the packed files, install, check, build and run it.
// Usage: node tests/smoke.mjs <create-ferrojs.tgz> <ferrojs.tgz>
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const [create, ferrojs] = process.argv.slice(2).map((f) => (f.startsWith("http") ? f : path.resolve(f)));
const windows = process.platform === "win32";
const work = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ferro-")));
const env = { ...process.env, ...(ferrojs && { FERROJS_PACKAGE: ferrojs.startsWith("http") ? ferrojs : `file:${ferrojs}` }) };
delete env.FERRO_SERVER;
const npm = (args, cwd) => execFileSync(windows ? "npm.cmd" : "npm", args, { cwd, env, stdio: "inherit", shell: windows });

npm(["exec", "--yes", `--package=${create}`, "--", "create-ferrojs", "my-app"], work);
const app = path.join(work, "my-app");
npm(["install", "--no-audit", "--no-fund"], app);
npm(["run", "check"], app);
npm(["run", "build"], app);

const server = spawn(process.execPath, ["node_modules/ferrojs/bin/ferrojs.js", "start", "--port", "4188"], { cwd: app, env, stdio: "inherit" });
try {
  const get = (url) => fetch(`http://localhost:4188${url}`);
  for (let i = 0; !(await get("/_ferro/ready").then((r) => r.ok, () => false)); i++) {
    assert.ok(i < 100 && server.exitCode === null, "the server did not start");
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.match(await (await get("/")).text(), /Your app is running/);
  assert.match(await (await get("/blog/hello-world")).text(), /Hello, world/);
  assert.deepEqual(await (await get("/api/hello?name=Ada")).json(), { message: "Hello, Ada" });
  console.log(`\nThe new app works: ${app}`);
} finally {
  if (windows) execFileSync("taskkill", ["/pid", String(server.pid), "/T", "/F"]);
  else server.kill("SIGTERM");
}
