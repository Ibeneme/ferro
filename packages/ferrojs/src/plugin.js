// The Vite plugin that understands app/, "use client" and server-only code.
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isCSSRequest } from "vite";
import { scanRoutes } from "./routes.js";

export const ROUTES_ID = "virtual:ferro-routes";
export const STYLES_ID = "virtual:ferro-styles:";
const ORIGINAL = "?ferro-original";
const ACTION_SOURCE = "?ferro-actions";
const here = path.dirname(fileURLToPath(import.meta.url)).replaceAll("\\", "/");

export const cleanId = (id) => id.replace(/[?#].*$/, "");
export const relative = (root, file) => path.posix.relative(root, cleanId(file).replaceAll("\\", "/"));

/** Source of the module that lists every route and how to import its files. */
function routesModule(root, { routes, root: rootFiles, sockets }) {
  const lazy = (file) => (file ? `() => import(${JSON.stringify(file)})` : "undefined");
  const name = (file) => JSON.stringify(relative(root, file));
  const boundary = (b) => (b ? `{ file: ${name(b.file)}, layouts: ${b.layouts}, load: ${lazy(b.file)} }` : "undefined");
  const entry = (r) => `{
    id: ${JSON.stringify(r.id ?? "/_not-found")}, file: ${r.file ? name(r.file) : '""'},
    segments: ${JSON.stringify(r.segments ?? [])},
    page: ${lazy(r.file)},
    layouts: [${r.layouts.map(lazy)}], layoutFiles: [${r.layouts.map(name)}],
    middleware: [${r.middleware.map(lazy)}], middlewareFiles: [${r.middleware.map(name)}],
    loading: ${lazy(r.loading)}, error: ${boundary(r.error)}, notFound: ${boundary(r.notFound)},
  }`;
  return `export default { routes: [${routes.map(entry)}], root: ${entry(rootFiles)}, sockets: [${sockets.map(
    (s) => `{ id: ${JSON.stringify(s.id)}, file: ${name(s.file)}, segments: ${JSON.stringify(s.segments)}, load: ${lazy(s.file)} }`,
  )}] };`;
}

function exportedNames(ast) {
  const names = new Set();
  const bind = (pattern) => {
    if (pattern?.type === "Identifier") names.add(pattern.name);
    else if (pattern?.type === "ObjectPattern") pattern.properties.forEach((p) => bind(p.value ?? p.argument));
    else if (pattern?.type === "ArrayPattern") pattern.elements.forEach(bind);
    else if (pattern?.type === "AssignmentPattern") bind(pattern.left);
  };
  for (const node of ast.body) {
    if (node.type === "ExportDefaultDeclaration") names.add("default");
    else if (node.type === "ExportNamedDeclaration") {
      if (node.declaration?.id) names.add(node.declaration.id.name);
      node.declaration?.declarations?.forEach((d) => bind(d.id));
      node.specifiers?.forEach((s) => names.add(s.exported.name ?? s.exported.value));
    } else if (node.type === "ExportAllDeclaration") {
      if (!node.exported) return null;
      names.add(node.exported.name ?? node.exported.value);
    }
  }
  return [...names];
}

const hasDirective = (ast, text) =>
  ast.body.some((n) => n.directive === text || (n.type === "ExpressionStatement" && n.expression.value === text));

/** Exported names can be reserved words, such as "delete", so they get another name inside the file. */
const reexport = (name, value) => (name === "default" ? `export default ${value};` : `const e_${name} = ${value};\nexport { e_${name} as ${name} };`);

const usesBrowserFeatures = (code) =>
  /\b(useState|useEffect|useReducer|useLayoutEffect)\s*\(/.exec(code)?.[1] ?? /\b(on(?:Click|Change|Submit|Input|KeyDown))["']?\s*[:=]/.exec(code)?.[1];

/**
 * Walks everything a route file imports.
 * @param next returns the ids a module imports
 */
export function walk(start, next, codeOf) {
  const seen = new Set();
  const result = { css: [], islands: [], unmarked: [] };
  const visit = (id, inIsland) => {
    const key = `${inIsland}:${id}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (isCSSRequest(id)) {
      if (!result.css.includes(id)) result.css.push(id);
      return;
    }
    if (id.endsWith(ORIGINAL)) {
      inIsland = true;
      if (!result.islands.includes(cleanId(id))) result.islands.push(cleanId(id));
    } else if (!inIsland && !id.includes("node_modules")) {
      const feature = usesBrowserFeatures(codeOf(id) ?? "");
      // A form's onSubmit in a file that only re-exports is rare enough; this is a hint, not an error.
      if (feature) result.unmarked.push({ id: cleanId(id), feature });
    }
    for (const child of next(id)) visit(child, inIsland);
  };
  visit(start, false);
  return result;
}

export const unmarkedMessage = (root, { id, feature }) =>
  `${relative(root, id)} uses ${feature} but is not interactive in the browser. Add "use client" as its first line.`;

export function ferro({ root, state }) {
  const isServer = (context) => context.environment.name === "ssr";
  return {
    name: "ferrojs",
    config: () => ({
      appType: "custom",
      envPrefix: "FERRO_PUBLIC_",
      resolve: { alias: { "@": root }, dedupe: ["react", "react-dom"] },
      ssr: { external: ["react", "react-dom", "ferrojs"] },
      optimizeDeps: {
        include: ["react", "react-dom", "react-dom/client", "react/jsx-runtime", "react/jsx-dev-runtime"],
        exclude: ["ferrojs"],
        entries: [],
      },
    }),
    resolveId: {
      order: "pre",
      handler(id, importer) {
        if (id === ROUTES_ID || id.startsWith(STYLES_ID)) return `\0${id}`;
        if (importer && !isServer(this) && /\.server(\.[cm]?[jt]sx?)?$/.test(id)) {
          this.error(`${relative(root, importer)} runs in the browser, so it cannot import ${id}. Files named *.server.* are for the server only.`);
        }
      },
    },
    load: {
      order: "pre",
      handler(id) {
        // The server only needs to know which styles a page uses. Skipping their content means
        // Tailwind runs once, for the browser. CSS Modules are kept for their class names.
        if (isServer(this) && isCSSRequest(id) && !/\.module\.\w+$/.test(cleanId(id)) && !/[?&](url|raw|inline)\b/.test(id)) return "";
        if (id === `\0${ROUTES_ID}`) {
          state.scan = scanRoutes(path.join(root, "app"));
          return routesModule(root, state.scan);
        }
        if (id.startsWith(`\0${STYLES_ID}`)) {
          const file = id.slice(STYLES_ID.length + 1);
          // Vite drops a CSS Module when nobody uses its class names, so export them. The default
          // export keeps Vite from removing this file as "only CSS", which would lose the mapping.
          const lines = state.graph[file].css.map((css, i) =>
            /\.module\.\w+$/.test(cleanId(css)) ? `export * as m${i} from ${JSON.stringify(css)};` : `import ${JSON.stringify(css)};`,
          );
          return `${lines.join("\n")}\nexport default 1;`;
        }
      },
    },
    transform(code, id) {
      const file = cleanId(id);
      if (!/\.[cm]?[jt]sx?$/.test(file)) return;
      if (code.includes("use server") && !id.includes(ACTION_SOURCE) && !file.includes("node_modules")) {
        const ast = this.parse(code);
        if (hasDirective(ast, "use server")) {
          const names = exportedNames(ast);
          if (!names) this.error(`${relative(root, id)}: a "use server" file cannot use "export *". List the exports by name.`);
          const from = relative(root, file);
          const hash = createHash("sha256").update(from).digest("hex").slice(0, 16);
          const lines = names.map((name) => {
            const id = JSON.stringify(`${hash}/${name}`);
            const quoted = JSON.stringify(name);
            return reexport(name, isServer(this) ? `action(original[${quoted}], ${id}, ${JSON.stringify(from)}, ${quoted})` : `callAction(${id})`);
          });
          // The browser gets only the calls, never the code of the file.
          const imports = isServer(this)
            ? `import { action } from "ferrojs/action";\nimport * as original from ${JSON.stringify(file + ACTION_SOURCE)};`
            : `import { callAction } from "ferrojs/action-client";`;
          return { code: `${imports}\n${lines.join("\n")}`, map: { mappings: "" } };
        }
        if (/\{\s*["']use server["']/.test(code)) {
          this.error(`${relative(root, id)}: "use server" must be the first line of its own file, not inside a function.`);
        }
      }
      if (!isServer(this)) {
        const secret = !file.includes("node_modules") && !file.startsWith(here) && /\bprocess\.env\.(?!NODE_ENV\b)(\w+)/.exec(code)?.[1];
        if (secret) {
          this.error(
            `${relative(root, id)} runs in the browser and reads process.env.${secret}, which is only available on the server. ` +
              `To make a value public, name it FERRO_PUBLIC_${secret} and read import.meta.env.FERRO_PUBLIC_${secret}.`,
          );
        }
        return;
      }
      if (id.includes(ORIGINAL) || !code.includes("use client")) return;
      const ast = this.parse(code);
      if (!hasDirective(ast, "use client")) return;
      const names = exportedNames(ast);
      if (!names) this.error(`${relative(root, id)}: a "use client" file cannot use "export *". List the exports by name.`);
      const exports = names.map((name) =>
        reexport(name, `island(original[${JSON.stringify(name)}], ${JSON.stringify(relative(root, id))}, ${JSON.stringify(name)})`),
      );
      return {
        code: `import { island } from "ferrojs/island";\nimport * as original from ${JSON.stringify(file + ORIGINAL)};\n${exports.join("\n")}`,
        map: { mappings: "" },
      };
    },
    generateBundle() {
      if (!isServer(this) || !state.scan) return;
      const { routes, root: rootFiles } = state.scan;
      const files = new Set([rootFiles, ...routes].flatMap((r) => [r.file, ...r.layouts, r.loading, r.error?.file, r.notFound?.file]).filter(Boolean));
      const next = (id) => {
        const info = this.getModuleInfo(id);
        return info ? [...info.importedIds, ...info.dynamicallyImportedIds] : [];
      };
      state.graph = Object.fromEntries(
        [...files].map((file) => [relative(root, file), walk(file, next, (id) => this.getModuleInfo(id)?.code)]),
      );
    },
  };
}
