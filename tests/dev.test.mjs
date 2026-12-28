// The development server must behave like production, plus update when files change.
import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { copyApp, dev } from "./helpers.mjs";

let dir;
let app;
before(async () => {
  dir = await copyApp("dev");
  app = await dev(dir, 4300 + (process.pid % 500));
});
after(() => app?.stop());

const page = async (url, options) => (await app.text(url, options)).replaceAll("<!-- -->", "");
/** Files are watched, so a change needs a moment. */
async function eventually(check) {
  for (let i = 0; ; i++) {
    try {
      return await check();
    } catch (error) {
      if (i > 40) throw error;
      await sleep(100);
    }
  }
}

test("pages, parameters, data, streaming and errors", async () => {
  assert.match(await page("/"), /<h1>Home<\/h1>/);
  assert.match(await page("/docs/a/b"), /docs=a\|b/);
  assert.match(await page("/posts/two%20words"), /post=two words/);
  assert.equal((await app.get("/posts/three")).status, 404);
  assert.match(await page("/dynamic?q=1", { headers: { cookie: "user=ada" } }), /user=ada q=1/);
  assert.match(await page("/stream"), /late-value/);
  const missing = await app.get("/missing");
  assert.equal(missing.status, 404);
  assert.match(await missing.text(), /custom not found/);
  const boom = await app.get("/boom");
  assert.equal(boom.status, 500);
  assert.match(await boom.text(), /secret-detail/, "developers see the real error");
});

test("API routes, redirects and middleware", async () => {
  assert.equal(await app.text("/api/echo", { method: "POST", body: "héllo" }), "héllo");
  assert.equal((await app.get("/api/echo", { method: "PUT" })).status, 405);
  assert.deepEqual((await app.get("/api/cookies")).headers.getSetCookie(), ["a=1", "b=2; Path=/"]);
  assert.equal((await app.get("/old/x")).headers.get("location"), "/posts/x");
  assert.equal((await app.get("/styled/?a=1")).headers.get("location"), "/styled?a=1");
  assert.equal((await app.get("/guard/static")).status, 303);
  assert.equal((await app.get("/guard/static", { headers: { cookie: "session=ok" } })).headers.get("x-guard"), "passed");
  assert.deepEqual(await (await app.get("/api/env")).json(), { name: "visible", node: "development" });
});

test("shared pages cannot read cookies here either", async () => {
  assert.match(await app.text("/isr-headers"), /reads request\.headers/);
  assert.match(await page("/isr/a?page=1&x=2"), /search=\?page=1</);
});

test("styles are linked in the first HTML", async () => {
  const links = [...(await page("/styled")).matchAll(/href="([^"]+\.css)"/g)].map((m) => m[1]);
  assert.equal(links.length, 3);
  const css = (await Promise.all(links.map((l) => app.text(l, { headers: { accept: "text/css" } })))).join("");
  for (const rule of [/7px/, /11px/, /rgb\(1, 2, 3\)/]) assert.match(css, rule);
});

test("editing, adding and removing pages works without a restart", async () => {
  const home = path.join(dir, "app/page.jsx");
  await writeFile(home, (await readFile(home, "utf8")).replace("Home<", "Changed<"));
  await eventually(async () => assert.match(await page("/"), /Changed/));
  await mkdir(path.join(dir, "app/fresh"));
  await writeFile(path.join(dir, "app/fresh/page.tsx"), "export default () => <p>brand new</p>;");
  await eventually(async () => assert.match(await page("/fresh"), /brand new/));
  await rm(path.join(dir, "app/fresh"), { recursive: true });
  await eventually(async () => assert.equal((await app.get("/fresh")).status, 404));
});

test("a syntax error is shown, and fixing it recovers", async () => {
  const file = path.join(dir, "app/styled/page.tsx");
  const good = await readFile(file, "utf8");
  await writeFile(file, "export default () => <p>;");
  await eventually(async () => assert.equal((await app.get("/styled")).status, 500));
  await writeFile(file, good);
  await eventually(async () => assert.equal((await app.get("/styled")).status, 200));
});

test("a forgotten \"use client\" gets a hint", async () => {
  await mkdir(path.join(dir, "app/hint"));
  await writeFile(path.join(dir, "app/hint/page.tsx"), 'export default () => <button onClick={() => alert(1)}>x</button>;');
  await eventually(async () => assert.match(await page("/hint"), /<button>x/));
  assert.match(app.log(), /app\/hint\/page\.tsx uses onClick but is not interactive.*"use client"/);
});
