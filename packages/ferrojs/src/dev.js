// The development server: Vite with server rendering. No Rust and no caching here.
import react from "@vitejs/plugin-react";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { createServer, mergeConfig } from "vite";
import { WebSocketServer } from "ws";
import { ACTIONS } from "./action.js";
import { loadConfig, serverConfig } from "./config.js";
import { cleanId, ferro, ROUTES_ID, unmarkedMessage, walk } from "./plugin.js";
import { remoteOrigin } from "./policy.js";
import { createHandler, readBody, routeSettings } from "./render.js";
import { fillPath, matchRoute, sortRoutes, splitPath } from "./routes.js";
import { checkTopic, encode, openSocket } from "./socket.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export async function startDev(rootDir, { port, host } = {}) {
  process.env.NODE_ENV = "development";
  const root = rootDir.replaceAll("\\", "/");
  const config = await loadConfig(rootDir, "development");
  const redirects = sortRoutes(serverConfig(config).redirects);
  const state = {};
  const warned = new Set();

  const server = await createServer(
    mergeConfig(
      {
        configFile: false,
        root: rootDir,
        mode: "development",
        clearScreen: false,
        plugins: [react(), ferro({ root, state }), reloadPlugin()],
        server: {
          port: port ?? config.server?.port ?? 3000,
          strictPort: port !== undefined,
          host,
          fs: { allow: [rootDir, here] },
        },
      },
      config.vite ?? {},
    ),
  );
  const ssr = server.environments.ssr;
  const refreshRoutes = (file) => {
    if (!file.replaceAll("\\", "/").startsWith(`${root}/app/`)) return;
    const module = ssr.moduleGraph.getModuleById(`\0${ROUTES_ID}`);
    if (module) ssr.moduleGraph.invalidateModule(module);
    server.ws.send({ type: "full-reload" });
  };
  server.watcher.on("add", refreshRoutes).on("unlink", refreshRoutes);
  server.watcher.on("change", (file) => {
    if (/(^|[\\/])(ferrojs\.config\.\w+|\.env(\.\w+)*)$/.test(file)) {
      server.config.logger.warn(`${path.basename(file)} changed. Stop the server (Ctrl+C) and start it again to use it.`);
    }
  });

  /** Everything one source file needs in the browser, read from Vite's live module graph. */
  const inspect = (file) => {
    const byId = (id) => ssr.moduleGraph.getModuleById(id);
    const next = (id) => [...(byId(id)?.importedModules ?? [])].map((m) => m.id).filter(Boolean);
    return walk(path.posix.join(root, file), next, (id) => byId(id)?.transformResult?.code);
  };
  const url = (file) => (file.startsWith(`${root}/`) ? file.slice(root.length) : `/@fs/${file.replace(/^\//, "")}`);
  const assets = {
    runtime: url(path.join(here, "client.js").replaceAll("\\", "/")),
    navigate: url(path.join(here, "navigate.js").replaceAll("\\", "/")),
    island: (id) => ({ src: url(path.posix.join(root, id)), imports: [] }),
    css: (file) => inspect(file).css.map((id) => url(cleanId(id))),
  };
  const devHead = [
    `import "/@vite/client";`,
    `import { injectIntoGlobalHook } from "/@react-refresh";`,
    `injectIntoGlobalHook(window); window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => (type) => type;`,
  ].join("\n");

  const toRequest = (req, requestUrl, signal) => {
    const headers = new Headers();
    for (let i = 0; i < req.rawHeaders.length; i += 2) if (!req.rawHeaders[i].startsWith(":")) headers.append(req.rawHeaders[i], req.rawHeaders[i + 1]);
    headers.set("x-real-ip", req.socket.remoteAddress ?? "");
    const init = { method: req.method, headers, signal };
    if (req.method !== "GET" && req.method !== "HEAD") Object.assign(init, { body: Readable.toWeb(req), duplex: "half" });
    return new Request(requestUrl, init);
  };
  const isSameSite = ({ headers: { origin, host } }) => !origin || URL.parse(origin)?.host === host;

  async function respond(req) {
    const app = (await server.ssrLoadModule(ROUTES_ID)).default;
    const handler = createHandler(app, assets, { dev: true, devHead, site: config.site, navigation: { ...config.navigation, prefetch: false } });
    const origin = `http://${req.headers.host ?? "localhost"}`;
    const requestUrl = new URL(req.originalUrl.replace(/^\/{2,}/, "/"), origin);
    const { pathname, search } = requestUrl;

    if (pathname.startsWith(`${ACTIONS}/`)) {
      if (req.method !== "POST" || !isSameSite(req)) return { status: req.method === "POST" ? 403 : 405, headers: [], body: "Not allowed" };
      // After a restart, the file with the action may not have been loaded yet.
      await handler.preload();
      return handler.handle({ routeId: ACTIONS, request: toRequest(req, requestUrl) });
    }
    const redirected = matchRoute(redirects, pathname);
    if (redirected) {
      const { route, params } = redirected;
      const location = route.destination.replace(/\[+(?:\.\.\.)?(\w+)\]+/g, (_, n) => [params[n] ?? ""].flat().map(encodeURIComponent).join("/"));
      return { status: route.permanent ? 308 : 307, headers: [["location", location]], body: "" };
    }
    if (pathname.length > 1 && pathname.endsWith("/") && splitPath(pathname)) {
      return { status: 308, headers: [["location", pathname.replace(/\/+$/, "") + search]], body: "" };
    }
    const match = matchRoute(app.routes, pathname);
    if (!match) return handler.renderUnmatched(requestUrl.href, "dev");

    const { route, params } = match;
    const module = await route.page();
    const layouts = await Promise.all(route.layouts.map((l) => l()));
    const { mode, cache } = routeSettings(route, { page: module, layouts });
    const read = req.method === "GET" || req.method === "HEAD";
    const cached = read && mode !== "dynamic" && route.middleware.length === 0;
    if (cached) {
      // Hide what production would hide, so surprises show up here first.
      for (const key of [...requestUrl.searchParams.keys()]) if (!cache.query?.includes(key)) requestUrl.searchParams.delete(key);
    }
    if (mode === "static" && Object.keys(params).length > 0) {
      const list = await staticPaths(route, module);
      if (!list.some((p) => p === fillPath(route.segments, params))) return handler.renderUnmatched(requestUrl.href, "dev");
    }
    const controller = new AbortController();
    req.res.on("close", () => controller.abort());
    const result = await handler.handle({ routeId: route.id, params, request: toRequest(req, requestUrl, controller.signal), cached });

    for (const file of [route.file, ...route.layoutFiles]) {
      for (const item of inspect(file).unmarked) {
        const message = unmarkedMessage(root, item);
        if (!warned.has(message)) server.config.logger.warn(`\n  ${message}\n`);
        warned.add(message);
      }
    }
    return result;
  }

  server.middlewares.use(async (req, res) => {
    req.res = res;
    if (req.originalUrl.startsWith("/_ferro/image?")) {
      // Pictures are only converted in production.
      const src = new URL(req.originalUrl, "http://localhost").searchParams.get("src") ?? "";
      if (/^\/(?![/\\])/.test(src)) return void res.writeHead(307, { location: encodeURI(src) }).end();
      const origin = URL.parse(src)?.origin;
      if (config.images?.remote?.some((entry) => remoteOrigin(entry) === origin)) return void res.writeHead(307, { location: new URL(src).href }).end();
      server.config.logger.error(`\n  <Image src="${src}" optimize> needs its host in ferrojs.config: images: { remote: ["${URL.parse(src)?.host ?? "images.example.com"}"] }\n`);
      return void res.writeHead(404).end();
    }
    try {
      const result = await respond(req);
      res.statusCode = result.status;
      for (const [name, value] of result.headers) res.appendHeader(name, value);
      if (req.method === "HEAD" || [204, 304].includes(result.status)) return void res.end();
      const { body } = result;
      if (body.pipe) {
        const end = res.end.bind(res);
        res.end = (...args) => end(...(args.length ? args : [body.tail()]));
        body.pipe(res);
      } else if (body.getReader) {
        for await (const chunk of body) res.write(chunk);
        res.end();
      } else res.end(await readBody(result));
    } catch (error) {
      if (error instanceof Error) server.ssrFixStacktrace(error);
      server.config.logger.error(`\n${req.method} ${req.originalUrl}\n${error?.stack ?? error}\n`);
      if (res.headersSent) return void res.destroy();
      const { message = String(error), stack = "", plugin, loc, frame, id } = error ?? {};
      const shown = JSON.stringify({ message, stack, plugin, loc, frame, id }).replaceAll("<", "\\u003c");
      res.writeHead(500, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><title>Error</title><pre style="white-space:pre-wrap;padding:2rem">${escapeHtml(stack || message)}</pre>
<script type="module">import { ErrorOverlay } from "/@vite/client"; document.body.append(new ErrorOverlay(${shown}));</script>`);
    }
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024 });
  const topics = new Map();
  globalThis.__ferroPublish = (topic, data) => {
    const [kind, bytes] = encode(data);
    for (const ws of topics.get(checkTopic(topic)) ?? []) ws.send(bytes, { binary: kind === 1 });
  };
  server.httpServer.on("upgrade", async (req, stream, head) => {
    // Vite uses this one to reload pages.
    if (req.headers["sec-websocket-protocol"]?.startsWith("vite")) return;
    const refuse = (status, text) => stream.end(`HTTP/1.1 ${status} Refused\r\nConnection: close\r\nContent-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}`);
    stream.on("error", () => {});
    try {
      const app = (await server.ssrLoadModule(ROUTES_ID)).default;
      const url = new URL(req.url, `http://${req.headers.host}`);
      const match = matchRoute(app.sockets, url.pathname);
      if (!match) return refuse(404, "Not found");
      if (!isSameSite(req)) return refuse(403, "Cross-site request blocked");
      // Messages sent before the visitor is accepted wait here.
      let ws;
      const early = [];
      const later = (run) => (ws ? run() : early.push(run));
      const joined = new Set();
      const leave = (topic) => topics.get(topic)?.delete(ws);
      const controller = new AbortController();
      const transport = {
        send: (kind, bytes) => later(() => ws.send(bytes, { binary: kind === 1 })),
        close: () => later(() => ws.close(1000)),
        subscribe: (topic) => later(() => void (joined.add(topic), topics.set(topic, (topics.get(topic) ?? new Set()).add(ws)))),
        unsubscribe: (topic) => later(() => leave(topic)),
      };
      const socket = await openSocket(match.route, { request: toRequest(req, url, controller.signal), params: match.params, transport });
      if (socket.refused) return refuse(socket.refused.status, await socket.refused.text());
      wss.handleUpgrade(req, stream, head, (accepted) => {
        ws = accepted;
        let last = Promise.resolve();
        ws.on("message", (data, binary) => (last = last.then(() => socket.message(binary ? 1 : 0, data))));
        ws.on("error", () => {});
        ws.on("close", () => {
          joined.forEach(leave);
          controller.abort();
          last = last.then(socket.closed);
        });
        for (const run of early) run();
      });
    } catch (error) {
      if (error instanceof Error) server.ssrFixStacktrace(error);
      server.config.logger.error(`\nWebSocket ${req.url}\n${error?.stack ?? error}\n`);
      refuse(500, "Something went wrong");
    }
  });

  await server.listen();
  return server;

  /** React's Fast Refresh covers "use client" files; anything only the server uses needs a reload. */
  function reloadPlugin() {
    return {
      name: "ferrojs:reload",
      hotUpdate({ file, modules }) {
        if (this.environment.name !== "ssr" || modules.length === 0 || /\.(css|scss|sass|less|styl|pcss)$/.test(file)) return;
        const inBrowser = server.environments.client.moduleGraph.getModulesByFile(file);
        // Files that Tailwind only scans are listed too, but without an id.
        if ([...(inBrowser ?? [])].some((m) => m.id)) return;
        server.ws.send({ type: "full-reload" });
      },
    };
  }
}

/** Calls paths() and turns each result into a URL path. */
export async function staticPaths(route, module) {
  if (!module.paths) {
    throw new Error(
      `${route.file} is a static page with a [parameter], so it must list its pages:\n\n  export async function paths() {\n    return [{ ${route.segments.find((s) => s.kind !== "static").value}: "..." }];\n  }\n\nOr use export const render = "dynamic".`,
    );
  }
  return (await module.paths()).map((params) => fillPath(route.segments, params));
}
