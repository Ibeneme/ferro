// Loads ferrojs.config.* and checks it, so mistakes are reported in plain words.
import { existsSync } from "node:fs";
import path from "node:path";
import { loadConfigFromFile, loadEnv } from "vite";
import { contentPolicy, isPolicy, POLICY, POLICY_HEADER, remoteOrigin } from "./policy.js";
import { parseRoute } from "./routes.js";

const is = {
  boolean: [(v) => typeof v === "boolean", "true or false"],
  string: [(v) => typeof v === "string" && v !== "", "text"],
  count: [(v) => Number.isInteger(v) && v >= 0, "a whole number"],
  positive: [(v) => Number.isInteger(v) && v > 0, "a whole number above 0"],
  port: [(v) => Number.isInteger(v) && v >= 0 && v < 65536, "a port number"],
  size: [(v) => parseSize(v) !== null, 'a size such as "256MB"'],
  strings: [(v) => Array.isArray(v) && v.every((x) => typeof x === "string"), "a list of text values"],
  object: [(v) => v !== null && typeof v === "object" && !Array.isArray(v), "an object"],
  list: [Array.isArray, "a list"],
};

const SCHEMA = {
  site: [(v) => /^https?:\/\/[^/?#]+$/.test(v) && URL.canParse(v), 'your address without a path, such as "https://example.com"'],
  server: {
    host: is.string, port: is.port, shutdownTimeout: is.count, bodyLimit: is.size, maxConnections: is.positive,
    trustProxy: is.boolean, allowedHosts: is.strings, metrics: is.boolean,
    https: { cert: is.string, key: is.string, redirectPort: is.port },
  },
  runtime: {
    workers: [(v) => v === "auto" || is.positive[0](v), '"auto" or a whole number above 0'], concurrency: is.positive,
    requestTimeout: is.positive, maxPendingRequests: is.count, maxMemoryPerWorker: is.size, hangTimeout: is.positive,
  },
  cache: { maxSize: is.size },
  images: {
    quality: [(v) => Number.isInteger(v) && v >= 1 && v <= 100, "a number from 1 to 100"], avif: is.boolean, prepare: is.boolean,
    remote: [(v) => Array.isArray(v) && v.every(remoteOrigin), 'a list of hosts, such as ["images.example.com"]'],
  },
  security: {
    csrf: is.boolean, allowedOrigins: is.strings, headers: is.object,
    csp: [isPolicy, `true, or more sources per directive, such as { "connect-src": ["https://api.example.com"] }. Directives: ${Object.keys(POLICY).join(", ")}`],
    rateLimit: { windowMs: is.positive, max: is.positive },
  },
  browser: [(v) => v === "react" || v === "preact", '"react" or "preact"'],
  navigation: { client: is.boolean, prefetch: is.boolean, viewTransitions: is.boolean },
  performance: { maxClientJS: is.size },
  compression: is.boolean,
  redirects: is.list,
  vite: is.object,
};

/** "50KB" -> 51200. Numbers are bytes. */
export function parseSize(value) {
  if (Number.isInteger(value) && value >= 0) return value;
  const m = /^(\d+(?:\.\d+)?)\s*(B|KB|MB|GB)$/i.exec(value);
  return m ? Math.round(m[1] * 1024 ** ["B", "KB", "MB", "GB"].indexOf(m[2].toUpperCase())) : null;
}

export function validate(config, schema = SCHEMA, prefix = "") {
  const problems = [];
  for (const [key, value] of Object.entries(config)) {
    const rule = schema[key];
    if (value === undefined) continue;
    if (!rule) problems.push(`"${prefix}${key}" is not a known option. Options here: ${Object.keys(schema).join(", ")}.`);
    else if (Array.isArray(rule)) {
      if (!rule[0](value)) problems.push(`"${prefix}${key}" must be ${rule[1]}, but it is ${JSON.stringify(value)}.`);
    } else if (!is.object[0](value)) problems.push(`"${prefix}${key}" must be an object.`);
    else problems.push(...validate(value, rule, `${prefix}${key}.`));
  }
  return problems;
}

/** The part of the config the Rust server reads. */
export function serverConfig({ server = {}, runtime = {}, cache = {}, images = {}, security = {}, compression = true, redirects = [] }) {
  const { prepare, ...imageSettings } = images;
  const { csp, ...securitySettings } = security;
  if (server.https && !(server.https.cert && server.https.key)) throw new Error('"server.https" needs both files: { cert: "cert.pem", key: "key.pem" }.');
  const policy = contentPolicy({ security, images });
  if (policy && Object.keys(security.headers ?? {}).some((name) => name.toLowerCase() === POLICY_HEADER)) {
    throw new Error('Use either "security.csp" or a content-security-policy in "security.headers", not both.');
  }
  const size = (object, key) => (object[key] === undefined ? {} : { [key]: parseSize(object[key]) });
  return {
    server: { ...server, ...size(server, "bodyLimit") },
    runtime: {
      ...runtime,
      ...size(runtime, "maxMemoryPerWorker"),
      ...(runtime.workers === undefined ? {} : { workers: runtime.workers === "auto" ? 0 : runtime.workers }),
    },
    cache: size(cache, "maxSize"),
    images: imageSettings,
    security: {
      csrf: true,
      ...securitySettings,
      headers: {
        "x-content-type-options": "nosniff",
        "referrer-policy": "strict-origin-when-cross-origin",
        "x-frame-options": "SAMEORIGIN",
        ...(policy && { [POLICY_HEADER]: policy }),
        ...security.headers,
      },
    },
    compression,
    redirects: redirects.map((r) => {
      if (typeof r?.source !== "string" || typeof r?.destination !== "string") {
        throw new Error('Each entry in "redirects" needs a source and a destination.');
      }
      return { segments: parseRoute(r.source), destination: r.destination, permanent: r.permanent ?? false };
    }),
  };
}

/** Real environment variables win over .env files. */
export function loadEnvFiles(root, mode) {
  for (const [key, value] of Object.entries(loadEnv(mode, root, ""))) process.env[key] ??= value;
}

export async function loadConfig(root, mode) {
  loadEnvFiles(root, mode);
  const file = ["ts", "js", "mjs"].map((ext) => path.join(root, `ferrojs.config.${ext}`)).find(existsSync);
  if (!file) return {};
  const result = await loadConfigFromFile({ command: mode === "development" ? "serve" : "build", mode }, file, root);
  const config = result?.config ?? {};
  const problems = validate(config);
  if (problems.length) throw new Error(`${path.basename(file)} has a problem:\n  - ${problems.join("\n  - ")}`);
  return config;
}
