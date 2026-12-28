import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { parseSize, serverConfig, validate } from "../packages/ferrojs/src/config.js";
import { getCookies } from "../packages/ferrojs/src/index.js";
import { auditPages, sitemap } from "../packages/ferrojs/src/seo.js";
import { allowScripts, contentPolicy } from "../packages/ferrojs/src/policy.js";
import { mergeMetadata, resolveMetadata } from "../packages/ferrojs/src/metadata.js";
import { checkConflicts, fillPath, matchRoute, parseRoute, sortRoutes } from "../packages/ferrojs/src/routes.js";
import { copyApp, ferro } from "./helpers.mjs";

const routesFrom = (ids) => sortRoutes(ids.map((id) => ({ id, segments: parseRoute(id), file: id })));

test("the JavaScript router agrees with the Rust router", () => {
  const { routes, cases } = JSON.parse(readFileSync(new URL("routing.json", import.meta.url), "utf8"));
  assert.ok(cases.length > 10);
  const ids = routes.map((r) => r.id ?? r);
  for (const c of cases) {
    const found = matchRoute(routesFrom(ids), c.path);
    assert.equal(found?.route.id ?? null, c.route ?? null, c.path);
    if (found && c.params) assert.deepEqual({ ...found.params }, c.params, c.path);
  }
});

test("routes that match the same URLs are rejected", () => {
  assert.throws(() => checkConflicts(routesFrom(["/a/[x]", "/a/[y]"])), /match the same URLs/);
  assert.throws(() => parseRoute("/[...all]/more"), /last part/);
  assert.throws(() => parseRoute("/[bad-name]"), /Invalid folder name/);
});

test("parameters are encoded when making a path", () => {
  assert.equal(fillPath(parseRoute("/a/[x]/[...rest]"), { x: "b/c d", rest: ["1", "é"] }), "/a/b%2Fc%20d/1/%C3%A9");
});

test("sizes", () => {
  assert.equal(parseSize("50KB"), 51200);
  assert.equal(parseSize("1.5 mb"), 1572864);
  assert.equal(parseSize(10), 10);
  for (const bad of ["10", "x", "-1KB", -1, 1.5, null, {}]) assert.equal(parseSize(bad), null, String(bad));
});

test("config mistakes are explained", () => {
  assert.deepEqual(validate({ server: { port: 3000 }, runtime: { workers: "auto" } }), []);
  assert.match(validate({ servr: {} })[0], /"servr" is not a known option/);
  assert.match(validate({ server: { port: "80" } })[0], /"server.port" must be a port number/);
  assert.match(validate({ cache: 5 })[0], /must be an object/);
});

test("form protection is on unless it is turned off", () => {
  assert.equal(serverConfig({}).security.csrf, true);
  assert.equal(serverConfig({ security: { csrf: false } }).security.csrf, false);
  assert.equal(serverConfig({ runtime: { workers: "auto" } }).runtime.workers, 0);
});

test("titles use the nearest template", () => {
  const site = { title: { default: "Site", template: "%s | Site" }, description: "d" };
  assert.deepEqual(mergeMetadata([site]), { title: "Site", description: "d" });
  assert.deepEqual(mergeMetadata([site, { title: "A $& B" }]), { title: "A $& B | Site", description: "d" });
});

test("sharing previews and addresses are filled in", () => {
  const meta = resolveMetadata({ title: "T", languages: { fr: "/fr" }, openGraph: { images: ["/a.png"] } }, "https://x.com", "/p");
  assert.equal(meta.canonical, "https://x.com/p");
  assert.equal(meta.languages.fr, "https://x.com/fr");
  assert.deepEqual([meta.openGraph.title, meta.openGraph.url, meta.openGraph.images[0].url], ["T", "https://x.com/p", "https://x.com/a.png"]);
  assert.equal(resolveMetadata({ robots: "noindex" }, "https://x.com", "/p").canonical, undefined);
});

test("SEO mistakes are found and good pages are left alone", () => {
  const page = (path, body, meta) => ({ path, html: `<html lang="en">${body}</html>`, meta: resolveMetadata(meta, "https://x.com", path) });
  const exists = (p) => p === "/" || p === "/b c";
  const good = page("/", '<h1>x</h1><a href="/?a=1#b">x</a><a href="//other.com">x</a><img alt="" src="/i">', { title: "A", description: "B" });
  assert.deepEqual(auditPages([good], exists), []);
  const bad = page("/bad", '<h1>1</h1><h1>2</h1><a class="x" href="/gone">x</a><img src="/i.png">', { title: "A" });
  assert.deepEqual(auditPages([good, bad], exists), [
    "/bad: links to /gone, which does not exist.",
    "/bad: a picture has no alt text: /i.png",
    "/bad: has 2 <h1> headings; use exactly one.",
    "/bad: has no description. Add it to metadata.",
    '/, /bad have the same title: "A"',
  ]);
  assert.match(sitemap([{ url: "https://x.com/?a&b", modified: "2026-01-02" }]), /<loc>https:\/\/x\.com\/\?a&#38;b<\/loc><lastmod>2026-01-02T/);
  assert.throws(() => sitemap([{ url: "u", modified: "soon" }]), /not a date/);
});

test("cookies", () => {
  const read = (cookie) => ({ ...getCookies(new Request("http://x", { headers: { cookie } })) });
  assert.deepEqual(read('a=1; b="x y"; c=%E2%9C%93; d=%; e=f=g; bad'), { a: "1", b: "x y", c: "✓", d: "%", e: "f=g" });
});

test("types: the fixture is valid and wrong parameters are caught", async () => {
  const dir = await copyApp("types");
  const good = await ferro(dir, "check");
  assert.equal(good.code, 0, good.output);
  await writeFile(
    path.join(dir, "wrong.tsx"),
    `import { Image, Link, type LoadArgs, type PageProps } from "ferrojs";
const load = ({ params }: LoadArgs<"/a/[id]/[...rest]">) => ({ n: params.rest.length, id: params.id });
export const one = ({ params }: LoadArgs<"/a/[id]">) => params.nope;
export const two = ({ data }: PageProps<typeof load>) => <b>{data.n.toUpperCase()}</b>;
export const three = <Image src="/a.png" width={1} height={1} />;
export const four = <Link>no address</Link>;`,
  );
  const { code, output } = await ferro(dir, "check");
  assert.notEqual(code, 0);
  assert.deepEqual([...output.matchAll(/wrong\.tsx\((\d)|wrong\.tsx:(\d)/g)].map((m) => m[1] ?? m[2]).filter((v, i, a) => a.indexOf(v) === i), ["3", "4", "5", "6"], output);
});

test("security.csp", () => {
  assert.equal(contentPolicy({}), undefined);
  const policy = contentPolicy({
    security: { csp: { "connect-src": ["https://api.example.com"], "object-src": ["https://x.example"] } },
    images: { remote: ["img.example.com"] },
  });
  for (const part of ["script-src 'self';", "connect-src 'self' https://api.example.com;", "object-src https://x.example;", "blob: https://img.example.com;"]) {
    assert.ok(policy.includes(part), `${part} in ${policy}`);
  }
  assert.match(allowScripts(policy, ["'nonce-a'"]), /^script-src 'nonce-a' 'self';/);
  assert.equal(serverConfig({ security: { csp: true } }).security.csp, undefined);
  assert.throws(() => serverConfig({ security: { csp: true, headers: { "Content-Security-Policy": "x" } } }), /not both/);
  for (const bad of [{ "script-src": ["a; b"] }, { scripts: [] }, { "script-src": "x" }, "yes"]) assert.equal(validate({ security: { csp: bad } }).length, 1);
  assert.deepEqual(validate({ security: { csp: { "script-src": ["https://x.example"] } } }), []);
});
