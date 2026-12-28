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

export const defineConfig = (config) => config;
export const defineMiddleware = (middleware) => middleware;

/** A normal <a> that browsers can load early. Marks itself when it points to the current page. */
export function Link({ href, prefetch = true, ...props }) {
  const page = useContext(RenderContext);
  const inIsland = useContext(InsideIsland);
  const current = page && !inIsland && page.pathname === href ? "page" : undefined;
  return createElement("a", { href, "data-prefetch": prefetch ? "" : undefined, "aria-current": current, ...props });
}

/** An <img> with good loading defaults. Width and height stop the page from jumping. */
export function Image({ priority = false, ...props }) {
  return createElement("img", {
    loading: priority ? "eager" : "lazy",
    fetchPriority: priority ? "high" : undefined,
    decoding: "async",
    ...props,
  });
}

/** Shows `fallback` until `promise` is ready, then calls `children` with the value. */
export function Await({ promise, fallback = null, children }) {
  return createElement(Suspense, { fallback }, createElement(Resolved, { promise, children }));
}

function Resolved({ promise, children }) {
  return children(use(promise));
}
