// Runs the app's socket.ts files. Shared by the dev server and production workers.
const MAX = 1024 * 1024;

/** [kind, bytes]: kind 0 is text and 1 is binary, as in crates/ferro-server/src/ipc.rs. */
export function encode(data) {
  const message =
    typeof data === "string" ? [0, Buffer.from(data)]
    : data instanceof ArrayBuffer ? [1, Buffer.from(data)]
    : ArrayBuffer.isView(data) ? [1, Buffer.from(data.buffer, data.byteOffset, data.byteLength)]
    : null;
  if (!message) throw new Error("A WebSocket message must be text or bytes. For objects, use JSON.stringify(value).");
  if (message[1].length > MAX) throw new Error("A WebSocket message can be at most 1 MB.");
  return message;
}

export function checkTopic(topic) {
  if (typeof topic !== "string" || !topic || topic.includes("\0")) throw new Error("A topic must be text, such as \"chat\".");
  return topic;
}

/**
 * @param transport { send(kind, bytes), close(), subscribe(topic), unsubscribe(topic) }
 * @returns { refused } or { message(kind, bytes), closed() }
 */
export async function openSocket(route, { request, params, transport }) {
  const app = (await route.load()).default;
  const socket = {
    data: {},
    send: (data) => transport.send(...encode(data)),
    close: () => transport.close(),
    subscribe: (topic) => transport.subscribe(checkTopic(topic)),
    unsubscribe: (topic) => transport.unsubscribe(checkTopic(topic)),
  };
  const report = async (run) => {
    try {
      await run();
    } catch (error) {
      console.error(`${route.file}:`, error);
    }
  };
  const refused = await app.open?.(socket, { request, params });
  if (refused instanceof Response) return { refused };
  return {
    message: (kind, bytes) => report(() => app.message?.(socket, kind === 0 ? bytes.toString() : new Uint8Array(bytes))),
    closed: () => report(() => app.close?.(socket)),
  };
}
