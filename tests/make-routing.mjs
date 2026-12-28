// Regenerates tests/routing.json, the fixture shared by the Rust and JavaScript routers.
import { writeFileSync } from "node:fs";
import { parseRoute, sortRoutes } from "../packages/ferrojs/src/routes.js";

const ids = [
  "/", "/about", "/products/new", "/products/[id]", "/products/[...slug]", "/products/[id]/reviews",
  "/docs/[[...path]]", "/[lang]/home", "/files/[name]/raw",
];
const cases = [
  ["/", "/"], ["/about", "/about"], ["/about/", "/about"], ["/nope", null],
  ["/products/new", "/products/new"], ["/products/42", "/products/[id]", { id: "42" }],
  ["/products/a/b", "/products/[...slug]", { slug: ["a", "b"] }],
  ["/products/42/reviews", "/products/[id]/reviews", { id: "42" }],
  ["/products/new/reviews", "/products/[id]/reviews", { id: "new" }],
  ["/products", null], ["/docs", "/docs/[[...path]]", { path: [] }],
  ["/docs/a/b", "/docs/[[...path]]", { path: ["a", "b"] }],
  ["/en/home", "/[lang]/home", { lang: "en" }],
  ["/products/caf%C3%A9", "/products/[id]", { id: "café" }],
  ["/files/a%2Fb/raw", "/files/[name]/raw", { name: "a/b" }],
  ["/about%2F", null], ["//about", null], ["/a/../about", null], ["/products/%ff", null],
];
const routes = sortRoutes(ids.map((id) => ({ id, segments: parseRoute(id) })));
writeFileSync(
  new URL("./routing.json", import.meta.url),
  JSON.stringify({ routes, cases: cases.map(([path, route, params = {}]) => ({ path, route, params })) }, null, 2) + "\n",
);
