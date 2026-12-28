// IPC spike worker. usage: node worker.mjs <uds|tcp|stdio> <json|binary> [address]
// Frame: u32le payload length, u8 kind, payload. Kind 1 = request, 2 = stream N chunks.
import net from "node:net";

const [transport, codec, address] = process.argv.slice(2);
const CHUNK = Buffer.alloc(64 * 1024, 120);
const BODY = Buffer.alloc(1024, 97);

function frame(kind, ...parts) {
  const head = Buffer.allocUnsafe(5);
  head.writeUInt32LE(parts.reduce((n, p) => n + p.length, 0), 0);
  head[4] = kind;
  return Buffer.concat([head, ...parts]);
}

function decodeBinary(b) {
  let o = 4;
  const str = () => {
    const n = b.readUInt16LE(o);
    const s = b.latin1Slice(o + 2, o + 2 + n);
    o += 2 + n;
    return s;
  };
  const req = { id: b.readUInt32LE(0), method: str(), url: str(), routeId: str(), headers: [] };
  const n = b.readUInt16LE(o);
  o += 2;
  for (let i = 0; i < n; i++) req.headers.push([str(), str()]);
  return req;
}

const RES_HEADERS = [["content-type", "text/html; charset=utf-8"], ["x-trace-id", "4bf92f3577b34da6"]];

function encodeBinary(res) {
  const b = Buffer.allocUnsafe(512);
  let o = b.writeUInt32LE(res.id, 0);
  o = b.writeUInt16LE(res.status, o);
  o = b.writeUInt16LE(res.headers.length, o);
  for (const pair of res.headers) for (const s of pair) {
    o = b.writeUInt16LE(s.length, o);
    o += b.latin1Write(s, o);
  }
  return b.subarray(0, o);
}

function handle(out, kind, payload) {
  if (kind === 2) return stream(out, payload.readUInt32LE(0));
  const req = codec === "json" ? JSON.parse(payload.toString()) : decodeBinary(payload);
  if (req.headers.length !== 12) throw new Error("bad decode");
  const res = { id: req.id, status: 200, headers: RES_HEADERS };
  const head = codec === "json" ? Buffer.from(JSON.stringify(res)) : encodeBinary(res);
  const len = Buffer.allocUnsafe(2);
  len.writeUInt16LE(head.length, 0);
  out.write(frame(1, len, head, BODY));
}

async function stream(out, count) {
  for (let i = 0; i < count; i++) {
    if (!out.write(frame(2, CHUNK))) await new Promise((r) => out.once("drain", r));
  }
}

function serve(input, out) {
  let buf = Buffer.alloc(0);
  input.on("data", (d) => {
    buf = buf.length ? Buffer.concat([buf, d]) : d;
    let o = 0;
    while (buf.length - o >= 5) {
      const n = buf.readUInt32LE(o);
      if (buf.length - o - 5 < n) break;
      handle(out, buf[o + 4], buf.subarray(o + 5, o + 5 + n));
      o += 5 + n;
    }
    buf = buf.subarray(o);
  });
  input.on("end", () => process.exit(0));
}

if (transport === "stdio") serve(process.stdin, process.stdout);
else {
  const s = transport === "uds" ? net.connect(address) : net.connect(Number(address), "127.0.0.1");
  s.setNoDelay(true);
  serve(s, s);
}
