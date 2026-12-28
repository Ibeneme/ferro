// Runs one request against the app. Shared by the dev server, the build and production workers.
import { createElement as h, Fragment, Suspense } from "react";
import { renderToPipeableStream, renderToStaticMarkup, renderToString } from "react-dom/server";
import { createHash, randomBytes } from "node:crypto";
import { PassThrough, Readable } from "node:stream";
import { ACTIONS, runAction } from "./action.js";
import { allowScripts, POLICY_HEADER } from "./policy.js";
import { NotFoundError, RedirectError } from "./index.js";
import { InsideLayout, RenderContext } from "./context.js";
import { mergeMetadata, metadataElements, resolveMetadata } from "./metadata.js";

const HTML = ["content-type", "text/html; charset=utf-8"];

function DefaultLayout({ children }) {
  return h("html", { lang: "en" }, h("body", null, children));
}
const centered = { fontFamily: "system-ui", display: "grid", placeContent: "center", textAlign: "center", minHeight: "80vh" };
function DefaultNotFound() {
  return h("main", { style: centered }, h("title", null, "Page not found"), h("h1", null, "404"), h("p", null, "This page could not be found."));
}
function DefaultError({ error }) {
  return h("main", { style: centered }, h("h1", null, "Something went wrong"), h("p", null, `Error ID: ${error.digest}`));
}

/**
 * The request given to pages whose output is shared between visitors. Reading visitor
 * data there would leak one person's page to everyone, so it fails loudly instead.
 */
function sharedRequest(url, routeId, mode, signal) {
  const request = new Request(url, { signal });
  Object.defineProperty(request, "headers", {
    get() {
      throw new Error(
        `${routeId} reads request.headers, but it uses render = "${mode}", so its HTML is shared by all visitors. ` +
          `Use export const render = "dynamic" for pages that depend on cookies or headers.`,
      );
    },
  });
  return request;
}

/** Works out how a route behaves from what its file exports. */
export function routeSettings(route, modules) {
  const own = modules.page;
  const hasLoad = [own, ...modules.layouts].some((m) => m.load);
  const isPlain = !hasLoad && route.segments.every((s) => s.kind === "static");
  const mode = own.render ?? (isPlain ? "static" : "dynamic");
  const fail = (message) => {
    throw new Error(`${route.id}: ${message}`);
  };
  if (!["static", "incremental", "dynamic"].includes(mode)) fail(`render must be "static", "incremental" or "dynamic", not ${JSON.stringify(mode)}.`);
  const cache = own.cache;
  if (mode === "incremental") {
    if (!Number.isInteger(cache?.maxAge) || cache.maxAge < 0) fail(`render = "incremental" also needs: export const cache = { maxAge: 60 }`);
    const known = ["maxAge", "staleWhileRevalidate", "tags", "query"];
    for (const key of Object.keys(cache)) if (!known.includes(key)) fail(`unknown cache option "${key}". Known options: ${known.join(", ")}.`);
  } else if (cache) {
    fail(`"cache" only works together with: export const render = "incremental"`);
  }
  return { mode, cache: cache ?? {} };
}

const importAll = async (route) => {
  const get = (load) => load?.();
  const [page, loading, error, notFound, layouts, middleware] = await Promise.all([
    get(route.page), get(route.loading), get(route.error?.load), get(route.notFound?.load),
    Promise.all(route.layouts.map(get)), Promise.all(route.middleware.map(get)),
  ]);
  for (const [file, module] of [[route.file, page], ...route.layoutFiles.map((f, i) => [f, layouts[i]])]) {
    if (module && typeof module.default !== "function") throw new Error(`${file} must have a default export that is a React component.`);
  }
  return { page, loading, error, notFound, layouts, middleware };
};

/**
 * @param app      the generated route table: { routes, root, sockets }
 * @param assets   { runtime, island(id), css(file) }
 * @param options  { dev, devHead, navigation, site, policy, prerendered(pathname) }
 */
export function createHandler(app, assets, options = {}) {
  const routes = new Map(app.routes.map((r) => [r.id, r]));
  const loaded = new Map();
  /** Pages that waited for something while rendering, so they need a stream. */
  const waits = new Set();
  const load = (route) => {
    if (!loaded.has(route)) loaded.set(route, importAll(route));
    return loaded.get(route);
  };

  /** Loads every file now, so that broken imports show up at startup and first requests are fast. */
  async function preload() {
    for (const socket of app.sockets) {
      if (typeof (await socket.load()).default !== "object") throw new Error(`${socket.file} must have: export default defineSocket({ ... })`);
    }
    const entries = await Promise.all(app.routes.map(async (route) => [route, await load(route)]));
    return entries.map(([route, modules]) => ({ route, modules, ...routeSettings(route, modules) }));
  }

  /** Returns { status, headers, body } where body is a string, a web stream or { pipe(writable), tail() }. */
  async function handle({ routeId, params, request, cached = false, requestId = "dev" }) {
    if (routeId === ACTIONS) return runAction(request, requestId, options.dev);
    const route = routes.get(routeId);
    const modules = await load(route);
    const { mode } = routeSettings(route, modules);
    // The script in navigate.js reads the whole page at once.
    const whole = request.headers.has("x-ferro-navigate");
    const run = async (req) => {
      if (req.method !== "GET" && req.method !== "HEAD") {
        return { status: 405, headers: [["allow", "GET, HEAD"]], body: "Method not allowed" };
      }
      if (mode === "static" && !cached && !options.dev) {
        // Only reached when middleware sits in front of a prerendered page.
        const html = await options.prerendered?.(new URL(req.url).pathname);
        return html ? { status: 200, headers: [HTML, ...html.headers], body: html.body } : renderNotFound(route, modules, params, req, requestId);
      }
      const input = cached || mode === "static" ? sharedRequest(req.url, route.id, mode, req.signal) : req;
      return renderPage(route, modules, params, input, requestId, cached || whole || mode !== "dynamic");
    };
    if (modules.middleware.length === 0 || cached) return run(request);

    // app/middleware.ts runs first, then the ones in deeper folders.
    const chain = modules.middleware.reduceRight(
      (next, module, i) => async (req) => {
        const response = await module.default(req, (changed = req) => next(changed));
        if (!(response instanceof Response)) {
          throw new Error(`${route.middlewareFiles[i]} must return a Response. Did you forget "return next(request)"?`);
        }
        return response;
      },
      async (req) => toResponse(await run(req)),
    );
    try {
      return fromResponse(await chain(request));
    } catch (error) {
      return renderFailure(error, route, modules, [], params, request, requestId);
    }
  }

  async function renderPage(route, modules, params, request, requestId, complete) {
    const parts = [...modules.layouts, modules.page];
    const settled = await Promise.allSettled(parts.map(async (m) => m.load?.({ params, request, signal: request.signal })));
    const failed = settled.find((r) => r.status === "rejected");
    if (failed) return renderFailure(failed.reason, route, modules, settled, params, request, requestId, complete);
    const data = settled.map((r) => r.value);
    // React reads these later. Without a handler, an early rejection would stop the process.
    for (const value of data) {
      if (value && typeof value === "object") for (const v of Object.values(value)) if (v instanceof Promise) v.catch(() => {});
    }
    try {
      const metadata = await Promise.all(
        parts.map((m, i) => (typeof m.metadata === "function" ? m.metadata({ data: data[i], params }) : m.metadata)),
      );
      let content = h(modules.page.default, { data: data.at(-1), params });
      if (modules.loading) content = h(Suspense, { fallback: h(modules.loading.default) }, content);
      const files = [...route.layoutFiles, route.file];
      return await renderDocument({ route, modules, content, metadata, files, params, request, requestId, complete, status: 200, layoutData: data.slice(0, -1) });
    } catch (error) {
      return renderFailure(error, route, modules, settled, params, request, requestId, complete);
    }
  }

  function renderNotFound(route, modules, params, request, requestId, settled = []) {
    return renderFailure(new NotFoundError("Not found"), route, modules, settled, params, request, requestId, true);
  }

  /** Shows the right page for a thrown redirect, response, not-found or error. */
  async function renderFailure(error, route, modules, settled, params, request, requestId, complete = true) {
    // Nobody is waiting, so do not log an error or build an error page.
    if (request.signal.aborted) throw error;
    if (error instanceof RedirectError) return { status: error.status, headers: [["location", error.location]], body: "" };
    if (error instanceof Response) return fromResponse(error);
    const missing = error instanceof NotFoundError;
    if (!missing) {
      if (options.dev) throw error;
      console.error(`[${requestId}] ${route.id}:`, error);
    }
    const [boundary, module, Fallback] = missing
      ? [route.notFound, modules.notFound, DefaultNotFound]
      : [route.error, modules.error, DefaultError];
    // Use the layouts around that file, as far as their data could be loaded.
    let count = Math.min(boundary?.layouts ?? modules.layouts.length, modules.layouts.length);
    const broken = modules.layouts.slice(0, count).findIndex((m, i) => m.load && settled[i]?.status !== "fulfilled");
    if (broken !== -1) count = broken;
    const attempt = (Component, layouts) =>
      renderDocument({
        route,
        modules: { ...modules, layouts },
        content: h(Component, missing ? { params } : { error: { message: "Something went wrong", digest: requestId }, params }),
        metadata: [...layouts.map((m) => (typeof m.metadata === "function" ? null : m.metadata)), module?.metadata, { robots: "noindex" }],
        files: [...route.layoutFiles.slice(0, layouts.length), ...(boundary ? [boundary.file] : [])],
        params, request, requestId, complete,
        status: missing ? 404 : 500,
        layoutData: settled.slice(0, layouts.length).map((r) => r.value),
      });
    try {
      return await attempt(module?.default ?? Fallback, modules.layouts.slice(0, count));
    } catch (second) {
      if (options.dev) throw second;
      console.error(`[${requestId}] the ${missing ? "not-found" : "error"} page failed too:`, second);
      return attempt(Fallback, []);
    }
  }

  /**
   * Lets a finished page run its own scripts. Everyone gets the same page, so a secret in it would not stay
   * secret. The policy lists the scripts themselves instead. Only code written in the app knew the secret.
   */
  async function listScripts(result, nonce) {
    const scripts = new Set();
    const html = (await readBody(result)).toString().replaceAll(/<script[^>]*>/g, (tag, at, all) => {
      const plain = tag.replace(` nonce="${nonce}"`, "");
      if (plain === tag) return tag;
      const text = all.slice(at + tag.length, all.indexOf("</script>", at));
      if (text) scripts.add(`'sha256-${createHash("sha256").update(text).digest("base64")}'`);
      return plain;
    });
    return { ...result, headers: [HTML, [POLICY_HEADER, allowScripts(options.policy, [...scripts])]], body: Buffer.from(html) };
  }

  function renderDocument({ route, modules, content, metadata, files, params, request, requestId, complete, status, layoutData }) {
    const nonce = options.policy && randomBytes(16).toString("base64");
    const styles = [...new Set(files.flatMap((f) => assets.css(f)))];
    const url = new URL(request.url);
    // Only an incremental page is known to change with its (declared) query.
    const address = url.pathname + (modules.page?.render === "incremental" ? url.search : "");
    const meta = resolveMetadata(mergeMetadata(metadata), options.site, status === 200 ? address : null);
    const extras = [];
    const client = options.navigation?.client;
    if (client) {
      extras.push(
        h("script", {
          key: "navigate", type: "module", async: true, src: assets.navigate,
          // A page with another value needs a full load.
          "data-ferro-navigate": `${modules.layouts.length ? route.layoutFiles[0] : ""}|${assets.version ?? ""}`,
          "data-fade": options.navigation.viewTransitions ? "" : undefined,
        }),
      );
    } else if (options.navigation?.prefetch !== false) {
      // Browsers that support this load a link when the visitor is about to click it. It is data, not a script.
      const rules = { prefetch: [{ where: { selector_matches: "a[data-prefetch]" }, eagerness: "moderate" }] };
      extras.push(h("script", { key: "rules", type: "speculationrules", nonce, dangerouslySetInnerHTML: { __html: JSON.stringify(rules) } }));
    }
    if (options.navigation?.viewTransitions) {
      const css = "@media (prefers-reduced-motion: no-preference){@view-transition{navigation:auto}}";
      extras.push(h("style", { key: "transitions", dangerouslySetInnerHTML: { __html: css } }));
    }
    // React moves these into <head>. Outside the layouts, because it cannot reach into a "use client" component.
    const isInline = (element) => element.type === "script";
    const about = metadataElements(meta);
    const head = [
      about.filter((e) => !isInline(e)),
      styles.map((href) => {
        // A small stylesheet inside the page saves a request before anything can be shown.
        const css = assets.inline?.[href];
        return css
          ? h("style", { key: href, href, precedence: "default" }, css)
          : h("link", { key: href, rel: "stylesheet", href, precedence: "default" });
      }),
    ];
    let tree = h(
      Fragment,
      null,
      options.devHead && h("script", { type: "module", dangerouslySetInnerHTML: { __html: options.devHead } }),
      about.filter(isInline),
      content,
      extras,
    );
    if (modules.layouts.length === 0) tree = h(DefaultLayout, null, tree);
    if (client) tree = h(InsideLayout, { value: null }, tree);
    for (let i = modules.layouts.length - 1; i >= 0; i--) {
      tree = h(modules.layouts[i].default, { data: layoutData[i], params }, tree);
      if (client) tree = h(InsideLayout, { value: { file: route.layoutFiles[i], depth: i } }, tree);
    }

    tree = h(Fragment, null, head, tree);

    const inPage = () => h(RenderContext, { value: { assets, nonce, islands: {}, started: {}, preloaded: new Set(), pathname: url.pathname } }, tree);
    const policy = nonce && [POLICY_HEADER, allowScripts(options.policy, [`'nonce-${nonce}'`])];
    const finish = (body) => {
      const result = { status, meta, headers: policy ? [HTML, policy] : [HTML], body };
      return nonce && complete ? listScripts(result, nonce) : result;
    };

    // Much faster than a stream. React marks what it could not finish, and throws when there is nothing to show.
    // Then the page is rendered again below, which can wait and handles errors.
    const kind = `${status} ${route.id}`;
    if (!options.dev && !waits.has(kind)) {
      try {
        const html = renderToString(inPage());
        // Only its stream adds the doctype.
        if (!html.includes("<!--$!-->")) return finish(html.startsWith("<html") ? `<!DOCTYPE html>${html}` : html);
      } catch {}
    }

    return new Promise((resolve, reject) => {
      let shellSent = false;
      let lateErrors = 0;
      const ready = () => {
        shellSent = true;
        // It works as a stream, so the next request can go there directly.
        waits.add(kind);
        resolve(finish({ pipe: stream.pipe, tail: () => (lateErrors ? lateErrorHtml(modules, params, requestId, nonce) : "") }));
      };
      const stream = renderToPipeableStream(inPage(), {
        nonce,
        // A finished page needs no scripts to put its late parts in place.
        progressiveChunkSize: complete ? Infinity : undefined,
        onShellReady: complete ? undefined : ready,
        // Shared and saved pages must be whole and correct, so wait for everything.
        onAllReady: complete ? ready : undefined,
        onShellError: reject,
        onError(error) {
          if (request.signal.aborted) return;
          if (complete) return reject(error);
          lateErrors++;
          if (shellSent) console.error(`[${requestId}] ${route.id} (while streaming):`, error);
          return requestId;
        },
      });
      const abort = () => stream.abort(new Error("The visitor left"));
      if (request.signal.aborted) abort();
      else request.signal.addEventListener("abort", abort, { once: true });
    });
  }

  function lateErrorHtml(modules, params, requestId, nonce) {
    const Component = modules.error?.default ?? DefaultError;
    let html;
    try {
      const error = { message: "Something went wrong", digest: requestId };
      html = renderToStaticMarkup(h(RenderContext, { value: null }, h(Component, { error, params })));
    } catch {
      html = "<p>Something went wrong</p>";
    }
    // The status was already sent, so replace each loading placeholder that will never finish.
    return `<template id="ferro-error">${html}</template><script${nonce ? ` nonce="${nonce}"` : ""}>(()=>{const e=document.getElementById("ferro-error");for(const t of document.querySelectorAll("template[data-dgst]")){let n=t.nextSibling,d=0;while(n&&!(n.nodeType===8&&n.data==="/$"&&d===0)){if(n.nodeType===8)d+=n.data[0]==="$"?1:n.data==="/$"?-1:0;const x=n.nextSibling;n.remove();n=x}t.after(e.content.cloneNode(true))}})()</script>`;
  }

  /** The page for URLs that match no route. */
  async function renderUnmatched(url, requestId = "build") {
    const root = app.root;
    const modules = await load(root);
    const request = sharedRequest(url, "not-found", "static", undefined);
    const settled = await Promise.allSettled(modules.layouts.map(async (m) => m.load?.({ params: {}, request, signal: request.signal })));
    return renderNotFound(root, modules, {}, request, requestId, settled);
  }

  return { handle, preload, renderUnmatched };
}

function fromResponse(response) {
  return { status: response.status, headers: [...response.headers], body: response.body ?? "" };
}

/** Collects a result's body into one Buffer. */
export async function readBody({ body }) {
  if (typeof body === "string" || body instanceof Uint8Array) return Buffer.from(body);
  const chunks = [];
  const source = body.pipe ? body.pipe(new PassThrough()) : body;
  for await (const chunk of source) chunks.push(chunk);
  if (body.tail) chunks.push(Buffer.from(body.tail()));
  return Buffer.concat(chunks);
}

export function toResponse({ status, headers, body }) {
  let stream = body;
  if (body.pipe) {
    const through = new PassThrough();
    body.pipe(through);
    const { tail } = body;
    stream = Readable.toWeb(
      Readable.from(
        (async function* () {
          yield* through;
          const end = tail();
          if (end) yield Buffer.from(end);
        })(),
        { objectMode: false },
      ),
    );
  }
  const hasBody = ![101, 204, 205, 304].includes(status);
  return new Response(hasBody ? stream : null, { status, headers });
}
