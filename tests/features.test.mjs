// Actions, data cache, shared cache, WebSockets and pictures, against the real server and the dev server.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import WebSocket from "ws";
import { copyApp, dev, ferro, png, start } from "./helpers.mjs";

let dir, temp, app;
before(async () => {
  dir = await copyApp("features", "tests/features");
  temp = await mkdtemp(path.join(os.tmpdir(), "ferro-features-"));
  process.env.COUNT_FILE = path.join(temp, "count");
  process.env.NOTES_FILE = path.join(temp, "notes");
  await mkdir(path.join(dir, "public"), { recursive: true });
  await writeFile(path.join(dir, "public/photo.png"), png(1200, 900));
  await writeFile(path.join(dir, "public/smooth.png"), png(1200, 900, false));
  const built = await ferro(dir, "build");
  assert.equal(built.code, 0, built.output);
  assert.match(built.output, /Prepared \d+ smaller pictures/);
  app = await start(dir, { runtime: { workers: 2 } });
});
after(async () => {
  await app?.stop();
  await rm(temp, { recursive: true, force: true });
});

const id = (name) => `/_ferro/action/${createHash("sha256").update("app/actions.ts").digest("hex").slice(0, 16)}/${name}`;
function call(server, name, args, headers = {}) {
  const body = new FormData();
  body.append("args", JSON.stringify(args));
  body.append("forms", "[]");
  return server.get(id(name), { method: "POST", body, headers: { "x-ferro-action": "1", ...headers } });
}
const form = (values) => {
  const body = new FormData();
  for (const [k, v] of Object.entries(values)) body.append(k, v);
  return body;
};

for (const mode of ["production", "development"]) {
  test(`actions in ${mode}`, async (t) => {
    const server = mode === "production" ? app : await dev(dir, 4391);
    if (server !== app) t.after(() => server.stop());
    const html = await server.text("/plain");
    assert.ok(html.includes(`action="${id("addNote")}"`) && html.includes('method="POST"'), html);

    // A normal form post, as a browser without JavaScript sends it.
    const saved = await server.get(id("addNote"), { method: "POST", body: form({ text: `hi-${mode}` }), headers: { referer: `${server.base}/plain` } });
    assert.equal(saved.status, 303);
    assert.equal(saved.headers.get("location"), `${server.base}/plain`);
    assert.ok((await server.text("/plain")).includes(`[hi-${mode}]`));
    const elsewhere = await server.get(id("addNote"), { method: "POST", body: form({ text: "x" }), headers: { referer: "https://evil.example/" } });
    assert.equal(elsewhere.headers.get("location"), "/");
    assert.equal((await server.get(id("addNote"), { method: "POST", body: form({ text: "go" }) })).headers.get("location"), "/plain?done");

    assert.deepEqual(await (await call(server, "add", [2, 3])).json(), { value: 5 });
    const signedIn = await call(server, "signIn", ["ada lovelace"], { cookie: "user=before" });
    assert.deepEqual(await signedIn.json(), { value: "before" });
    assert.equal(signedIn.headers.get("set-cookie"), "user=ada%20lovelace; Path=/; SameSite=Lax; Max-Age=60; HttpOnly");
    assert.equal(signedIn.headers.get("cache-control"), "no-store");

    assert.equal((await call(server, "missing", [])).status, 404);
    assert.equal((await call(server, "constructor", [])).status, 404);
    assert.equal((await server.get(id("add"))).status, 405);
    assert.equal((await call(server, "add", [1, 1], { origin: "https://evil.example" })).status, 403);
    assert.equal((await server.get(id("add"), { method: "POST", body: "nonsense", headers: { "x-ferro-action": "1" } })).status, 400);
    if (mode === "production") {
      const failed = await server.get(id("addNote"), { method: "POST", body: form({ text: "fail" }) });
      const text = await failed.text();
      assert.equal(failed.status, 500);
      assert.ok(!text.includes("private detail"), text);
      assert.match(server.log(), /private detail/);
    }
  });
}

test("code of actions never reaches the browser", async () => {
  const manifest = JSON.parse(await readFile(path.join(dir, ".ferro/build/manifest.json"), "utf8"));
  const scripts = Object.entries(manifest.assets).filter(([name]) => name.endsWith(".js"));
  assert.ok(scripts.length > 0);
  for (const [name, asset] of scripts) {
    const code = await readFile(path.join(dir, ".ferro/build", asset.file), "utf8");
    assert.ok(!code.includes("never-in-the-browser") && !code.includes("appendFileSync"), name);
  }
});

const story = async (server, name) => /<p>(.*?)<\/p>/.exec(await server.text(`/news/${name}`))?.[1];
const version = async (server, name) => Number(/v(\d+)/.exec(await story(server, name))[1]);

test("data is fetched once for both workers until its tag is thrown away", async () => {
  // Two workers may each start before the first result is saved.
  await Promise.all(Array.from({ length: 40 }, () => story(app, "a")));
  await sleep(100);
  const first = await version(app, "a");
  for (let i = 0; i < 20; i++) assert.equal(await version(app, "a"), first);
  assert.match(await story(app, "a"), /string/, "a Date looks the same on the first and later calls");
  const other = await version(app, "b");
  assert.equal((await call(app, "refresh", ["a"])).status, 200);
  assert.ok((await version(app, "a")) > first);
  assert.equal(await version(app, "b"), other);
  assert.equal((await app.get("/news/broken")).status, 500);
});

test("old data is used while new data is fetched", async () => {
  const first = await version(app, "old");
  assert.equal(await version(app, "old"), first);
  await sleep(200);
  assert.ok((await version(app, "old")) > first);
});

/** Opens a socket and collects its messages. */
async function connect(server, room, options) {
  const ws = new WebSocket(`${server.base.replace("http", "ws")}/live/${room}`, options);
  const messages = [];
  let wake = () => {};
  ws.on("message", (data, binary) => (messages.push(binary ? [...data] : data.toString()), wake()));
  const closed = new Promise((resolve) => ws.on("close", resolve));
  await new Promise((resolve, reject) => {
    ws.on("open", resolve).on("error", reject);
    ws.on("unexpected-response", (_, res) => reject(new Error(`status ${res.statusCode}`)));
  });
  const next = async () => {
    const limit = setTimeout(() => wake(new Error("no message")), 15_000);
    if (!messages.length) {
      const error = await new Promise((resolve) => (wake = resolve));
      if (error) throw error;
    }
    clearTimeout(limit);
    return messages.shift();
  };
  return { ws, next, closed, messages };
}

for (const mode of ["production", "development"]) {
  test(`WebSockets in ${mode}`, async (t) => {
    const server = mode === "production" ? app : await dev(dir, 4392);
    if (server !== app) t.after(() => server.stop());
    const [a, b, elsewhere] = await Promise.all([connect(server, "one"), connect(server, "one"), connect(server, "two")]);
    const workers = new Set([await a.next(), await b.next(), await elsewhere.next()]);
    if (mode === "production") assert.equal(workers.size, 2, "visitors are spread over the workers");

    a.ws.send("slow");
    a.ws.send("second");
    for (const visitor of [a, b]) assert.deepEqual([await visitor.next(), await visitor.next()], ["slow", "second"]);
    a.ws.send(Buffer.from([1, 2]));
    assert.deepEqual(await a.next(), [2, 3]);
    a.ws.send("throw");
    a.ws.send("still here");
    assert.equal(await a.next(), "still here");
    assert.equal(await b.next(), "still here");
    b.ws.send("leave");
    b.ws.send("bye");
    assert.equal(await b.closed, 1000);
    assert.equal(await a.next(), "left");
    assert.deepEqual(elsewhere.messages, []);

    // Actions and pages can publish too.
    const news = await connect(server, "news");
    await call(server, "refresh", ["7"]);
    assert.equal(await news.next(), "new:7");
    for (const { ws } of [a, elsewhere, news]) ws.close();

    await assert.rejects(connect(server, "private"), /status 401/);
    (await connect(server, "private", { headers: { cookie: "user=ada" } })).ws.close();
    await assert.rejects(connect(server, "one", { origin: "https://evil.example" }), /status 403/);
    (await connect(server, "one", { origin: server.base })).ws.close();
    await assert.rejects(connect(server, "broken"), /status 500/);
    assert.equal((await server.get("/live/one")).status, 404);
    const big = await connect(server, "one");
    big.ws.send("x".repeat(200_000));
    assert.equal(await big.closed, 1009);
  });
}

test("a visitor who stops reading is disconnected instead of filling the memory", async () => {
  const slow = await connect(app, "slow-reader");
  slow.ws.pause();
  slow.ws.send("flood");
  const watcher = await connect(app, "slow-reader");
  await watcher.next();
  for (let message; message !== "left"; ) message = await watcher.next();
  slow.ws.terminate();
  watcher.ws.close();
});

test("stopping the server closes sockets politely", async () => {
  const server = await start(dir, { runtime: { workers: 1 } }, "stop");
  const visitor = await connect(server, "one");
  const started = Date.now();
  if (process.platform === "win32") return void (visitor.ws.terminate(), await server.stop());
  const stopped = server.stop();
  assert.equal(await visitor.closed, 1001);
  await stopped;
  assert.ok(Date.now() - started < 4000);
});

test("pictures get smaller only when that helps", async () => {
  const html = await app.text("/");
  const [first] = /\/_ferro\/image\?[^ ]+/.exec(html);
  const webp = { accept: "image/webp,*/*" };
  const small = await app.get(first.replaceAll("&amp;", "&"), { headers: webp });
  assert.equal(small.headers.get("content-type"), "image/webp");
  const bytes = Buffer.from(await small.arrayBuffer());
  assert.equal(bytes.toString("latin1", 8, 12), "WEBP");
  const original = await app.get("/photo.png");
  assert.ok(bytes.length * 5 < Number(original.headers.get("content-length")));
  const again = await app.get(first.replaceAll("&amp;", "&"), { headers: { ...webp, "if-none-match": small.headers.get("etag") } });
  assert.equal(again.status, 304);
  const old = await app.get("/_ferro/image?src=%2Fphoto.png&w=640", { headers: { accept: "image/png" } });
  assert.equal(old.headers.get("content-type"), "image/png");
  assert.match(old.headers.get("vary"), /accept/);
  for (const bad of ["src=%2Fphoto.png&w=641", "src=%2F..%2Fmanifest.json&w=640", "src=https%3A%2F%2Fevil.example%2Fa.png&w=640", ""]) {
    assert.equal((await app.get(`/_ferro/image?${bad}`, { headers: webp })).status, 404, bad);
  }
});

test("pictures from other websites, and AVIF in the background", async (t) => {
  // A photo without see-through parts or a colour profile, which can become AVIF.
  const photo = Buffer.from(await (await app.get("/_ferro/image?src=%2Fsmooth.png&w=1280", { headers: { accept: "image/webp" } })).arrayBuffer());
  let asked = 0;
  const other = http.createServer((req, res) => {
    asked++;
    if (req.url === "/photo.webp?v=1") return res.end(photo);
    if (req.url === "/moved") return res.writeHead(302, { location: "/photo.webp?v=1" }).end();
    if (req.url === "/away") return res.writeHead(302, { location: "http://127.0.0.1:1/secret" }).end();
    if (req.url === "/text") return res.end("not a picture");
    if (req.url === "/huge") return void res.end(Buffer.alloc(26 * 1024 * 1024));
    res.writeHead(404).end();
  });
  await new Promise((resolve) => other.listen(0, "127.0.0.1", resolve));
  t.after(() => other.close());
  const site = `http://127.0.0.1:${other.address().port}`;
  const server = await start(dir, { runtime: { workers: 1 }, images: { remote: [site, "localhost"] } }, "pictures");
  t.after(() => server.stop());
  const get = (src, accept = "image/avif,image/webp,*/*") => server.get(`/_ferro/image?src=${encodeURIComponent(src)}&w=640`, { headers: { accept } });

  const answers = await Promise.all([1, 2, 3].map(() => get(`${site}/photo.webp?v=1`)));
  for (const a of answers) assert.equal(a.headers.get("content-type"), "image/webp");
  assert.equal(answers[0].headers.get("cache-control"), "public, max-age=60", "a smaller one follows");
  assert.equal(asked, 1, "fetched once for everyone");
  const webp = (await answers[0].arrayBuffer()).byteLength;
  let better;
  for (let i = 0; i < 200 && better?.headers.get("content-type") !== "image/avif"; i++) {
    await sleep(100);
    better = await get(`${site}/photo.webp?v=1`);
  }
  assert.equal(better.headers.get("content-type"), "image/avif");
  assert.ok((await better.arrayBuffer()).byteLength < webp);
  assert.equal((await get(`${site}/photo.webp?v=1`, "image/webp")).headers.get("content-type"), "image/webp");
  assert.equal(asked, 1);

  assert.equal((await get(`${site}/moved`)).status, 200, "redirects to a listed host");
  for (const path of ["/away", "/text", "/huge", "/missing"]) {
    const answer = await get(site + path);
    assert.equal(answer.status, 302, path);
    assert.equal(answer.headers.get("location"), site + path);
  }
  assert.match(server.log(), /127\.0\.0\.1:1\/secret is not in images\.remote/);
  // Listed only by name, so it must be on the public internet.
  assert.equal((await get("https://localhost/a.png")).status, 302);
  assert.match(server.log(), /no public address/);
  for (const bad of ["http://127.0.0.1:1/a.png", "https://evil.example/a.png", "//evil.example/a.png"]) assert.equal((await get(bad)).status, 404, bad);
});

const hasRedis = !!process.env.REDIS_URL || spawnSync("redis-server", ["--version"]).status === 0;
test("a site keeps working when the encrypted Redis address is wrong", async () => {
  process.env.FERRO_CACHE_URL = "rediss://127.0.0.1:9";
  const server = await start(dir, { runtime: { workers: 1 } }, "tls");
  delete process.env.FERRO_CACHE_URL;
  try {
    assert.equal((await server.get("/news/x")).status, 200);
    await sleep(3000);
    assert.match(server.log(), /cannot reach the shared cache/);
    assert.doesNotMatch(server.log(), /panicked/);
  } finally {
    await server.stop();
  }
});

test("machines share saved data through Redis", { skip: !hasRedis && "needs Redis" }, async (t) => {
  let redis, url = process.env.REDIS_URL, run;
  if (!url) {
    const port = await new Promise((resolve) => {
      const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
    });
    run = () => (redis = spawn("redis-server", ["--port", port, "--bind", "127.0.0.1", "--save", "", "--dir", temp], { stdio: "ignore" }));
    run();
    t.after(() => redis.kill());
    url = `redis://127.0.0.1:${port}`;
    await sleep(500);
  }
  process.env.FERRO_CACHE_URL = url;
  const machines = [await start(dir, { runtime: { workers: 1 } }, "m1"), await start(dir, { runtime: { workers: 1 } }, "m2")];
  delete process.env.FERRO_CACHE_URL;
  t.after(() => Promise.all(machines.map((m) => m.stop())));
  const [one, two] = machines;

  const first = await version(one, "s");
  await sleep(100);
  assert.equal(await version(two, "s"), first, "the second machine uses what the first one fetched");
  await call(two, "refresh", ["s"]);
  const second = await version(two, "s");
  assert.ok(second > first);
  await sleep(1500);
  assert.equal(await version(one, "s"), second, "the first machine hears about it");

  // Everyone in a room hears each message once and in order, whichever machine they are on.
  const chat = async () => {
    const visitors = [await connect(one, "far"), await connect(two, "far"), await connect(two, "far")];
    for (const visitor of visitors) await visitor.next();
    for (let i = 0; i < 50; i++) visitors[0].ws.send(`m${i}`);
    for (const visitor of visitors) for (let i = 0; i < 50; i++) assert.equal(await visitor.next(), `m${i}`);
    visitors[1].ws.send("back");
    for (const visitor of visitors) assert.equal(await visitor.next(), "back");
    await sleep(200);
    for (const visitor of visitors) assert.deepEqual(visitor.messages, []);
    for (const visitor of visitors) visitor.ws.close();
  };
  await chat();
  if (!run) return;

  // Without Redis every machine goes on alone.
  redis.kill();
  await sleep(1500);
  assert.equal(await version(one, "s"), second);
  await call(one, "refresh", ["s"]);
  const third = await version(one, "s");
  assert.ok(third > second);
  assert.equal(await version(two, "s"), second);
  assert.match(one.log(), /cannot reach the shared cache/);
  run();
  await sleep(4000);
  assert.match(one.log(), /works again/);
  assert.ok((await version(two, "s")) >= third, "what was thrown away in the meantime arrives late, not never");
  await chat();
});
