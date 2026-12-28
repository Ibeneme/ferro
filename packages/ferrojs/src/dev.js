// The development server: Vite with server rendering. No Rust and no caching here.
import react from "@vitejs/plugin-react";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { createServer, mergeConfig } from "vite";
import { loadConfig, serverConfig } from "./config.js";
import { cleanId, ferro, ROUTES_ID, unmarkedMessage, walk } from "./plugin.js";
import { createHandler, readBody, routeSettings } from "./render.js";
import { fillPath, matchRoute, sortRoutes, splitPath } from "./routes.js";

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
    island: (id) => ({ src: url(path.posix.join(root, id)), imports: [] }),
    css: (file) => inspect(file).css.map((id) => url(cleanId(id))),
  };
  const devHead = [
    `import "/@vite/client";`,
    `import { injectIntoGlobalHook } from "/@react-refresh";`,
    `injectIntoGlobalHook(window); window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => (type) => type;`,
  ].join("\n");

  async function respond(req) {
    const app = (await server.ssrLoadModule(ROUTES_ID)).default;
    const handler = createHandler(app, assets, { dev: true, devHead, navigation: { ...config.navigation, prefetch: false } });
    const origin = `http://${req.headers.host ?? "localhost"}`;
    const requestUrl = new URL(req.originalUrl.replace(/^\/{2,}/, "/"), origin);
    const { pathname, search } = requestUrl;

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
    const module = await (route.page ?? route.handler)();
    const layouts = await Promise.all(route.layouts.map((l) => l()));
    const { mode, cache } = routeSettings(route, route.kind === "page" ? { page: module, layouts } : { handler: module, layouts });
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
    const headers = new Headers();
    for (let i = 0; i < req.rawHeaders.length; i += 2) if (!req.rawHeaders[i].startsWith(":")) headers.append(req.rawHeaders[i], req.rawHeaders[i + 1]);
    headers.set("x-real-ip", req.socket.remoteAddress ?? "");
    const init = { method: req.method, headers, signal: controller.signal };
    if (!read) Object.assign(init, { body: Readable.toWeb(req), duplex: "half" });
    const result = await handler.handle({ routeId: route.id, params, request: new Request(requestUrl, init), cached });

    for (const file of [route.file, ...route.layoutFiles]) {
      for (const item of route.kind === "page" ? inspect(file).unmarked : []) {
        const message = unmarkedMessage(root, item);
        if (!warned.has(message)) server.config.logger.warn(`\n  ${message}\n`);
        warned.add(message);
      }
    }
    return result;
  }

  server.middlewares.use(async (req, res) => {
    req.res = res;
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
