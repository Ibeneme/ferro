// Makes the two npm packages in ./release. Server programs must already be in packages/ferrojs/bin/<platform>.
// Usage: node scripts/pack.mjs [--local]   (--local copies in the server built on this computer)
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bin = path.join(root, "packages/ferrojs/bin");
const windows = process.platform === "win32";
if (process.argv.includes("--local")) {
  const name = windows ? "ferro-server.exe" : "ferro-server";
  const dir = path.join(bin, `${process.platform}-${process.arch}`);
  mkdirSync(dir, { recursive: true });
  cpSync(path.join(root, "target/release", name), path.join(dir, name));
}
const platforms = readdirSync(bin).filter((f) => f.includes("-"));
if (platforms.length === 0) throw new Error("No server programs in packages/ferrojs/bin.");
for (const platform of platforms) for (const file of readdirSync(path.join(bin, platform))) chmodSync(path.join(bin, platform, file), 0o755);
mkdirSync(path.join(root, "release"), { recursive: true });
execFileSync(windows ? "npm.cmd" : "npm", ["pack", "--workspaces", "--pack-destination", "release"], { cwd: root, stdio: "inherit", shell: windows });
console.log(`Included: ${platforms.join(", ")}`);
