# Settings

Settings live in `ferrojs.config.ts`. Everything is optional. A wrong name or value stops the build with an explanation.

Settings are saved into the build, so run `npm run build` after changing them.

```ts
// ferrojs.config.ts
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "ferrojs";

export default defineConfig({
  site: "https://example.com",
  server: { port: 8080, allowedHosts: ["example.com", "www.example.com"] },
  runtime: { workers: 4 },
  security: { rateLimit: { windowMs: 60_000, max: 300 } },
  redirects: [{ source: "/old-blog/[slug]", destination: "/blog/[slug]", permanent: true }],
  vite: { plugins: [tailwindcss()] },
});
```

Sizes are text such as `"512KB"`, `"1MB"` or `"1GB"`. Times are in milliseconds, except in `cache`, which uses seconds.

## `site`

Your address, without a path. Turns on the sitemap, `robots.txt` and canonical links. See [SEO](seo.md).

## `server`

| Setting | Default | Meaning |
|---|---|---|
| `port` | `3000` | Also `--port` or the `PORT` variable |
| `host` | `"0.0.0.0"` | `"127.0.0.1"` accepts only this computer. Also `--host` or `HOST`. |
| `allowedHosts` | all | Answer only for these site names |
| `bodyLimit` | `"1MB"` | Largest upload |
| `trustProxy` | `false` | Turn on only behind your own proxy, such as nginx. Then visitor addresses and `https` are read from its headers. |
| `shutdownTimeout` | `10000` | Time for running requests to finish when stopping |
| `maxConnections` | `10000` | Open connections at once |
| `https` | off | `{ cert, key, redirectPort }`: speak [HTTPS and HTTP/2](deploying.md#https) without a proxy |
| `metrics` | `false` | Prometheus numbers at `/_ferro/metrics`. Do not make this address public. |

## `runtime`

| Setting | Default | Meaning |
|---|---|---|
| `workers` | `"auto"` | Node.js processes. `"auto"` is one per CPU core. Each uses memory, so set `1` or `2` on small servers. |
| `concurrency` | `100` | Requests one worker handles at a time |
| `maxPendingRequests` | `1000` | Requests that may wait. More get "503". |
| `requestTimeout` | `30000` | Time to start answering before "504" |
| `maxMemoryPerWorker` | `"512MB"` | A worker above this is replaced |
| `hangTimeout` | `10000` | A frozen worker is replaced after this time |

## `security`

| Setting | Default | Meaning |
|---|---|---|
| `csrf` | `true` | Blocks forms sent from other websites. Server functions are always protected. |
| `allowedOrigins` | `[]` | Sites that may send forms, call server functions and open WebSockets, such as `"https://admin.example.com"` |
| `csp` | `false` | [A strict security policy](#a-strict-security-policy) |
| `headers` | see below | Extra headers on every response |
| `rateLimit` | off | `{ windowMs, max }`: requests per visitor address. Static files do not count. |

FerroJS always sends `x-content-type-options: nosniff`, `referrer-policy: strict-origin-when-cross-origin` and `x-frame-options: SAMEORIGIN`. Set the same name in `headers` to change one.

### A strict security policy

If somebody manages to put code into your page, for example through a comment, this stops the browser from running it:

```ts
security: { csp: true }
```

FerroJS then sends a `Content-Security-Policy` header that allows only files from your own site and the scripts FerroJS made itself. Everything else is blocked until you allow it. So list the other sites that your pages use:

```ts
security: {
  csp: {
    "connect-src": ["https://abc.supabase.co", "wss://abc.supabase.co"], // called from the browser
    "script-src": ["https://plausible.io"],
    "img-src": ["https://images.example.com"], // hosts in images.remote are already allowed
    "frame-src": ["https://www.youtube-nocookie.com"],
  },
}
```

If you write a script inside a page, mark it as yours. This works in pages and layouts, not in `"use client"` components:

```tsx
import { useNonce } from "ferrojs";

export function Theme() {
  return <script nonce={useNonce()} dangerouslySetInnerHTML={{ __html: "document.documentElement.dataset.js = '1'" }} />;
}
```

- The policy works in `npm start`, not in `npm run dev`. Before you go online, open every kind of page and look for "Content Security Policy" in the browser's console.
- Libraries that use `eval` do not work with it.
- With `navigation.client`, a link to a page that has its own inline script loads that page in full.
- It is a second wall, not the first. Still never put text from visitors into `dangerouslySetInnerHTML`.

## Others

| Setting | Default | Meaning |
|---|---|---|
| `navigation.client` | `false` | [Change pages without a full reload](pages-and-links.md#keep-things-running-between-pages). The starter app turns it on. |
| `navigation.prefetch` | `true` | Load linked pages early |
| `navigation.viewTransitions` | `false` | Fade between pages |
| `browser` | `"react"` | `"preact"` sends [much less JavaScript](caching.md#make-it-about-8-times-smaller) |
| `images.quality` | `92` | 1 to 100. Lower makes smaller pictures. |
| `images.avif` | `true` | Also make AVIF copies, about half as large as WebP |
| `images.remote` | `[]` | Other websites whose [pictures](pages-and-links.md#pictures-from-other-websites) may be made smaller |
| `images.prepare` | `true` | Convert the pictures of `static` pages during the build |
| `cache.maxSize` | `"128MB"` | Memory for kept pages and data. The least used are dropped first. |
| `performance.maxClientJS` | none | Largest JavaScript per page |
| `compression` | `true` | Smaller downloads |
| `redirects` | `[]` | `{ source, destination, permanent }` |
| `vite` | `{}` | Any [Vite setting](https://vite.dev/config/), such as plugins |

## Variables for `npm start`

| Name | Meaning |
|---|---|
| `PORT`, `HOST` | Where to listen |
| `FERRO_LOG` | `debug` prints every request |
| `FERRO_LOG_FORMAT` | `json` for log tools |
| `FERRO_CACHE_URL` | Redis address, to [share kept pages and data](caching.md#more-than-one-server) between servers |
| `FERRO_SERVER` | Path to your own build of the Rust server |
