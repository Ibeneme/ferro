// Production build: two Vite builds, prerendering, then the manifest the Rust server reads.
import react from "@vitejs/plugin-react";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import zlib from "node:zlib";
import { build, mergeConfig } from "vite";
import { hasActions } from "./action.js";
import { builtAssets } from "./assets.js";
import { serverBinary } from "./cli.js";
import { loadConfig, parseSize, serverConfig } from "./config.js";
import { staticPaths } from "./dev.js";
import { isHidden } from "./metadata.js";
import { auditPages, robots, sitemap } from "./seo.js";
import { ferro, relative, ROUTES_ID, STYLES_ID, unmarkedMessage } from "./plugin.js";
import { contentPolicy, POLICY_HEADER } from "./policy.js";
import { createHandler, readBody } from "./render.js";
import { matchRoute, splitPath } from "./routes.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);
const MANIFEST_VERSION = 2;
const ASSETS = "_ferro/assets";
/** Stylesheets up to this many bytes go into the HTML instead of a separate file. */
const INLINE_CSS = 20 * 1024;

const TYPES = {
  html: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8", json: "application/json", map: "application/json", txt: "text/plain; charset=utf-8",
  xml: "application/xml", svg: "image/svg+xml", webmanifest: "application/manifest+json", md: "text/markdown; charset=utf-8",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", ico: "image/x-icon",
  woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf", mp4: "video/mp4", webm: "video/webm",
  mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", pdf: "application/pdf", wasm: "application/wasm", zip: "application/zip",
};
const isText = (type) => /^text\/|json|xml|javascript|wasm/.test(type);

/** Preact does React's job in the browser with a fraction of the code. The server always uses React. */
const preactAlias = () => {
  const at = (name) => fileURLToPath(import.meta.resolve(name));
  return [
    [/^react$/, "preact/compat"],
    [/^react-dom$/, "preact/compat"],
    [/^react-dom\/client$/, "preact/compat/client"],
    [/^react\/jsx-(dev-)?runtime$/, "preact/jsx-runtime"],
  ].map(([find, name]) => ({ find, replacement: at(name) }));
};

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;

async function listFiles(dir, prefix = "") {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === ".DS_Store" || entry.name === "Thumbs.db") continue;
    const name = `${prefix}${entry.name}`;
    if (entry.isDirectory()) out.push(...(await listFiles(path.join(dir, entry.name), `${name}/`)));
    else out.push(name);
  }
  return out.sort();
}

/** Runs `work` over a list, a few at a time. */
async function inBatches(list, size, work) {
  const results = [];
  for (let i = 0; i < list.length; i += size) results.push(...(await Promise.all(list.slice(i, i + size).map(work))));
  return results;
}

export async function buildApp(rootDir, { log = console.log } = {}) {
  process.env.NODE_ENV = "production";
  const started = performance.now();
  const root = rootDir.replaceAll("\\", "/");
  const config = await loadConfig(rootDir, "production");
  const server = serverConfig(config);
  const policy = contentPolicy(config);
  const dist = path.join(rootDir, ".ferro/build");
  await rm(dist, { recursive: true, force: true });
  const state = {};
  const base = () =>
    mergeConfig(
      { configFile: false, root: rootDir, mode: "production", logLevel: "warn", plugins: [react(), ferro({ root, state })] },
      config.vite ?? {},
    );

  // 1. Server code. This also finds out which files the browser needs.
  await build(
    mergeConfig(base(), {
      build: {
        ssr: true, outDir: path.join(dist, "server"), assetsDir: ASSETS, copyPublicDir: false, ssrEmitAssets: true, target: "node22",
        sourcemap: true, minify: false,
        rolldownOptions: { input: { entry: ROUTES_ID }, output: { entryFileNames: "[name].js", chunkFileNames: "chunks/[name]-[hash].js" } },
      },
    }),
  );
  const { scan, graph } = state;
  if (scan.routes.length === 0) throw new Error("There are no pages yet. Create app/page.tsx.");
  const unmarked = new Map(Object.values(graph).flatMap((g) => g.unmarked).map((u) => [u.id, u]));
  for (const item of unmarked.values()) log(`  Warning: ${unmarkedMessage(root, item)}`);

  // 2. Browser code: one file per "use client" component, plus CSS per route file.
  const islandFiles = [...new Set(Object.values(graph).flatMap((g) => g.islands))].sort();
  const styled = Object.keys(graph).filter((file) => graph[file].css.length > 0);
  const input = {};
  if (islandFiles.length) input.ferro = path.join(here, "client.js");
  const navigateFile = path.join(here, "navigate.js");
  if (config.navigation?.client) input.navigate = navigateFile;
  islandFiles.forEach((file, i) => (input[`${path.basename(file).replace(/\.\w+$/, "")}-${i}`] = file));
  styled.forEach((file, i) => (input[`styles-${i}`] = STYLES_ID + file));
  const chunks = new Map();
  if (Object.keys(input).length) {
    const result = await build(
      mergeConfig(base(), {
        resolve: config.browser === "preact" ? { alias: preactAlias() } : {},
        build: {
          outDir: path.join(dist, "client"), assetsDir: ASSETS, copyPublicDir: false, modulePreload: false,
          rolldownOptions: { input, preserveEntrySignatures: "strict" },
        },
      }),
    );
    for (const item of result.output) if (item.type === "chunk") chunks.set(item.fileName, item);
  }
  // Images imported only by server components are emitted by the server build.
  const emitted = path.join(dist, "server", ASSETS);
  if (existsSync(emitted)) {
    const keep = (file) => !/\.(css|js|map)$/.test(file);
    await cp(emitted, path.join(dist, "client", ASSETS), { recursive: true, filter: keep });
  }

  const byModule = new Map([...chunks.values()].filter((c) => c.isEntry).map((c) => [c.facadeModuleId, c]));
  const closure = (chunk, seen = new Set()) => {
    if (!chunk || seen.has(chunk.fileName)) return seen;
    seen.add(chunk.fileName);
    for (const name of chunk.imports) closure(chunks.get(name), seen);
    return seen;
  };
  const chunkFor = (file) => {
    const chunk = [...byModule].find(([id]) => id && id.replaceAll("\\", "/") === file)?.[1];
    if (!chunk) throw new Error(`Internal error: no browser file was built for ${file}. Please report this.`);
    return chunk;
  };
  const cssOf = (chunk) => [...closure(chunk)].flatMap((name) => [...(chunks.get(name).viteMetadata?.importedCss ?? [])]);
  const runtime = islandFiles.length ? chunkFor(path.join(here, "client.js").replaceAll("\\", "/")) : null;
  const navigate = config.navigation?.client ? chunkFor(navigateFile.replaceAll("\\", "/")) : null;
  const assets = {
    navigate: navigate && `/${navigate.fileName}`,
    runtime: runtime && `/${runtime.fileName}`,
    islands: Object.fromEntries(
      islandFiles.map((file) => {
        const chunk = chunkFor(file);
        return [relative(root, file), { src: `/${chunk.fileName}`, imports: [...closure(chunk)].slice(1).map((n) => `/${n}`) }];
      }),
    ),
    css: Object.fromEntries(styled.map((file) => [file, [...new Set(cssOf(byModule.get(`\0${STYLES_ID}${file}`)))].map((n) => `/${n}`)])),
  };
  assets.inline = {};
  for (const href of new Set(Object.values(assets.css).flat())) {
    const css = await readFile(path.join(dist, "client", href), "utf8");
    if (css.length <= INLINE_CSS) assets.inline[href] = css.trim();
  }
  assets.version = createHash("sha256").update(JSON.stringify(assets)).digest("hex").slice(0, 8);
  await writeFile(path.join(dist, "server/assets.json"), JSON.stringify(assets));
  await writeFile(path.join(dist, "server/package.json"), '{"type":"module"}');

  // 3. Load the app once to read its settings and render static pages.
  const app = (await import(pathToFileURL(path.join(dist, "server/entry.js")).href)).default;
  const handler = createHandler(app, builtAssets(dist), { navigation: config.navigation, site: config.site, policy });
  const routes = await handler.preload();

  for (const { route, mode } of routes) {
    if (mode === "incremental" && route.middleware.length) {
      log(`  Warning: ${route.id} is "incremental" but has middleware, which must run for every visitor, so it is not cached.`);
    }
  }

  const compressed = async (file, content, type) => {
    if (!isText(type) || content.length < 1024) return false;
    const params = { [zlib.constants.BROTLI_PARAM_SIZE_HINT]: content.length };
    const [br, gz] = await Promise.all([brotli(content, { params }), gzip(content, { level: 9 })]);
    await Promise.all([writeFile(`${file}.br`, br), writeFile(`${file}.gz`, gz)]);
    return true;
  };
  const describe = async (file, content, type, immutable = false) => ({
    file: path.relative(dist, file).replaceAll("\\", "/"),
    type,
    etag: `"${createHash("sha256").update(content).digest("base64url").slice(0, 22)}"`,
    immutable,
    compressed: await compressed(file, content, type),
  });

  await mkdir(path.join(dist, "pages"));
  let pageNumber = 0;
  const finished = [];
  const savePage = async (result) => {
    const file = path.join(dist, "pages", `${pageNumber++}.html`);
    const content = await readBody(result);
    await writeFile(file, content);
    if (result.status === 200) finished.push({ html: content.toString(), meta: result.meta });
    return { ...(await describe(file, content, TYPES.html)), policy: result.headers.find(([name]) => name === POLICY_HEADER)?.[1] };
  };
  const jobs = [];
  for (const { route, modules, mode } of routes) {
    if (mode !== "static") continue;
    const hasParams = route.segments.some((s) => s.kind !== "static");
    const paths = hasParams ? await staticPaths(route, modules.page) : [route.id];
    if (hasParams) route.pageCount = paths.length;
    for (const pathname of paths) jobs.push({ route, pathname });
  }
  const pages = {};
  await inBatches(jobs, 8, async ({ route, pathname }) => {
    const decoded = decodeURIComponent(pathname);
    if (pages[decoded]) throw new Error(`${route.id}: paths() returned ${decoded} more than once.`);
    pages[decoded] = {};
    const params = paramsFor(route, pathname);
    const failures = [];
    const original = console.error;
    console.error = (...args) => failures.push(args);
    let result;
    try {
      result = await handler.handle({ routeId: route.id, params, request: new Request(`http://localhost${pathname}`), cached: true });
    } finally {
      console.error = original;
    }
    if (result.status !== 200) {
      const reason = failures.flat().find((f) => f instanceof Error);
      const why = result.status === 404 ? "it called notFound()" : result.status < 400 ? `it redirects. Use "redirects" in ferrojs.config or render = "dynamic"` : (reason?.stack ?? "it failed");
      throw new Error(`Could not prerender ${decoded} (${route.file}): ${why}`);
    }
    pages[decoded] = await savePage(result);
    Object.assign(finished.find((f) => f.meta === result.meta), { path: pathname, middleware: route.middleware.length > 0 });
  });
  const notFound = await savePage(await handler.renderUnmatched("http://localhost/404"));

  // 4. Files the server may send, with their hashes.
  const publicDir = path.join(rootDir, "public");
  if (existsSync(publicDir)) await cp(publicDir, path.join(dist, "public"), { recursive: true });
  const typeOf = (name) => TYPES[path.extname(name).slice(1).toLowerCase()] ?? "application/octet-stream";
  const files = {};
  const collect = async (dir, immutable) =>
    inBatches(await listFiles(dir), 16, async (name) => {
      const file = path.join(dir, name);
      files[`/${name}`] = await describe(file, await readFile(file), typeOf(name), immutable);
    });
  await collect(path.join(dist, "client"), true);
  await collect(path.join(dist, "public"), false);
  for (const { route } of routes) {
    if (files[route.id]) throw new Error(`public${route.id} and ${route.file} have the same URL. Rename one of them.`);
  }

  // Files for search engines, unless the app brings its own in public/.
  finished.sort((a, b) => (a.path < b.path ? -1 : 1));
  if (config.site) {
    const { site } = config;
    const listed = finished
      .filter(({ path: p, meta, middleware }) => !middleware && !isHidden(meta) && meta.canonical === site + p)
      .map(({ path: p, meta }) => ({ url: site + p, modified: meta.modified }));
    for (const { route, modules, mode } of routes) {
      if (mode === "static" || route.middleware.length) continue;
      const fixed = [...modules.layouts, modules.page].map((m) => (typeof m.metadata === "object" ? m.metadata : null));
      if (isHidden(Object.assign({}, ...fixed))) continue;
      const hasParams = route.segments.some((s) => s.kind !== "static");
      if (hasParams && !modules.page.paths) log(`  SEO: ${route.id} is not in the sitemap. Export paths() to list its pages.`);
      else for (const p of hasParams ? await staticPaths(route, modules.page) : [route.id]) listed.push({ url: site + p });
    }
    for (const [name, content] of [["sitemap.xml", sitemap(listed)], ["robots.txt", robots(site)]]) {
      if (files[`/${name}`]) continue;
      const file = path.join(dist, name);
      await writeFile(file, content);
      files[`/${name}`] = await describe(file, Buffer.from(content), typeOf(name));
    }
  } else {
    log("  SEO: set `site` in ferrojs.config to get a sitemap, robots.txt and canonical links.");
  }
  const redirects = server.redirects;
  const exists = (p) => {
    const parts = splitPath(p);
    if (!parts) return false;
    const decoded = `/${parts.join("/")}`;
    if (files[decoded] || pages[decoded] || matchRoute(redirects, p)) return true;
    const found = matchRoute(scan.routes, p);
    return !!found && routes.find((r) => r.route.id === found.route.id).mode !== "static";
  };
  const problems = auditPages(finished, exists);
  for (const problem of problems.slice(0, 20)) log(`  SEO: ${problem}`);
  if (problems.length > 20) log(`  SEO: and ${problems.length - 20} more.`);

  // 5. Report browser JavaScript per page and enforce budgets.
  const gzipSize = async (name) => (await gzip(await readFile(path.join(dist, "client", name)))).length;
  const sizes = new Map(await Promise.all([...chunks.keys()].filter((n) => existsSync(path.join(dist, "client", n))).map(async (n) => [n, await gzipSize(n)])));
  const rows = [];
  const overBudget = [];
  for (const { route, modules, mode } of routes) {
    const own = [route.file, ...route.layoutFiles, scan.routes.find((r) => r.id === route.id).loading].filter(Boolean);
    const islands = new Set(own.flatMap((f) => graph[relative(root, path.isAbsolute(f) ? f : path.join(root, f))]?.islands ?? []));
    const names = new Set([...(islands.size ? closure(runtime) : []), ...(navigate ? closure(navigate) : [])]);
    for (const file of islands) for (const name of closure(chunkFor(file))) names.add(name);
    const total = [...names].reduce((sum, n) => sum + sizes.get(n), 0);
    const label = mode === "static" && route.pageCount !== undefined ? `static, ${route.pageCount} pages` : mode;
    rows.push([route.id, label + (route.middleware.length ? ", middleware" : ""), kb(total)]);
    const limit = modules.page.performance?.maxClientJS ?? config.performance?.maxClientJS;
    if (limit !== undefined && total > parseSize(limit)) {
      const largest = [...names].sort((a, b) => sizes.get(b) - sizes.get(a)).slice(0, 3).map((n) => `      ${kb(sizes.get(n))}  ${path.basename(n)}`);
      overBudget.push(`${route.id} sends ${kb(total)} of JavaScript; its limit is ${limit}. Largest files:\n${largest.join("\n")}`);
    }
  }
  const width = Math.max(...rows.map((r) => r[0].length), 5);
  log(`\n  ${"Route".padEnd(width)}  ${"Type".padEnd(24)}  Browser JS (gzip)`);
  for (const [id, type, size] of rows) log(`  ${id.padEnd(width)}  ${type.padEnd(24)}  ${size}`);
  if (overBudget.length) throw new Error(`Speed budget exceeded:\n  ${overBudget.join("\n  ")}`);

  const serverFiles = (await listFiles(path.join(dist, "server"))).filter((f) => /\.js(on)?$/.test(f));
  const manifest = {
    version: MANIFEST_VERSION,
    // Machines that run the same code share cached pages, so this must change with the code.
    build: createHash("sha256").update((await Promise.all(serverFiles.map((f) => readFile(path.join(dist, "server", f))))).join("")).digest("hex").slice(0, 16),
    navigation: config.navigation ?? {},
    site: config.site,
    policy,
    config: server,
    routes: routes.map(({ route, mode, cache }) => ({ id: route.id, segments: route.segments, mode, middleware: route.middleware.length > 0, cache })),
    sockets: app.sockets.map(({ id, segments }) => ({ id, segments, mode: "dynamic", middleware: false })),
    actions: hasActions(),
    notFound,
    pages: sortKeys(pages),
    assets: sortKeys(files),
  };
  await writeFile(path.join(dist, "manifest.json"), JSON.stringify(manifest, null, 1));
  if (config.images?.prepare !== false) await prepareImages(dist, finished, log);
  log(`\n  Built ${Object.keys(pages).length} static page(s) in ${((performance.now() - started) / 1000).toFixed(1)}s\n`);
  return manifest;
}

/** Makes the smaller pictures of static pages now, so that the first visitor does not wait for them. */
async function prepareImages(dist, pages, log) {
  const wanted = new Set();
  for (const { html } of pages) for (const [, query] of html.matchAll(/\/_ferro\/image\?(src=%2F[^&\s"]+&amp;w=\d+)/g)) wanted.add(query.replace("&amp;", "&"));
  if (!wanted.size) return;
  const started = performance.now();
  const list = path.join(dist, "images.txt");
  await writeFile(list, [...wanted].join("\n"));
  try {
    const { stdout } = await promisify(execFile)(serverBinary(), ["--dist", dist, "--prepare-images", list]);
    log(`\n  Prepared ${stdout.trim()} smaller pictures in ${((performance.now() - started) / 1000).toFixed(1)}s`);
  } catch (error) {
    log(`  Warning: pictures were not prepared and will be made for the first visitor. ${(error.stderr || error.message).trim()}`);
  }
  await rm(list);
}

const sortKeys = (object) => Object.fromEntries(Object.entries(object).sort(([a], [b]) => (a < b ? -1 : 1)));

function paramsFor(route, pathname) {
  const parts = pathname.split("/").filter(Boolean).map(decodeURIComponent);
  const params = {};
  route.segments.forEach((s, i) => {
    if (s.kind === "param") params[s.value] = parts[i];
    else if (s.kind !== "static") params[s.value] = parts.slice(i);
  });
  return params;
}
