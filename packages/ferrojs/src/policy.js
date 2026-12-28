// The strict Content-Security-Policy. Apart from config.js, which needs Vite, because workers use it too.

/** "images.example.com" -> "https://images.example.com", or null when it is not a host. */
export function remoteOrigin(entry) {
  if (typeof entry !== "string") return null;
  const url = URL.parse(entry.includes("://") ? entry : `https://${entry}`);
  return url && /^https?:$/.test(url.protocol) && !url.username && url.href === `${url.origin}/` && !/[*/]$|\*/.test(entry) ? url.origin : null;
}

/** What `security.csp: true` allows. Styles stay open, because every style={{ }} in React is an inline style. */
export const POLICY = {
  "script-src": ["'self'"], "default-src": ["'self'"], "style-src": ["'self'", "'unsafe-inline'"], "img-src": ["'self'", "data:", "blob:"],
  "font-src": ["'self'", "data:"], "media-src": ["'self'", "blob:"], "connect-src": ["'self'"], "frame-src": ["'self'"], "worker-src": ["'self'"],
  "manifest-src": ["'self'"], "object-src": ["'none'"], "base-uri": ["'self'"], "form-action": ["'self'"], "frame-ancestors": ["'self'"],
};
export const POLICY_HEADER = "content-security-policy";
const isSource = (v) => typeof v === "string" && /^[^\s;,]+$/.test(v);
export const isPolicy = (v) => typeof v === "boolean" || ((v !== null && typeof v === "object") && Object.entries(v).every(([k, list]) => Object.hasOwn(POLICY, k) && Array.isArray(list) && list.every(isSource)));

/** The Content-Security-Policy header, or undefined. Pages add their own scripts to it with `allowScripts`. */
export function contentPolicy({ security: { csp } = {}, images = {} }) {
  if (!csp) return;
  // <Image> sends the browser to the original when it cannot be converted.
  const more = { ...csp, "img-src": [...(csp["img-src"] ?? []), ...(images.remote ?? []).map(remoteOrigin)] };
  return Object.entries(POLICY).map(([name, sources]) => {
    const all = [...new Set([...sources, ...(more[name] ?? [])])];
    return [name, ...(all.length > 1 ? all.filter((s) => s !== "'none'") : all)].join(" ");
  }).join("; ");
}
export const allowScripts = (policy, sources) => (sources.length ? policy.replace("script-src", `script-src ${sources.join(" ")}`) : policy);
