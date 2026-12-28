// File-based routing: turns the app/ folder into a sorted, conflict-free route list.
// Matching rules are shared with crates/ferro-server/src/router.rs through tests/routing.json.
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";

const EXTENSIONS = [".tsx", ".ts", ".jsx", ".js"];
const RANK = { static: 0, param: 1, catchAll: 2, optionalCatchAll: 3 };

/** "/blog/[slug]" -> [{kind:"static",value:"blog"},{kind:"param",value:"slug"}] */
export function parseRoute(id) {
  const segments = id.split("/").filter(Boolean).map((part) => {
    let m;
    if ((m = /^\[\[\.\.\.([A-Za-z_]\w*)\]\]$/.exec(part))) return { kind: "optionalCatchAll", value: m[1] };
    if ((m = /^\[\.\.\.([A-Za-z_]\w*)\]$/.exec(part))) return { kind: "catchAll", value: m[1] };
    if ((m = /^\[([A-Za-z_]\w*)\]$/.exec(part))) return { kind: "param", value: m[1] };
    if (/[[\]]/.test(part)) {
      throw new Error(`Invalid folder name "${part}" in route ${id}. Use [name], [...name] or [[...name]].`);
    }
    return { kind: "static", value: part };
  });
  segments.forEach((s, i) => {
    if ((s.kind === "catchAll" || s.kind === "optionalCatchAll") && i !== segments.length - 1) {
      throw new Error(`Route ${id}: a catch-all folder must be the last part of the path.`);
    }
  });
  const names = segments.filter((s) => s.kind !== "static").map((s) => s.value);
  if (new Set(names).size !== names.length) throw new Error(`Route ${id} uses the same parameter name twice.`);
  return segments;
}

/** Most specific first: static, then [param], then [...catchAll], then [[...optional]]. */
export function sortRoutes(routes) {
  return [...routes].sort((a, b) => {
    for (let i = 0; i < Math.max(a.segments.length, b.segments.length); i++) {
      const [x, y] = [a.segments[i], b.segments[i]];
      if (!x || !y) {
        // "/docs" and "/docs/[[...path]]" is a conflict, so any order is fine here.
        return x ? -1 : 1;
      }
      if (RANK[x.kind] !== RANK[y.kind]) return RANK[x.kind] - RANK[y.kind];
      if (x.kind === "static" && x.value !== y.value) return x.value < y.value ? -1 : 1;
    }
    return 0;
  });
}

/** Throws when two routes would match the same URLs. */
export function checkConflicts(routes) {
  const seen = new Map();
  const claim = (key, route) => {
    const other = seen.get(key);
    if (other && other !== route) {
      throw new Error(
        `These two routes match the same URLs:\n  ${other.id}  (${other.file})\n  ${route.id}  (${route.file})\nRename or remove one of them.`,
      );
    }
    seen.set(key, route);
  };
  for (const route of routes) {
    const shape = (list) => "/" + list.map((s) => (s.kind === "static" ? `=${s.value}` : s.kind === "param" ? "*" : "**")).join("/");
    claim(shape(route.segments), route);
    if (route.segments.at(-1)?.kind === "optionalCatchAll") claim(shape(route.segments.slice(0, -1)), route);
  }
}

/** Splits a URL path into decoded parts, or returns null when it is malformed. */
export function splitPath(pathname) {
  if (!pathname.startsWith("/")) return null;
  if (pathname === "/") return [];
  const parts = [];
  for (const raw of pathname.slice(1).replace(/\/$/, "").split("/")) {
    let part;
    try {
      part = decodeURIComponent(raw);
    } catch {
      return null;
    }
    if (!part || part === "." || part === ".." || part.includes("\0")) return null;
    parts.push(part);
  }
  return parts;
}

export function matchRoute(sortedRoutes, pathname) {
  const parts = splitPath(pathname);
  if (!parts) return null;
  for (const route of sortedRoutes) {
    const params = matchSegments(route.segments, parts);
    if (params) return { route, params };
  }
  return null;
}

function matchSegments(segments, parts) {
  const params = {};
  for (let i = 0; i < segments.length; i++) {
    const { kind, value } = segments[i];
    if (kind === "static") {
      if (parts[i] !== value) return null;
    } else if (kind === "param") {
      if (i >= parts.length) return null;
      params[value] = parts[i];
    } else {
      if (kind === "catchAll" && i >= parts.length) return null;
      params[value] = parts.slice(i);
      return params;
    }
  }
  return parts.length === segments.length ? params : null;
}

/** Builds the URL path for a route from its params. */
export function fillPath(segments, params) {
  const parts = [];
  for (const { kind, value } of segments) {
    const v = kind === "static" ? value : params[value];
    if (kind === "optionalCatchAll" && (v == null || v.length === 0)) continue;
    const list = Array.isArray(v) ? v : [v];
    if (list.length === 0 || list.some((x) => typeof x !== "string" || x === "") || Array.isArray(v) !== /atchAll$/.test(kind)) {
      throw new Error(`paths() returned a wrong or missing value for "${value}": ${JSON.stringify(v)}`);
    }
    parts.push(...list.map(encodeURIComponent));
  }
  return "/" + parts.join("/");
}

function findFile(dir, name) {
  for (const ext of EXTENSIONS) {
    const file = path.join(dir, name + ext);
    if (existsSync(file)) return file;
  }
}

/** Reads app/ and returns { routes, root, sockets } where every file path is absolute with forward slashes. */
export function scanRoutes(appDir) {
  const norm = (file) => file?.replaceAll("\\", "/");
  const routes = [];
  const sockets = [];
  const visit = (dir, urlParts, inherited) => {
    const own = {
      layouts: [...inherited.layouts],
      middleware: [...inherited.middleware],
      loading: norm(findFile(dir, "loading")) ?? inherited.loading,
      error: inherited.error,
      notFound: inherited.notFound,
    };
    const [layout, middleware, error, notFound] = ["layout", "middleware", "error", "not-found"].map((n) => norm(findFile(dir, n)));
    if (layout) own.layouts.push(layout);
    if (middleware) own.middleware.push(middleware);
    // An error or not-found page is shown inside the layouts at and above its own folder.
    if (error) own.error = { file: error, layouts: own.layouts.length };
    if (notFound) own.notFound = { file: notFound, layouts: own.layouts.length };

    const page = norm(findFile(dir, "page"));
    const handler = norm(findFile(dir, "route"));
    const id = "/" + urlParts.join("/");
    if (handler) {
      throw new Error(`${handler}\nFerroJS has no API routes since version 0.2. Call your API, Firebase or Supabase directly:\nhttps://github.com/Ibeneme/ferro/blob/main/docs/data.md`);
    }
    const socket = norm(findFile(dir, "socket"));
    if (socket) sockets.push({ id, segments: parseRoute(id), file: socket });
    if (page) routes.push({ id, segments: parseRoute(id), file: page, ...own });
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      // Folders starting with "_" are private and never become URLs.
      if (!entry.isDirectory() || /^[_.]/.test(entry.name)) continue;
      const group = /^\(.+\)$/.test(entry.name);
      visit(path.join(dir, entry.name), group ? urlParts : [...urlParts, entry.name], own);
    }
    return own;
  };
  if (!existsSync(appDir)) throw new Error(`No "app" folder found at ${appDir}. Create app/page.tsx to add your first page.`);
  const root = visit(appDir, [], { layouts: [], middleware: [] });
  const sorted = sortRoutes(routes);
  checkConflicts(sorted);
  checkConflicts(sockets);
  return { routes: sorted, root, sockets: sortRoutes(sockets) };
}
