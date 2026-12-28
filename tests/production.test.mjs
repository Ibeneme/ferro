// Builds the fixture app once, then checks the real Rust server and real workers over HTTP.
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { copyApp, ferro, start } from "./helpers.mjs";

let dir;
let app;
let buildOutput;

before(async () => {
  dir = await copyApp("production");
  const { code, output } = await ferro(dir, "build");
  buildOutput = output;
  assert.equal(code, 0, output);
  app = await start(dir, { runtime: { workers: 2 } });
});
after(() => app?.stop());

/** Sends bytes exactly as given; fetch() would tidy them up. */
const raw = (server, request) =>
  new Promise((resolve, reject) => {
    const { port } = new URL(server.base);
    const socket = net.connect(port, "127.0.0.1", () => socket.write(request));
    let out = "";
    socket.on("data", (d) => (out += d)).on("close", () => resolve(out)).on("error", reject);
  });
const clean = (html) => html.replaceAll("<!-- -->", "");
const page = async (url, options) => clean(await app.text(url, options));

test("the build reports modes and warns about uncached routes", () => {
  assert.match(buildOutput, /\/posts\/\[slug\]\s+static, 2 pages/);
  assert.match(buildOutput, /\/isr\/\[id\]\s+incremental/);
  assert.match(buildOutput, /\/guard\/live\s+dynamic, middleware/);
  assert.match(buildOutput, /\/styled\s+static\s+0\.0 KB/);
  assert.doesNotMatch(buildOutput, /_private/);
});

test("static pages: HTML, caching headers, compression and HEAD", async () => {
  const res = await app.get("/");
  assert.equal(res.status, 200);
  assert.match(await res.text(), /<!DOCTYPE html><html lang="en">.*<h1>Home<\/h1>/s);
  const again = await app.get("/", { headers: { "if-none-match": res.headers.get("etag") } });
  assert.equal(again.status, 304);
  const head = await app.get("/", { method: "HEAD" });
  assert.equal(await head.text(), "");
  assert.equal((await app.get("/", { method: "POST" })).status, 405);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.ok(res.headers.get("x-request-id"));
  const css = /<style[^>]*data-href="([^" ]+\.css)/.exec(await app.text("/islands"))[1];
  const asset = await app.get(css);
  assert.match(asset.headers.get("cache-control"), /immutable/);
  assert.match(asset.headers.get("content-type"), /text\/css/);
});

test("pages without interactive parts load no JavaScript", async () => {
  const html = await page("/styled");
  assert.doesNotMatch(html, /<script(?! type="speculationrules")/);
  assert.match(await page("/islands"), /<script type="module" async/);
});

test("styles: global CSS, page CSS, CSS Modules, and CSS inside islands", async () => {
  // Small stylesheets are part of the page, so nothing blocks the first view.
  const cssFor = async (url) => {
    const html = await page(url);
    assert.doesNotMatch(html, /rel="stylesheet"/);
    return [...html.matchAll(/<style[^>]*>(.*?)<\/style>/gs)].map((m) => m[1]).join("");
  };
  const styled = await cssFor("/styled");
  assert.match(styled, /margin:7px/);
  assert.match(styled, /padding:11px/);
  assert.match(styled, /color:#010203/);
  assert.match(await cssFor("/islands"), /border-top-width:5px/);
  assert.doesNotMatch(await cssFor("/"), /padding:11px/, "a page must not load styles of other pages");
});

test("public files, including spaces, accents and ranges", async () => {
  assert.equal(await app.text("/hello.txt"), "hello from public\n");
  assert.equal(await app.text("/a%20dir/%C3%A9.txt"), "spaced\n");
  const part = await app.get("/hello.txt", { headers: { range: "bytes=0-4" } });
  assert.equal(part.status, 206);
  assert.equal(await part.text(), "hello");
});

test("private files cannot be reached", async () => {
  for (const url of ["/../manifest.json", "/..%2fmanifest.json", "/%2e%2e/manifest.json", "/manifest.json", "/server/entry.js", "/.env.production"]) {
    const out = await raw(app, `GET ${url} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`);
    assert.match(out, /^HTTP\/1.1 40[04]/, url);
  }
});

test("parameters, catch-all routes, route groups and prerendered lists", async () => {
  assert.match(await page("/docs/a/b%2Fc/%C3%A9"), /docs=a\|b\/c\|é/);
  assert.match(await page("/opt"), /opt=(\[\]|<)/);
  assert.match(await page("/opt/x/y"), /opt=\[&quot;x&quot;,&quot;y&quot;\]/);
  assert.match(await page("/cart"), /cart/);
  assert.match(await page("/posts/two%20words"), /post=two words/);
  assert.equal((await app.get("/posts/three")).status, 404);
  assert.equal((await app.get("/docs")).status, 404);
});

test("not found, trailing slashes and redirects", async () => {
  const missing = await app.get("/missing");
  assert.equal(missing.status, 404);
  assert.match(await missing.text(), /custom not found/);
  const location = async (url) => {
    const res = await app.get(url);
    return `${res.status} ${res.headers.get("location")}`;
  };
  assert.equal(await location("/styled/?a=1"), "308 /styled?a=1");
  assert.equal(await location("/old/b%2Fc"), "308 /posts/b%2Fc");
  assert.equal(await location("/go"), "307 /styled");
  const evil = await raw(app, "GET //evil.com/ HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
  assert.doesNotMatch(evil, /location: \/\/evil/i);
  // Browsers read "/\\evil.com" as "//evil.com".
  const backslash = await raw(app, "GET /\\evil.com/ HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
  assert.match(backslash, /^HTTP\/1.1 400/);
});

test("dynamic pages see the visitor, and untrusted proxy headers are ignored", async () => {
  const html = await page("/dynamic?q=%3Cb%3E", { headers: { cookie: "user=ada", "x-real-ip": "6.6.6.6", "x-forwarded-for": "6.6.6.6" } });
  assert.match(html, /user=ada q=&lt;b&gt; ip=127\.0\.0\.1/);
  assert.equal((await app.get("/dynamic", { method: "POST" })).status, 405);
});

test("nested layouts load data; loading.tsx is shown first", async () => {
  const html = await page("/nested/inner");
  assert.match(html, /data-menu="nested-menu"/);
  assert.ok(html.indexOf("loading-now") < html.indexOf("inner-done"));
});

for (const encoding of ["identity", "gzip"]) {
  test(`HTML is streamed (${encoding})`, async () => {
    const started = performance.now();
    const res = await app.get("/stream", { headers: { "accept-encoding": encoding } });
    const decoder = new TextDecoder();
    let text = "";
    let shellAt;
    for await (const chunk of res.body) {
      text += decoder.decode(chunk, { stream: true });
      if (text.includes("waiting")) shellAt ??= performance.now() - started;
    }
    const total = performance.now() - started;
    assert.match(text, /late-value/);
    assert.ok(total - shellAt > 400, `shell at ${shellAt}, end at ${total}`);
  });
}

test("errors never reveal details, and match the log by ID", async () => {
  const res = await app.get("/boom");
  assert.equal(res.status, 500);
  const html = await res.text();
  assert.match(html, /custom error/);
  assert.ok(html.includes(res.headers.get("x-request-id")));
  const late = await app.get("/late-error");
  assert.equal(late.status, 200);
  const lateHtml = await late.text();
  assert.match(lateHtml, /ferro-error/);
  const api = await app.get("/api/throws");
  assert.equal(api.status, 500);
  for (const text of [html, lateHtml, await api.text()]) assert.doesNotMatch(text, /secret-detail/);
  assert.ok(app.log().includes(res.headers.get("x-request-id")) && app.log().includes("secret-detail"));
  assert.equal((await app.get("/api/throws", { method: "DELETE" })).status, 404);
});

test("metadata is in the head and safe", async () => {
  const html = await app.text("/meta");
  const head = html.slice(0, html.indexOf("</head>"));
  assert.match(head, /<title>Meta &amp; more \| Fixture<\/title>/);
  assert.match(head, /rel="canonical" href="https:\/\/example.com\/meta"/);
  assert.match(head, /property="og:image" content="https:\/\/example.com\/a.png"/);
  assert.match(head, /property="og:title" content="Meta &amp; more \| Fixture"/);
  assert.match(head, /name="twitter:card" content="summary_large_image"/);
  assert.match(head, /name="description" content="Root"/);
  assert.doesNotMatch(html, /<script>alert/);
});

test("search engines: canonical links, sitemap and robots.txt", async () => {
  const canonical = async (url) => /rel="canonical" href="([^"]+)"/.exec(await app.text(url))?.[1];
  assert.equal(await canonical("/styled"), "https://fixture.test/styled");
  assert.equal(await canonical("/dynamic?q=1"), "https://fixture.test/dynamic", "tracking parameters are left out");
  assert.equal(await canonical("/isr/a?page=2&utm=1"), "https://fixture.test/isr/a?page=2");
  assert.equal(await canonical("/missing"), undefined);
  assert.match(await app.text("/missing"), /name="robots" content="noindex"/);
  const map = await app.get("/sitemap.xml");
  assert.match(map.headers.get("content-type"), /xml/);
  const urls = [...(await map.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].replace("https://fixture.test", ""));
  for (const url of ["/", "/styled", "/posts/one", "/posts/two%20words", "/dynamic"]) assert.ok(urls.includes(url), url);
  // Not listed: protected pages, a page whose canonical address is elsewhere, and unlisted parameters.
  for (const url of urls) assert.doesNotMatch(url, /guard|meta|\[|api/);
  assert.match(await app.text("/robots.txt"), /Sitemap: https:\/\/fixture\.test\/sitemap\.xml/);
  assert.match(buildOutput, /SEO: \/styled: has 0 <h1> headings/);
  assert.match(buildOutput, /SEO: \/isr\/\[id\] is not in the sitemap/);
});

test("incremental pages: miss, hit, stale and refresh", async () => {
  const get = async (url) => {
    const res = await app.get(url);
    const text = clean(await res.text());
    return { state: res.headers.get("x-ferro-cache"), stamp: /stamp=([\d-]+)/.exec(text)?.[1], text, res };
  };
  const first = await get("/isr/a");
  assert.equal(first.state, "MISS");
  const second = await get("/isr/a");
  assert.deepEqual([second.state, second.stamp], ["HIT", first.stamp]);
  await sleep(1100);
  const stale = await get("/isr/a");
  assert.deepEqual([stale.state, stale.stamp], ["STALE", first.stamp]);
  await sleep(200);
  assert.notEqual((await get("/isr/a")).stamp, first.stamp);
  // Only the query parameters listed in cache.query count.
  const query = await get("/isr/q?page=2&utm=x");
  assert.match(query.text, /search=\?page=2</);
  assert.equal((await get("/isr/q?utm=y&page=2")).stamp, query.stamp);
  assert.notEqual((await get("/isr/q?page=3")).stamp, query.stamp);
  assert.equal((await app.get("/isr/q?page=2", { headers: { "if-none-match": query.res.headers.get("etag") } })).status, 304);
  assert.equal((await get("/isr/missing")).res.status, 404);
});

test("many visitors asking at once cause one render", async () => {
  const pages = await Promise.all(Array.from({ length: 50 }, () => page("/isr/slow")));
  assert.equal(new Set(pages).size, 1);
});

test("revalidateTag and revalidatePath take effect for all workers at once", async () => {
  const post = (body) => app.get("/api/revalidate", { method: "POST", body: JSON.stringify(body) });
  const [x, y] = [await page("/isr/x"), await page("/isr/y")];
  assert.equal((await post({ tag: "item:x" })).status, 200);
  assert.notEqual(await page("/isr/x"), x);
  assert.equal(await page("/isr/y"), y);
  await post({ path: "/isr/y" });
  assert.notEqual(await page("/isr/y"), y);
});

test("shared pages cannot read cookies, and failures are not cached", async () => {
  assert.equal((await app.get("/isr-headers", { headers: { cookie: "user=ada" } })).status, 500);
  assert.match(app.log(), /reads request\.headers, but it uses render = "incremental"/);
  assert.equal((await app.get("/isr-error")).status, 500);
  const before = app.log().split("Error: call").length;
  assert.equal((await app.get("/isr-error")).status, 500);
  await sleep(50);
  assert.ok(app.log().split("Error: call").length > before);
});

test("middleware protects static and dynamic pages", async () => {
  for (const url of ["/guard/static", "/guard/live"]) {
    const blocked = await app.get(url);
    assert.deepEqual([blocked.status, blocked.headers.get("location")], [303, "/styled"]);
    const allowed = await app.get(url, { headers: { cookie: "session=ok" } });
    assert.deepEqual([allowed.status, allowed.headers.get("x-guard")], [200, "passed"]);
    assert.match(await allowed.text(), /guarded/);
  }
});

test("middleware can answer any request: bodies, methods, cookies and environment", async () => {
  const echo = await app.get("/api/echo", { method: "POST", body: "héllo", headers: { "content-type": "text/x-test" } });
  assert.deepEqual([await echo.text(), echo.headers.get("x-type")], ["héllo", "text/x-test"]);
  assert.equal(await app.text("/api/echo"), "höla ✓");
  const wrong = await app.get("/api/echo", { method: "PUT" });
  assert.deepEqual([wrong.status, wrong.headers.get("allow")], [405, "GET, HEAD"]);
  assert.deepEqual((await app.get("/api/cookies")).headers.getSetCookie(), ["a=1", "b=2; Path=/"]);
  assert.deepEqual(await (await app.get("/api/env")).json(), { name: "visible", node: "production" });
});

test("large uploads, large downloads and event streams", async () => {
  const size = 900_000;
  const up = await app.get("/api/upload", { method: "POST", body: new Uint8Array(size) });
  assert.deepEqual(await up.json(), { n: size });
  const big = await (await app.get("/api/big")).arrayBuffer();
  assert.equal(big.byteLength, 20_000_000);
  const times = [];
  for await (const _ of (await app.get("/api/events")).body) times.push(performance.now());
  assert.ok(times.length >= 3 && times.at(-1) - times[0] > 400, "events must arrive one by one");
});

test("oversized uploads are refused, with and without a declared length", { timeout: 60_000 }, async () => {
  const limited = await start(dir, { runtime: { workers: 1 }, server: { bodyLimit: 1000 } }, "limit");
  try {
    // Refused from its declared length alone, before anything is sent.
    const early = await raw(limited, "POST /api/upload HTTP/1.1\r\nhost: x\r\ncontent-length: 2000\r\nconnection: close\r\n\r\n");
    assert.match(early, /^HTTP\/1.1 413/);
    const known = await limited.get("/api/upload", { method: "POST", body: "x".repeat(2000) });
    assert.equal(known.status, 413);
    const stream = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(3000)); c.close(); } });
    const unknown = await limited.get("/api/upload", { method: "POST", body: stream, duplex: "half" });
    assert.equal(unknown.status, 413);
    assert.equal((await limited.get("/api/upload", { method: "POST", body: "ok" })).status, 200);
  } finally {
    await limited.stop();
  }
});

test("a refused upload still gets its answer, and the connection stays usable", async () => {
  const { hostname, port } = new URL(app.base);
  const socket = net.connect(port, hostname);
  let received = "";
  socket.on("data", (d) => (received += d));
  const failed = new Promise((_, reject) => socket.on("error", reject));
  const answer = async (status) => {
    while (!received.startsWith(`HTTP/1.1 ${status}`)) {
      assert.ok(!socket.destroyed && !received.startsWith("HTTP/1.1 4") , `got ${received.slice(0, 60)}`);
      await Promise.race([failed, sleep(10)]);
    }
  };
  socket.write(`POST /api/echo HTTP/1.1\r\nhost: x\r\norigin: https://evil.com\r\ncontent-length: 200000\r\n\r\n`);
  await answer(403);
  for (let i = 0; i < 20; i++) {
    socket.write("x".repeat(10_000));
    await Promise.race([failed, sleep(5)]);
  }
  received = "";
  socket.write("GET /_ferro/health HTTP/1.1\r\nhost: x\r\n\r\n");
  await answer(200);
  socket.destroy();
});

test("forms from other websites are blocked", async () => {
  const post = (headers) => app.get("/api/echo", { method: "POST", body: "x", headers });
  assert.equal((await post({ origin: "https://evil.com" })).status, 403);
  assert.equal((await post({ origin: "null" })).status, 403);
  assert.equal((await post({ origin: app.base })).status, 200);
  assert.equal((await post({})).status, 200);
});

test("starting needs .env but not the config file, whose build tools may be gone", async () => {
  const deployed = await start(dir, {}, "deployed", { "ferrojs.config.js": 'import "a-build-tool-that-was-removed"; export default {};' });
  try {
    assert.equal((await deployed.get("/")).status, 200);
  } finally {
    await deployed.stop();
  }
});

test("a visitor who leaves stops the work", async () => {
  // One worker, because the counter lives in its memory.
  const single = await start(dir, { runtime: { workers: 1 } }, "cancel");
  try {
    const controller = new AbortController();
    const res = await single.get("/api/cancelled", { signal: controller.signal });
    await res.body.getReader().read();
    controller.abort();
    await sleep(300);
    assert.deepEqual(await (await single.get("/api/cancelled?count")).json(), { cancelled: 2 });
    await assert.rejects(single.get("/dynamic?q=slow", { signal: AbortSignal.timeout(100) }));
    await sleep(500);
    assert.doesNotMatch(single.log(), /visitor left/);
  } finally {
    await single.stop();
  }
});

test("a crashing worker is replaced and other requests continue", async () => {
  assert.equal((await app.get("/api/crash")).status, 502);
  assert.equal((await app.get("/")).status, 200);
  assert.equal((await app.get("/api/pid")).status, 200);
  for (let i = 0; i < 60 && !/ferro_workers_ready 2/.test(await app.text("/_ferro/metrics")); i++) await sleep(100);
  const metrics = await app.text("/_ferro/metrics");
  assert.match(metrics, /ferro_workers_ready 2/);
  assert.match(metrics, /ferro_worker_restarts_total [1-9]/);
});

test("a worker stuck in an endless loop is replaced", async () => {
  const single = await start(dir, { runtime: { workers: 1, hangTimeout: 1500 } }, "hang");
  try {
    const pid = await single.text("/api/pid");
    assert.equal((await single.get("/api/hang")).status, 502);
    const next = await single.text("/api/pid");
    assert.notEqual(next, pid);
    assert.throws(() => process.kill(Number(pid), 0), "the stuck process must be gone");
  } finally {
    await single.stop();
  }
});

test("overload, slow requests and rate limits get clear answers", async () => {
  const runtime = { workers: 1, concurrency: 1, maxPendingRequests: 1, requestTimeout: 1500 };
  const small = await start(dir, { runtime }, "overload");
  try {
    const codes = await Promise.all([0, 1, 2, 3].map(() => small.get("/api/slow?ms=400").then((r) => r.status)));
    assert.deepEqual(codes.sort(), [200, 200, 503, 503]);
    assert.equal((await small.get("/")).status, 200, "static pages do not need a worker");
    assert.equal((await small.get("/api/slow?ms=5000")).status, 504);
  } finally {
    await small.stop();
  }
  const strict = await start(dir, { runtime: { workers: 1 }, security: { rateLimit: { windowMs: 60_000, max: 3 } } }, "rate");
  try {
    const codes = [];
    for (let i = 0; i < 5; i++) codes.push((await strict.get("/styled")).status);
    assert.deepEqual(codes, [200, 200, 200, 429, 429]);
  } finally {
    await strict.stop();
  }
});

test("only allowed host names are answered", async () => {
  const hosted = await start(dir, { runtime: { workers: 1 }, server: { allowedHosts: ["example.com"] } }, "hosts");
  const status = (host) =>
    new Promise((resolve) => http.get(`${hosted.base}/`, { headers: { host } }, (r) => resolve(r.resume().statusCode)));
  try {
    assert.deepEqual([await status("example.com"), await status("evil.com")], [200, 421]);
  } finally {
    await hosted.stop();
  }
});

test("stopping lets running requests finish and leaves no processes behind", { skip: process.platform === "win32" }, async () => {
  const server = await start(dir, { runtime: { workers: 2 } }, "stop");
  const pid = Number(await server.text("/api/pid"));
  const slow = server.text("/api/slow?ms=700");
  await sleep(200);
  const code = server.stop();
  assert.equal(await slow, "done");
  assert.equal(await code, 0);
  await sleep(300);
  assert.throws(() => process.kill(pid, 0));
});

test("pages start with the doctype, whether or not they wait for something", async () => {
  for (const path of ["/", "/dynamic", "/stream", "/isr/1", "/nothing-here"]) {
    // Twice, because the server remembers which pages need a stream.
    for (let i = 0; i < 2; i++) assert.match(await app.text(path), /^<!DOCTYPE html><html/, path);
  }
});
