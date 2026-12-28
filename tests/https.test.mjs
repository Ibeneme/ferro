// server.https against the real server: HTTP/2, HTTP/1.1, WebSockets, the way from HTTP, and new certificates.
import assert from "node:assert/strict";
import http from "node:http";
import http2 from "node:http2";
import { mkdir, rename, writeFile } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import tls from "node:tls";
import WebSocket from "ws";
import { copyApp, ferro, png, run, start } from "./helpers.mjs";

// Only this file's own certificates, on this computer.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";

const freePort = () =>
  new Promise((resolve) => {
    const server = net.createServer().listen(0, () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

let dir, app, plainPort;
async function certificate(name, common) {
  const [cert, key] = ["cert", "key"].map((kind) => path.join(dir, `${name}-${kind}.pem`));
  const { code, output } = await run("openssl", [
    "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2",
    "-subj", `/CN=${common}`, "-keyout", key, "-out", cert,
  ]);
  assert.equal(code, 0, output);
  return { cert, key };
}

before(async () => {
  dir = await copyApp("https", "tests/features");
  await mkdir(path.join(dir, "app/echo"), { recursive: true });
  await writeFile(
    path.join(dir, "app/echo/page.tsx"),
    `export const render = "dynamic";
     export const load = ({ request }: any) => ({ text: [request.url, request.headers.get("host"), request.headers.get("cookie")].join(" | ") });
     export default ({ data }: any) => <pre>{data.text}</pre>;`,
  );
  await mkdir(path.join(dir, "public"), { recursive: true });
  await writeFile(path.join(dir, "public/photo.png"), png(1200, 900));
  const built = await ferro(dir, "build");
  assert.equal(built.code, 0, built.output);
  const files = await certificate("first", "first.test");
  plainPort = await freePort();
  app = await start(dir, { runtime: { workers: 1 }, server: { https: { ...files, redirectPort: plainPort } } });
});
after(() => app?.stop());

/** One HTTP/2 request. */
const ask = (session, headers, body) =>
  new Promise((resolve, reject) => {
    const stream = session.request(headers, { endStream: body === undefined });
    const chunks = [];
    let head;
    stream.on("response", (h) => (head = h)).on("data", (d) => chunks.push(d)).on("error", reject);
    stream.on("end", () => resolve({ status: head[":status"], headers: head, body: Buffer.concat(chunks) }));
    if (body !== undefined) stream.end(body);
  });

test("HTTP/2 carries pages, files and actions, many at once", async (t) => {
  assert.match(app.base, /^https:/);
  const session = http2.connect(app.base);
  t.after(() => session.close());
  const { host } = new URL(app.base);
  const echo = await ask(session, { ":path": "/echo?a=1", cookie: ["a=1", "b=2"] });
  assert.equal(echo.status, 200);
  assert.ok(echo.body.toString().includes(`${app.base}/echo?a=1 | ${host} | a=1; b=2`), echo.body.toString());
  const all = await Promise.all(Array.from({ length: 80 }, (_, i) => ask(session, { ":path": i % 2 ? "/photo.png" : "/plain" })));
  for (const [i, answer] of all.entries()) {
    assert.equal(answer.status, 200);
    if (i % 2) assert.deepEqual(answer.body, png(1200, 900));
  }
  const head = await ask(session, { ":path": "/photo.png", ":method": "HEAD" });
  assert.deepEqual([head.status, head.body.length, head.headers["content-length"]], [200, 0, String(png(1200, 900).length)]);
  assert.equal((await ask(session, { ":path": "/plain", ":method": "POST", origin: "https://evil.example" }, "a=1")).status, 403);
  const large = "x".repeat(3_000_000);
  const began = Date.now();
  assert.equal((await ask(session, { ":path": "/plain", ":method": "POST", "content-length": large.length }, large)).status, 413);
  assert.ok(Date.now() - began < 2000, "an unwanted upload does not delay the answer");
  assert.equal((await ask(session, { ":path": "/plain" })).status, 200, "the connection still works");
});

test("HTTP/1.1 and WebSockets work too", async () => {
  assert.ok((await app.text("/echo")).includes(`${app.base}/echo`));
  const ws = new WebSocket(`${app.base.replace("https", "wss")}/live/room`);
  const first = await new Promise((resolve, reject) => ws.on("message", (d) => resolve(d.toString())).on("error", reject));
  assert.match(first, /^worker \d+$/);
  ws.close();
});

test("visitors without HTTPS are sent to it", async () => {
  const answer = await new Promise((resolve, reject) =>
    http.get({ port: plainPort, host: "127.0.0.1", path: "/plain?a=1", headers: { host: `example.com:${plainPort}` } }, resolve).on("error", reject),
  );
  assert.equal(answer.statusCode, 308);
  assert.equal(answer.headers.location, `https://example.com:${new URL(app.base).port}/plain?a=1`);
  answer.resume();
});

test("a new certificate is used without a restart, and a broken one is not", async () => {
  const name = () =>
    new Promise((resolve, reject) => {
      const socket = tls.connect({ port: new URL(app.base).port, host: "127.0.0.1" }, () => {
        resolve(socket.getPeerCertificate().subject.CN);
        socket.end();
      });
      socket.on("error", reject);
    });
  const until = async (check) => {
    for (let i = 0; i < 150 && !(await check()); i++) await sleep(100);
    assert.ok(await check(), app.log());
  };
  assert.equal(await name(), "first.test");
  await writeFile(path.join(dir, "first-cert.pem"), "not a certificate");
  await until(() => /keeping the old one/.test(app.log()));
  assert.equal(await name(), "first.test");
  const next = await certificate("second", "second.test");
  await rename(next.key, path.join(dir, "first-key.pem"));
  await rename(next.cert, path.join(dir, "first-cert.pem"));
  await until(async () => (await name()) === "second.test");
});

test("a missing certificate is explained", async () => {
  await assert.rejects(start(dir, { server: { https: { cert: "nope.pem", key: "nope.pem" } } }, "missing"), /server\.https: nope\.pem/);
});
