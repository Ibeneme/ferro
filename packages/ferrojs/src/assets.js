import { readFileSync } from "node:fs";
import path from "node:path";

/** Looks up built file names recorded by the build. */
export function builtAssets(dist) {
  const { runtime, islands, css } = JSON.parse(readFileSync(path.join(dist, "server/assets.json"), "utf8"));
  return { runtime, island: (id) => islands[id], css: (file) => css[file] ?? [] };
}
