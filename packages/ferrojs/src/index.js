// The public API. This file also runs in the browser, so it must not import server code.
import { createElement, Suspense, use, useContext } from "react";
import { InsideIsland, RenderContext } from "./context.js";

export class NotFoundError extends Error {
  name = "NotFoundError";
}

export class RedirectError extends Error {
  name = "RedirectError";
  constructor(location, status) {
    super(`Redirect to ${location}`);
    this.location = location;
    this.status = status;
  }
}

/** Stops and shows the nearest not-found page with status 404. */
export function notFound() {
  throw new NotFoundError("Not found");
}

/** Stops and sends the visitor to another URL. 303 is right after a form submission. */
export function redirect(location, status = 303) {
  throw new RedirectError(location, status);
}

/** Reads the cookies sent with a request into a plain object. */
export function getCookies(request) {
  const cookies = Object.create(null);
  for (const pair of (request.headers.get("cookie") ?? "").split(";")) {
    const at = pair.indexOf("=");
    if (at < 1) continue;
    const value = pair.slice(at + 1).trim().replace(/^"(.*)"$/, "$1");
    try {
      cookies[pair.slice(0, at).trim()] = decodeURIComponent(value);
    } catch {
      cookies[pair.slice(0, at).trim()] = value;
    }
  }
  return cookies;
}

// The worker installs this hook. The dev server caches nothing, so there it is absent.
const invalidate = async (tags) => {
  await globalThis.__ferroInvalidate?.(tags);
};

/** Throws away every cached page that has one of these tags. */
export const revalidateTag = (...tags) => invalidate(tags);
/** Throws away the cached page at each path, for example "/blog/hello". */
export const revalidatePath = (...paths) => invalidate(paths.map((p) => `path:${decodeURI(p)}`));

const computing = new Map();

/**
 * Remembers what `fn` returns, for all visitors and all workers. `name` must be unique in the app.
 * Results are stored as JSON.
 */
export function cacheData(name, fn, { maxAge, staleWhileRevalidate = 0, tags = [] } = {}) {
  if (!Number.isInteger(maxAge) || maxAge < 0) throw new Error(`cacheData("${name}") needs { maxAge: 60 } (in seconds).`);
  const run = async (args) => {
    const json = JSON.stringify(await fn(...args));
    if (json === undefined) throw new Error(`cacheData("${name}") got undefined. Return null when there is nothing.`);
    return json;
  };
  return async (...args) => {
    // The worker installs this. In development nothing is remembered.
    const store = globalThis.__ferroCache;
    if (!store) return JSON.parse(await run(args));
    const key = `data:${name}:${JSON.stringify(args)}`;
    const seen = { key, tags: typeof tags === "function" ? tags(...args) : tags };
    const { found, stale, versions, body } = await store.get(seen);
    if (found && !stale) return JSON.parse(body);
    // Versions change when a tag is thrown away, so nobody joins work that began before that.
    // shortcut: two workers may do the same work once each, coordinate in Rust if that gets expensive
    const id = `${key}${JSON.stringify(versions)}`;
    if (!computing.has(id)) {
      const work = run(args).then((json) => {
        store.set({ ...seen, versions, policy: { maxAge, staleWhileRevalidate } }, json);
        return json;
      });
      computing.set(id, work);
      work.catch(() => {}).then(() => computing.delete(id));
    }
    const work = computing.get(id);
    if (!found) return JSON.parse(await work);
    work.catch((error) => console.error(`cacheData("${name}") could not refresh:`, error));
    return JSON.parse(body);
  };
}

const currentCall = (what) => {
  const call = globalThis.__ferroCall?.();
  if (!call) throw new Error(`${what} only works inside a "use server" function while it handles a visitor's request.`);
  return call;
};

/** The visitor's request, inside a "use server" function. */
export const getRequest = () => currentCall("getRequest()").request;

/** Sets a cookie, inside a "use server" function. Scripts cannot read it unless httpOnly is false. */
export function setCookie(name, value, { maxAge, path = "/", domain, httpOnly = true, secure, sameSite = "Lax" } = {}) {
  const call = currentCall("setCookie()");
  if (!/^[\w!#$%&'*+.^`|~-]+$/.test(name)) throw new Error(`"${name}" is not a valid cookie name.`);
  if (/[;\s]/.test(`${path}${domain ?? ""}`)) throw new Error("A cookie's path and domain cannot contain spaces or semicolons.");
  if (!["Lax", "Strict", "None"].includes(sameSite)) throw new Error('sameSite must be "Lax", "Strict" or "None".');
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${path}`, `SameSite=${sameSite}`];
  if (maxAge !== undefined) parts.push(`Max-Age=${Math.trunc(maxAge)}`);
  if (domain) parts.push(`Domain=${domain}`);
  if (httpOnly) parts.push("HttpOnly");
  if (secure ?? new URL(call.request.url).protocol === "https:") parts.push("Secure");
  call.cookies.push(parts.join("; "));
}

/** Handles a WebSocket. Export it as default from a file named socket.ts. */
export const defineSocket = (socket) => socket;

/** Sends a message to every open WebSocket that subscribed to `topic`. */
export function publish(topic, data) {
  if (!globalThis.__ferroPublish) throw new Error("publish() only works on the server.");
  globalThis.__ferroPublish(topic, data);
}

/** The secret for <script nonce={useNonce()}> when security.csp is on. Only outside "use client" components. */
export const useNonce = () => useContext(RenderContext)?.nonce;

export const defineConfig = (config) => config;
export const defineMiddleware = (middleware) => middleware;

/** A normal <a> that browsers can load early. Marks itself when it points to the current page. */
export function Link({ href, prefetch = true, ...props }) {
  const page = useContext(RenderContext);
  const inIsland = useContext(InsideIsland);
  const current = page && !inIsland && page.pathname === href ? "page" : undefined;
  return createElement("a", { href, "data-link": "", "data-prefetch": prefetch ? "" : undefined, "aria-current": current, ...props });
}

// Keep in step with crates/ferro-server/src/images.rs.
const WIDTHS = [160, 320, 480, 640, 828, 1080, 1280, 1600, 1920, 2560];

/**
 * A picture that loads fast. Your own .jpg, .png and .webp files are sent as WebP in the size
 * the screen needs. Width and height stop the page from jumping. Pictures from other websites
 * need `optimize` and their host in images.remote.
 */
export function Image({ priority = false, optimize, src, width, sizes, ...props }) {
  const sources = {};
  const isOwn = /^\/(?!\/)[^?#]+\.(jpe?g|png|webp)$/i.test(src);
  if (isOwn ? optimize !== false : optimize && /^https?:\/\//.test(src)) {
    const at = (w) => `/_ferro/image?src=${encodeURIComponent(src)}&w=${w}`;
    // Sharp screens need twice the width. Without a usual size, offer all of them.
    const enough = sizes ? WIDTHS.length : WIDTHS.findIndex((w) => w >= width * 2) + 1 || WIDTHS.length;
    sources.srcSet = WIDTHS.slice(0, enough).map((w) => `${at(w)} ${w}w`).join(", ");
    sources.sizes = sizes ?? `(max-width: ${width}px) 100vw, ${width}px`;
  }
  return createElement("img", {
    loading: priority ? "eager" : "lazy",
    fetchPriority: priority ? "high" : undefined,
    decoding: "async",
    sizes,
    ...sources,
    width,
    ...props,
    // After srcSet, so that browsers do not start loading the original first.
    src,
  });
}

/** Shows `fallback` until `promise` is ready, then calls `children` with the value. */
export function Await({ promise, fallback = null, children }) {
  return createElement(Suspense, { fallback }, createElement(Resolved, { promise, children }));
}

function Resolved({ promise, children }) {
  return children(use(promise));
}
