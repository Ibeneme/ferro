// A production worker: receives requests from ferro-server and sends back responses.
// Frame layout and rules are in crates/ferro-server/src/ipc.rs; change both together.
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { Writable } from "node:stream";
import { pathToFileURL } from "node:url";
import { POLICY_HEADER } from "./policy.js";
import { createHandler } from "./render.js";
import { builtAssets } from "./assets.js";
import { checkTopic, encode, openSocket } from "./socket.js";

const PROTOCOL = 2;
const WINDOW = 256 * 1024;
const MAX_CHUNK = 64 * 1024;
const REQUEST = 1, RESPONSE = 2, BODY = 3, END = 4, CREDIT = 5, CANCEL = 6, ERROR = 7;
const PING = 8, PONG = 9, INVALIDATE = 10, INVALIDATED = 11, READY = 12;
const CACHE_GET = 13, CACHE_SET = 14, SUBSCRIBE = 15, UNSUBSCRIBE = 16, PUBLISH = 17;
const MAX_SAVED = 10 * 1024 * 1024;

const [address, dist] = process.argv.slice(2);
// Ctrl+C reaches the whole process group. The server decides when workers stop, by closing the socket.
process.on("SIGINT", () => {});
process.on("SIGTERM", () => {});
process.on("unhandledRejection", (error) => console.error("Unhandled promise rejection:", error));

const manifest = JSON.parse(readFileSync(path.join(dist, "manifest.json"), "utf8"));
const app = (await import(pathToFileURL(path.join(dist, "server/entry.js")).href)).default;
const sockets = new Map(app.sockets.map((s) => [s.id, s]));
const handler = createHandler(app, builtAssets(dist), {
  navigation: manifest.navigation,
  site: manifest.site,
  policy: manifest.policy,
  async prerendered(pathname) {
    const page = manifest.pages[decodeURIComponent(pathname)];
    return page && { headers: page.policy ? [[POLICY_HEADER, page.policy]] : [], body: await readFile(path.join(dist, page.file)) };
  },
});
await handler.preload();

const socket = net.connect(address);
await new Promise((resolve, reject) => socket.once("connect", resolve).once("error", reject));
socket.on("error", () => process.exit(1));
socket.on("close", () => process.exit(0));

/** stream id -> { abort, sink?, body?, socket? } */
const active = new Map();
/** Questions to the server that have no answer yet. */
const waiting = new Map();
let nextQuestion = 0;
let corked = false;

function send(kind, id, payload = "") {
  if (!corked) {
    // Everything written in this turn goes out in one system call.
    corked = true;
    socket.cork();
    setImmediate(() => {
      corked = false;
      socket.uncork();
    });
  }
  const head = Buffer.allocUnsafe(9);
  head.writeUInt32LE(Buffer.byteLength(payload), 0);
  head[4] = kind;
  head.writeUInt32LE(id, 5);
  socket.write(head);
  if (payload.length) socket.write(payload);
}

const ask = (kind, payload) =>
  new Promise((resolve) => {
    const id = nextQuestion++ >>> 0;
    waiting.set(id, resolve);
    send(kind, id, JSON.stringify(payload));
  });
const answered = (id, payload) => {
  waiting.get(id)?.(payload);
  waiting.delete(id);
};

globalThis.__ferroInvalidate = (tags) => ask(INVALIDATE, tags);
globalThis.__ferroCache = {
  async get(question) {
    const answer = (await ask(CACHE_GET, question)).toString();
    const end = answer.indexOf("\n");
    return { ...JSON.parse(answer.slice(0, end)), body: answer.slice(end + 1) };
  },
  set(head, json) {
    if (Buffer.byteLength(json) <= MAX_SAVED) send(CACHE_SET, 0, Buffer.from(`${JSON.stringify(head)}\n${json}`));
  },
};
globalThis.__ferroPublish = (topic, data) => {
  const [kind, bytes] = encode(data);
  send(PUBLISH, 0, Buffer.concat([Buffer.from(`${checkTopic(topic)}\0`), Buffer.of(kind), bytes]));
};

/** Sends a body without exceeding what the server said it can take. */
class Sink extends Writable {
  credit = WINDOW;
  waiting = null;
  constructor(id, tail) {
    super({ highWaterMark: MAX_CHUNK });
    this.id = id;
    this.tail = tail;
  }
  _write(chunk, _encoding, done) {
    while (chunk.length) {
      if (this.credit === 0) {
        this.waiting = () => this._write(chunk, _encoding, done);
        return;
      }
      const part = chunk.subarray(0, Math.min(chunk.length, this.credit, MAX_CHUNK));
      this.credit -= part.length;
      send(BODY, this.id, part);
      chunk = chunk.subarray(part.length);
    }
    done();
  }
  grant(bytes) {
    this.credit += bytes;
    const resume = this.waiting;
    this.waiting = null;
    resume?.();
  }
  _final(done) {
    const tail = this.tail?.();
    const finish = (error) => {
      if (!error) {
        send(END, this.id);
        active.delete(this.id);
      }
      done(error);
    };
    if (tail) this._write(Buffer.from(tail), null, finish);
    else finish();
  }
}

/** Upload chunks wait here until the app reads them; reading one asks the server for more. */
function requestBody(id) {
  const chunks = [];
  let ended = false;
  let wake;
  const push = (chunk) => {
    if (chunk) chunks.push(chunk);
    else ended = true;
    wake?.();
  };
  const stream = new ReadableStream(
    {
      async pull(controller) {
        while (!chunks.length && !ended) await new Promise((resolve) => (wake = resolve));
        const chunk = chunks.shift();
        if (!chunk) return controller.close();
        const credit = Buffer.allocUnsafe(4);
        credit.writeUInt32LE(chunk.length);
        send(CREDIT, id, credit);
        controller.enqueue(chunk);
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, push };
}

async function connectSocket(id, head) {
  const controller = new AbortController();
  let app;
  let isClosed = false;
  let last = Promise.resolve();
  const entry = {
    abort() {
      if (isClosed) return;
      isClosed = true;
      active.delete(id);
      controller.abort();
      last = last.then(() => app?.closed());
    },
    // One message at a time. The credit lets the server send more when this one is done.
    socket(message) {
      last = last.then(async () => {
        await app.message(message[0], message.subarray(1));
        const credit = Buffer.allocUnsafe(4);
        credit.writeUInt32LE(message.length);
        if (!isClosed) send(CREDIT, id, credit);
      });
    },
  };
  active.set(id, entry);
  const tell = (kind, payload) => void (isClosed || send(kind, id, payload));
  const transport = {
    send: (kind, bytes) => tell(BODY, Buffer.concat([Buffer.of(kind), bytes])),
    subscribe: (topic) => tell(SUBSCRIBE, topic),
    unsubscribe: (topic) => tell(UNSUBSCRIBE, topic),
    close() {
      tell(END);
      entry.abort();
    },
  };
  try {
    const request = new Request(head.url, { headers: head.headers, signal: controller.signal });
    const route = sockets.get(head.routeId);
    const result = await openSocket(route, { request, params: head.params, transport });
    if (result.refused) {
      if (!active.delete(id)) return;
      const { status, headers } = result.refused;
      send(RESPONSE, id, JSON.stringify({ status, headers: [...headers] }));
      send(BODY, id, Buffer.from(await result.refused.arrayBuffer()));
      return send(END, id);
    }
    app = result;
    // The visitor may have left while open() was running.
    if (isClosed) return void app.closed();
    send(RESPONSE, id, JSON.stringify({ status: 101, headers: [] }));
  } catch (error) {
    if (!active.delete(id)) return;
    console.error(`[${head.requestId}] ${head.routeId} (WebSocket):`, error);
    send(ERROR, id);
  }
}

async function respond(id, head) {
  const controller = new AbortController();
  const entry = { abort: () => controller.abort() };
  active.set(id, entry);
  try {
    const init = { method: head.method, headers: head.headers, signal: controller.signal };
    if (head.hasBody && head.method !== "GET" && head.method !== "HEAD") {
      entry.body = requestBody(id);
      Object.assign(init, { body: entry.body.stream, duplex: "half" });
    }
    const result = await handler.handle({
      routeId: head.routeId,
      params: head.params,
      request: new Request(head.url, init),
      cached: head.cached,
      requestId: head.requestId,
    });
    if (!active.has(id)) return void (result.body.cancel?.().catch(() => {}));
    send(RESPONSE, id, JSON.stringify({ status: result.status, headers: result.headers }));
    const { body } = result;
    const sink = (entry.sink = new Sink(id, body.tail));
    sink.on("error", () => {});
    if (body.pipe) return void body.pipe(sink);
    if (typeof body === "string" || body instanceof Uint8Array) return void sink.end(body);
    const reader = body.getReader();
    controller.signal.addEventListener("abort", () => reader.cancel().catch(() => {}));
    for (let part; !(part = await reader.read()).done; ) {
      if (sink.destroyed) return;
      if (!sink.write(part.value)) await new Promise((resolve) => sink.once("drain", resolve).once("close", resolve));
    }
    if (!sink.destroyed) sink.end();
  } catch (error) {
    if (!active.delete(id)) return;
    if (!controller.signal.aborted) console.error(`[${head.requestId}] ${head.routeId}:`, error);
    send(ERROR, id);
  }
}

function receive(kind, id, payload) {
  const entry = active.get(id);
  switch (kind) {
    case REQUEST: {
      const head = JSON.parse(payload.toString());
      return void (head.socket ? connectSocket : respond)(id, head);
    }
    case BODY:
      // Copied, because the app may keep it after the read buffer is reused.
      if (entry?.socket) return entry.socket(Buffer.from(payload));
      return entry?.body?.push(new Uint8Array(payload));
    case END:
      return entry?.body?.push(null);
    case CREDIT:
      return entry?.sink?.grant(payload.readUInt32LE());
    case CANCEL:
      active.delete(id);
      entry?.abort();
      entry?.sink?.destroy();
      return;
    case INVALIDATED:
      return answered(id);
    case CACHE_GET:
      return answered(id, Buffer.from(payload));
    case PING: {
      const rss = Buffer.allocUnsafe(8);
      rss.writeBigUInt64LE(BigInt(process.memoryUsage.rss()));
      return send(PONG, 0, rss);
    }
  }
}

let pending = Buffer.alloc(0);
socket.on("data", (data) => {
  pending = pending.length ? Buffer.concat([pending, data]) : data;
  let offset = 0;
  while (pending.length - offset >= 9) {
    const length = pending.readUInt32LE(offset);
    if (pending.length - offset - 9 < length) break;
    const start = offset + 9;
    receive(pending[offset + 4], pending.readUInt32LE(offset + 5), pending.subarray(start, start + length));
    offset = start + length;
  }
  pending = pending.subarray(offset);
});

send(READY, 0, JSON.stringify({ protocol: PROTOCOL }));
