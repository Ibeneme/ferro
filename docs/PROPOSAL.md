# Ferro: Phase 0 technical proposal

Status: **approved and built as version 0.1**. Date: 2026-12-28.

Ferro is a full-stack web framework: a Rust server in front, ordinary React and TypeScript behind it. The full requirements are in [BRIEF.md](BRIEF.md). This document says how to build it, where it departs from the brief, and what needs a decision first.

> **This is the design as first proposed.** Version 0.1 follows it with these changes:
>
> - The package is called `ferrojs`.
> - Development runs on Vite and Node.js only, without the Rust server.
> - The Rust side is one crate, not several.
> - Route settings are read by loading the built files, not by parsing the source.
>
> For how it works today, read [How it works inside](how-it-works.md). For what was left out, read [What is missing](limitations.md).

## 1. Decisions requiring approval

| # | Decision | Recommendation | Why it matters now |
|---|---|---|---|
| D1 | Name | Pick a publishable name before Phase 1 | npm `ferro` is taken, and another web framework called Ferro already publishes `ferro-cli` and `ferro-cache` on crates.io ([details](#name-collision)) |
| D2 | JavaScript runtime | Node.js LTS in supervised child processes, not napi-rs in-process | Sets crash isolation, memory limits and compatibility |
| D3 | UI library | React 19; Preact not supported in v1 | Sets the ecosystem promise |
| D4 | React Server Components | Not in v1. Use `load()` plus islands | The largest compatibility gap with Next.js, and the largest security saving |
| D5 | Build tooling | Build on Vite 8 (Rolldown and Oxc) instead of our own bundler driver and HMR | Removes months of undifferentiated work |
| D6 | Navigation | Real document navigations by default, client router opt-in | Keeps static pages at zero JavaScript |
| D7 | Repository shape | Start with 5 crates and 2 npm packages, not 12 and 7 | Easier to change while interfaces are still moving |
| D8 | License | MIT (already applied to this repository) | Hard to change once others contribute |

### Name collision

- npm [`ferro`](https://www.npmjs.com/package/ferro) is an unrelated error-handling package, last published in 2013. `import … from "ferro"` would resolve to someone else's code.
- crates.io [`ferro-rs`](https://crates.io/crates/ferro-rs), [`ferro-cli`](https://crates.io/crates/ferro-cli) and [`ferro-cache`](https://crates.io/crates/ferro-cache) belong to "a Laravel-inspired web framework for Rust", active in 2026.
- On 2026-12-28 the npm registry returned no package for `ferrojs`, `create-ferro` or `create-ferrojs`. Trademarks were not checked.

Code samples below use `ferro` as a placeholder.

## 2. JavaScript runtime

**Recommendation: Node.js LTS, run as child processes supervised by the Rust server.** The order of criteria is compatibility, then reliability, then measured performance.

| Criterion | Node.js | Bun | deno_core (embedded V8) |
|---|---|---|---|
| npm compatibility | Reference implementation | High; differences are treated as bugs | Not provided by `deno_core`; needs Deno's higher layers |
| Node API compatibility | Complete by definition | Broad, with [documented gaps](https://bun.com/docs/runtime/nodejs-compat) | None in `deno_core`. Deno itself reports [over 75% of Node's test suite passing](https://docs.deno.com/runtime/fundamentals/node/) as of 2.8 |
| Native addons | Full (Node-API and V8 API) | [Node-API reimplemented](https://bun.com/docs/runtime/node-api); most addons work | Deno supports Node-API; the embedder must supply it |
| Rust integration | Process + IPC, or napi-rs 3 | Process + IPC, or Node-API | Direct, in-process |
| Startup time | Not measured | Not measured | Not measured |
| Memory usage | Not measured | Not measured | Not measured |
| Worker isolation | OS process | OS process. Its `worker_threads` ignores `resourceLimits` | V8 isolates sharing one process |
| Streaming | Node and Web streams | Node and Web streams | Embedder builds it |
| Platforms | All Ferro targets | To be confirmed for each target | Needs V8 builds for each target |
| Maintenance cost for Ferro | Low | Low to medium | High: 0.x API, V8 upgrades, Web and Node APIs |
| Long-term viability | Foundation-governed, published LTS schedule | Active, owned by Anthropic | Active, shaped by Deno's needs |

Disclosure: this proposal was drafted with Claude, made by Anthropic, which owns Bun.

**Why child processes instead of napi-rs in-process.** With napi-rs, Rust and JavaScript share a process. An out-of-memory abort, a segfaulting addon or `process.exit()` in application code would take down the HTTP server. The brief requires the server to keep accepting connections when workers fail, which only a process boundary gives. The price is IPC cost per dynamic request. Static and cached responses never pay it.

**Hybrid path.** The worker protocol is the runtime adapter. Bun or Deno could later run the same worker script, once the compatibility suite passes on them. An embedded V8 runtime is not planned.

**Supported versions:** Node 26 (active LTS) and Node 24 (maintenance LTS, supported until April 2028), per the [Node release schedule](https://github.com/nodejs/Release).

## 3. React versus Preact

**Recommendation: React 19.** Preact stays an experiment until the compatibility suite can measure it.

| Criterion | React 19.3 | Preact 11.3 |
|---|---|---|
| Server rendering and streaming | `renderToPipeableStream`, `renderToReadableStream` | Both available in `preact-render-to-string` |
| Third-party UI libraries | Reference target | Through `preact/compat`, which [aims for but does not claim](https://preactjs.com/guide/v10/differences-to-react) full parity |
| Events | Synthetic event system | Native DOM events; bubbling through portals differs |
| Bundle size | Larger | Smaller. Both to be measured on the same island |
| Migration from Next.js | Components move unchanged | Each dependency needs checking |

React's size matters less here because a page without islands ships no React at all.

### No React Server Components in v1 (D4)

- React's docs say the APIs for building an RSC framework [do not follow semver](https://react.dev/reference/rsc/server-components) and may break between 19.x minors.
- [CVE-2025-55182](https://react.dev/blog/2025/12/03/critical-security-vulnerability-in-react-server-components) (CVSS 10.0) was unauthenticated remote code execution in the RSC payload decoder. Without that decoder, Ferro does not carry that attack surface.
- Islands already meet the goal of shipping less JavaScript.

**What this costs.** Async server components, server actions and passing server-rendered children through client components do not port from Next.js. This makes Ferro "React-compatible", not "Next.js App Router-compatible", and the docs must say so.

## 4. Rust server architecture

```mermaid
flowchart TD
  C[Client] --> H[HTTP server]
  H --> L[Limits, host check, request ID]
  L --> R[Route match from manifest]
  R -->|static asset or static page| F[File response]
  R -->|has JavaScript middleware| Q
  R -->|incremental page| K{Cache fresh?}
  K -->|yes| O[Cached response]
  K -->|no, one request per key| Q[Bounded queue]
  Q -->|queue full| B[503 with Retry-After]
  Q --> W1[Node worker 1]
  Q --> W2[Node worker N]
  W1 --> S[Stream to client]
  W2 --> S
```

| Responsibility | Choice | Version checked | Note |
|---|---|---|---|
| Async runtime | Tokio | 1.55.1 | |
| HTTP | hyper + hyper-util | 1.13.1 / 0.1.22 | |
| Web framework | None; Axum 0.8.9 not adopted | | Routes come from a manifest at runtime, so Axum's typed routing goes unused |
| Middleware, compression | Tower + tower-http | 0.5.3 / 0.7.1 | Streaming responses must flush through compression; tested in Phase 2 |
| Routing | Own matcher | | Needs Next-style precedence, optional catch-alls and readable conflict errors. `matchit` 0.9.2 is the fallback |
| Serialization | Serde | 1.0.230 | Manifest and config |
| Memory cache | Moka | 0.12.16 | Size-weighted eviction |
| Logging | tracing | 0.1.45 | |
| TLS and HTTP/2 | Reverse proxy or CDN in v1 | | Revisit if standalone TLS is requested |

Rules that apply everywhere:

- Every queue is bounded. When it is full, the server answers 503 at once.
- File hashing, image work and compression of large static files run off the async threads. Static files are precompressed at build.
- Client disconnects cancel the matching worker request.
- On SIGTERM: fail readiness, stop accepting, drain until `shutdownTimeout`, then stop workers.

**Route precedence:** static, then `[param]`, then `[...catchAll]`, then `[[...optional]]`, compared segment by segment. Two routes that match the same set of URLs fail the build, for example `/a/[id]` and `/a/[slug]`, or the same path in two groups.

## 5. Compiler and bundler architecture

**Recommendation: build on Vite 8, with Ferro's analysis as Vite plugins.** Vite 8 bundles with Rolldown, which [reached 1.0 in May 2026](https://voidzero.dev/posts/announcing-rolldown-1-0) and uses Oxc.

| Option | Gain | Cost |
|---|---|---|
| **Vite 8 (recommended)** | HMR, React Fast Refresh, CSS, source maps, npm edge cases, existing plugins | Build and dev run in Node; tied to Vite's release cycle. Its [Environment API](https://vite.dev/guide/api-environment), which we would use for the server/client split, is still a release candidate |
| Rolldown directly | Fewer layers | We write HMR and dev serving. Rolldown's watch mode is still marked experimental |
| Oxc + Rolldown Rust crates | One Rust process | Rolldown's stability promise covers options and plugin hooks, not clearly its Rust API; `oxc` is 0.164 |

Rust owns serving; JavaScript tooling owns building. The two meet at the manifest.

```mermaid
flowchart TD
  A[app/ source] --> B[Route scan and conflict check]
  B --> D[Vite 8: server build]
  D --> E[Island and boundary analysis]
  E --> G[Vite 8: client build, one entry per island]
  D --> P[Prerender static pages in a Node worker]
  G --> P
  P --> M[manifest.json, HTML, hashed assets, .br and .gz]
  M --> S[Rust server]
```

- **Manifest.** Versioned JSON with sorted keys and no timestamps. It holds routes, layouts, middleware matchers, render mode, cache policy, island entries, CSS, assets, budgets and the *names* of environment variables used. The server refuses a manifest version it does not know.
- **Config.** `ferro.config.ts` is evaluated once, at build, and written into the manifest. `ferro start` runs no config code. Host, port and worker count can be overridden by environment variables.
- **Static route exports.** `render`, `cache` and `performance` must be literals so that they can be read without running the module. Anything else is a build error that names the line.
- **Build cache.** Start with Vite's caching. Add per-route prerender reuse, keyed by content hash and checked on read, only once build times show a need.
- **Dev mode.** The Rust binary fronts the app, as in production, and proxies module and HMR traffic to Vite.
- **Type checking.** `ferro check` runs the project's own `tsc`.

## 6. Worker isolation and IPC

**One OS process per worker.** Node's docs state that `worker_threads` [`resourceLimits`](https://nodejs.org/api/worker_threads.html) cover only the JS engine, not `ArrayBuffer`s, and that the process may still abort when memory runs out globally. Threads are therefore neither a hard memory limit nor crash isolation.

| Concern | Design |
|---|---|
| Pool size | `auto` = available CPU count, respecting container limits |
| Scheduling | Fewest in-flight requests; per-worker concurrency cap |
| Memory | V8 heap flag plus resident-memory polling. Above the limit, the worker drains and is replaced. **This is a soft limit.** A hard limit needs cgroups or a container |
| Crash | In-flight requests fail with 502, the worker restarts with exponential backoff, and a crash loop fails readiness |
| Hang | A blocked event loop misses heartbeats and the process is killed |
| Timeout | Cancel the request, then kill the worker if it does not respond |
| Retry | Never automatic, not even for GET, because the handler may already have had effects |

Processes are not a security sandbox either. Node's own [permission model](https://nodejs.org/api/permissions.html) is documented as no protection against malicious code. Application code is trusted.

### Transport

| Option | Verdict |
|---|---|
| **Unix domain socket / Windows named pipe** | Recommended. Node's `net` supports both, and access is limited by file permissions or pipe ACL |
| Standard input/output | Rejected. Application or addon writes to stdout would corrupt the protocol |
| Local TCP | Rejected. Other users on the machine can connect |
| napi-rs calls | Rejected for v1 because there is no crash isolation |

### Protocol

Length-prefixed frames, multiplexed over one connection per worker:

```text
u32 length | u8 type | u32 stream id | payload
```

| Frame | Direction | Payload |
|---|---|---|
| `REQUEST` | Rust → worker | method, url, headers, routeId, params, trace ID |
| `RESPONSE` | worker → Rust | status, headers |
| `BODY` | both | raw bytes, never encoded as text |
| `END` | both | none |
| `CREDIT` | both | bytes the receiver can accept (backpressure) |
| `CANCEL` | both | reason |
| `ERROR` | worker → Rust | name, message, stack; redacted before reaching a client |
| `PING` / `PONG` | both | load and memory statistics |

Two departures from the brief's sketch: IDs are integers scoped to a connection, and `params` values can be arrays, because catch-all routes need them.

**Metadata encoding: JSON, behind a version byte.** In [`benchmarks/ipc-spike`](../benchmarks/ipc-spike), a hand-written binary encoding showed no consistent gain over JSON. Bodies are raw bytes either way.

Lowest and highest of 6 runs (Node 24.22.3 and 26.13.1, 3 rounds each) on GitHub-hosted Ubuntu 24.04 runners, AMD EPYC 9V74:

| Transport | Metadata | Median round trip, µs | Pipelined requests/s, thousands | Stream, MiB/s |
|---|---|---|---|---|
| Unix socket | JSON | 23–32 | 140–161 | 1627–2346 |
| Unix socket | Binary | 22–31 | 137–166 | 1737–2064 |
| Loopback TCP | JSON | 30–35 | 60–78 | 1327–1649 |
| Loopback TCP | Binary | 29–32 | 73–85 | 1442–1625 |
| stdio | JSON | 20–22 | 147–172 | 1251–1416 |
| stdio | Binary | 19–22 | 137–201 | 1230–1494 |

Unix sockets handled about twice the pipelined requests of loopback TCP. Standard input/output was as fast or faster on small messages, so rejecting it is a safety choice, not a speed one. These shared runners are good enough to choose a design but not for public performance claims, and Windows named pipes are untested.

## 7. Rendering architecture

| Mode | HTML produced | JavaScript runs per request | Request data |
|---|---|---|---|
| `static` | At build | No | Not available |
| `incremental` | On first request, then cached | Only on miss or revalidation | Params and declared query keys only |
| `dynamic` | Every request | Yes | Everything |

Streaming is a property of `dynamic` and cache-miss renders, not a fourth mode. The default is `static` when a route has no dynamic params and no `load()`; otherwise `render` must be stated. Nothing becomes cached by inference.

### Streaming, status codes and metadata

HTTP sends the status before the body, so a page that has started streaming cannot turn into a 404. The rule:

- What `load()` **awaits** is resolved before headers are sent. Redirects, 404s and metadata are always correct.
- **Promises returned unawaited** inside the result stream later through Suspense.
- An error after headers renders the nearest `error.tsx` boundary, is logged with its trace ID, and leaves the status unchanged.

This differs from Next.js: on a first document request, `loading.tsx` covers deferred promises, not the time `load()` itself takes.

React streaming uses small inline scripts to swap in late content, so streamed pages are not strictly zero-JavaScript. Under a Content Security Policy they need a nonce.

### Islands

- `"use client"` marks a component as an island. Its module graph becomes its own client entry, with shared chunks split out.
- `client:load` (default), `client:idle`, `client:visible`, `client:media="…"` and `client:only` choose when it hydrates. These are valid JSX namespaced attributes. Ferro's compiler pass removes them before the JSX transform, because React does not accept them. Typing is to be proven in Phase 3.
- Props crossing the boundary must be serializable. Functions are a build error where detectable, otherwise a render error.
- React context does not cross islands. Shared state goes through a module-level store.

**Open technical risk.** Hydrating an island that was rendered inside a larger React tree can mismatch `useId` values, which derive from tree position. Phase 3 begins with a spike comparing per-island render roots with in-tree rendering. If neither is sound, the island design changes.

### Navigation (D6)

`<Link>` renders a plain `<a>`. The browser then provides history, focus, modified clicks, screen-reader behavior and scroll restoration for free. Speculation Rules and cross-document View Transitions add speed where supported; both are progressive enhancements, and [Speculation Rules are not Baseline](https://developer.mozilla.org/en-US/docs/Web/API/Speculation_Rules_API).

An opt-in client router is for apps that must keep island state across pages. It has to reimplement everything listed above, so it ships only with full accessibility tests.

### Mutations

Standard forms posting to `route.ts` handlers, with a redirect afterwards. They work without JavaScript. Typed server actions are deferred together with RSC.

## 8. Caching architecture

| Level | Owner | Phase | Works on one server | Needs shared infrastructure |
|---|---|---|---|---|
| Browser, CDN | `Cache-Control` headers | 4 | Yes | CDN purge is the operator's job |
| Rendered HTML, memory | Rust (Moka) | 4 | Yes | |
| Rendered HTML, disk | Rust | 4 | Yes, survives restarts | |
| Data cache | Rust, through IPC | 4 | Yes | |
| Optimized images | Rust, disk | 4 | Yes | |
| Distributed | Redis adapter | After 4 | | Yes |

**Tags use version counters.** Each entry records its tags' versions as they were when rendering *started*. `revalidateTag` increments a counter, and an entry with an older version is stale. This handles the race where data changes during a render, and invalidation costs the same for ten pages or a million. Across replicas the counters live in Redis. Without it, invalidation affects only the server that received the call, and the docs must say so.

**Cache key:** build ID, validated host, route ID, params, declared query keys, declared `Vary` headers. Undeclared query parameters are not in the key.

**Safety rules:**

1. In `static` and `incremental` routes, reading cookies, authorization, undeclared headers or undeclared query keys **throws**. Unkeyed input cannot then reach a shared entry, which prevents both data leaks and cache poisoning.
2. Responses with `Set-Cookie`, `private` or `no-store` are never stored.
3. Concurrent misses for a key share one render. Waiters are bounded and time out.
4. Middleware runs **before** cache lookup, so authentication cannot be bypassed by a cached page.
5. If revalidation fails, the stale entry is served until its stale window ends.

**Consequence of rule 4.** JavaScript middleware forces a worker call even for a cached page. Common jobs (headers, redirects, CORS, rate limits, body limits) are therefore config handled in Rust, and `middleware.ts` applies only to routes it matches.

## 9. Monorepo structure

```text
ferro/
├── crates/
│   ├── ferro-manifest/   route, config and manifest types
│   ├── ferro-worker/     process supervision and IPC
│   ├── ferro-server/     HTTP, routing, assets, cache (as modules)
│   ├── ferro-images/     added in Phase 4; isolates heavy dependencies
│   └── ferro-cli/        the binary
├── packages/
│   ├── ferro/            runtime, Vite plugins, /navigation, /image, /cache
│   └── create-ferro/
├── examples/  benchmarks/  tests/  docs/
```

Dependencies point one way: `cli → server → worker → manifest`. The brief's 12 crates and 7 packages describe responsibilities, and most start as modules. A module becomes a crate when a second consumer or a heavy dependency calls for it. Subpath exports keep imports the same if a package is split later.

Binaries ship as per-platform npm packages listed in `optionalDependencies`. A small JavaScript launcher picks the right one and passes its own Node path to the server. Unsupported platforms get an error naming the platform and the build-from-source steps.

## 10. Public developer API

The file conventions, API handlers and `defineConfig` follow the brief. Changes:

```tsx
// app/blog/[slug]/page.tsx
import { notFound } from "ferro";
import type { Route } from "./+types/page"; // generated

export const render = "incremental";
export const cache = { maxAge: 60, staleWhileRevalidate: 300, tags: ["posts"] };

export async function load({ params, signal }: Route.LoadArgs) {
  const res = await fetch(`https://api.example.com/posts/${params.slug}`, { signal });
  if (res.status === 404) notFound();
  if (!res.ok) throw new Error(`Posts API returned ${res.status}`);
  return { post: await res.json() };
}

export const metadata = ({ data }: Route.MetadataArgs) => ({ title: data.post.title });

export default function BlogPost({ data }: Route.PageProps) {
  return <h1>{data.post.title}</h1>;
}
```

- **Inferred types.** `ferro dev` and `ferro build` generate types for params and `load()` results. This replaces the repeated `Awaited<ReturnType<typeof load>>`.
- **Upstream failures are not 404s.** The brief's sample turns any failed upstream call into "not found", which could cache an outage as a missing page.
- **`metadata` stays a plain function of data.** Nested metadata merges by key, with the page overriding its layouts.
- **Middleware.** `next()` returns a new `Response` with mutable headers, so the brief's example works as written. A `Response` from `fetch()` has immutable headers and must be copied first.
- **Validation.** Zod and Valibot run in user code; no adapter is needed in v1.
- **`X-Powered-By`** is not sent by default.

**Limits on budgets.** Bundle size budgets fail the build. `maxLCP`, `maxINP` and `maxServerTime` cannot be known at build time and are checked only by a CI run against a real browser.

## 11. Security risks

| Risk | Mitigation | Phase |
|---|---|---|
| Private data in a shared cache | Section 8, rules 1, 2 and 4 | 4 |
| Cache poisoning | Undeclared input throws; host allowlist | 1, 4 |
| Secrets in client bundles | Only `FERRO_PUBLIC_*` is inlined. Other `process.env` reads and `*.server.ts` imports in client code fail the build. Secrets copied through ordinary values are **not** detectable | 3 |
| CSRF | `Origin` / `Sec-Fetch-Site` check on unsafe methods, on by default | 4 |
| XSS through island props or JSON-LD | One serializer that escapes `<`, `>`, `&` and U+2028/9, with fuzz tests | 2, 3 |
| Content Security Policy and cached HTML | Nonces only for dynamic pages, hashes for cached ones. A cached nonce is worthless | 4 |
| Request smuggling | hyper's parser, no custom HTTP parsing, tests behind a proxy | 1 |
| Path traversal | Assets are served from the manifest's list, never from a joined path | 1 |
| SSRF in the image optimizer | Host allowlist; resolve, reject private ranges, connect to that same address; recheck each redirect | 4 |
| Decompression bombs | Pixel and byte limits before decode, fixed output widths, bounded pool | 4 |
| Denial of service | Bounded queue, body limits, header and idle timeouts | 1 |
| Forwarded headers spoofed | Ignored unless the peer is a configured trusted proxy | 1 |
| Error detail leaked | Clients get a trace ID only; source maps are not served in production | 2 |
| Dependency compromise | `cargo audit`, `pnpm audit`, lockfiles, npm provenance on releases | 1, 5 |
| Time Travel capturing personal data | Allowlist capture instead of removing known-bad fields. Off by default | 6 |

Time Travel's "block external writes" can only cover `fetch` and similar hooks. Raw sockets and database drivers can bypass it, so replay is for development databases only.

## 12. npm and Node compatibility limits

| Works by design (to be proven by tests) | Limited | Not supported in v1 |
|---|---|---|
| Pure JavaScript packages, ESM and CommonJS | CSS-in-JS libraries that need streaming hooks | React Server Components, server actions |
| Native addons with builds for the platform | Component libraries relying on one app-wide provider: context does not cross islands | `next/*` imports |
| Database clients | In-memory state: not shared between workers, lost on recycling | Edge runtimes |
| `node:` modules | Connection pools: total = pool size × workers × replicas | WebSocket upgrade in `route.ts` |

A public matrix, generated by tests, will be the only source for compatibility claims. First candidates: Prisma, Drizzle, `pg`, `sharp`, Zod, TanStack Query, Radix UI, Tailwind CSS.

## 13. Benchmark methodology

- **Same app, two frameworks**, checked to return equivalent HTML before timing. Next.js uses its documented production setup, and its configuration is open to correction by pull request.
- **Separate machines** for load generator and server, on named hardware. Shared CI runners detect regressions only and never support public claims.
- **Open-loop load** at fixed arrival rates, so slow responses are not hidden by a waiting client. Report latency at 50%, 75% and 90% of each framework's own peak.
- **At least 5 runs** in alternating order. Publish median, spread and every raw file. Discard runs where background load exceeds a stated limit, and say so.
- **Baselines:** a bare hyper server and a bare Node server, to separate framework cost from platform cost.
- **Same resources:** equal CPU and memory limits, counting *all* processes. Ferro's Node workers count toward its memory.
- **Browser metrics:** LCP and CLS from lab runs. INP needs real interaction, so it is reported only for scripted interactions and labeled that way.

Scenarios are those in the brief's section 21. Expected result, to be tested rather than claimed: gains on static, cached and overloaded cases, and little or none on dynamic rendering, where React dominates both frameworks.

## 14. Phased roadmap

| Phase | Builds | Done when |
|---|---|---|
| 0 | This proposal | D1–D8 are decided |
| 1 | HTTP server, routing, `route.ts`, worker supervision, IPC, dev server | Killing a worker under load never drops the listener; route conflicts fail the build; CI passes on Linux, macOS and Windows |
| 2 | React rendering, layouts, `load`, metadata, static output, streaming | Blog example; static pages ship 0 bytes of JavaScript; error after headers tested |
| 3 | Islands, document navigation, optional router | `useId` spike resolved; dashboard example works with JavaScript off where applicable; accessibility tests pass |
| 4 | HTML and data cache, tags, middleware, limits, images | Catalog example; leak and poisoning tests pass; stampede test shows one render |
| 5 | Release binaries, Docker, logs, health, benchmarks | Install without Rust on every listed platform; first public benchmark with raw data |
| 6 | Signature features, one release each | Each has tests and docs |

Two items move earlier than in the brief: bounded queues, body limits and host checks go to Phase 1, and content hashing goes to Phase 2. "Production-ready" is not used before Phase 5 ends and outside users have run real workloads.

## 15. Engineering risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Scope: this competes with funded teams | High | High | Strict phases. Phase 2 must be useful by itself |
| Name conflict blocks publishing | Certain with the current name | High | D1 first |
| No measurable gain on dynamic pages | High | Medium | Position on static, cached and overload behavior, and on less client JavaScript |
| Teams expect full App Router compatibility | High | High | State the RSC gap in the README; `ferro migrate next` reports, never guesses |
| Island hydration mismatches | Medium | High | Spike at the start of Phase 3 |
| Streaming bugs in cancellation and backpressure | Medium | High | Protocol tests with injected faults, before features |
| Vite or Rolldown changes break us | Medium | Medium | Pin versions; nightly CI against the latest |
| Windows differences (pipes, signals) | Medium | Medium | Windows CI from the first commit of Phase 1 |
| Memory: N Node processes per server | Medium | Medium | Measure in Phase 1; document sizing |
| Few maintainers | High | High | Small core, written decisions, few dependencies |

## 16. Sources and gaps

Versions were read from the crates.io, npm and nodejs.org registries on 2026-12-28. Documentation claims link to the page they came from.

**Not verified:** IPC over Windows named pipes; startup and memory for any runtime; React and Preact bundle sizes; image libraries (Phase 4); platform coverage for Bun; which npm packages work; trademark status of the name.
