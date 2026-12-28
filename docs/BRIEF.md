# FERRO — The Rust-Powered Web Framework

## Motto

**“Ship less, feel instant.”**

## 1. Your role

You are a principal software architect, senior Rust engineer, JavaScript runtime specialist, full-stack framework engineer, web performance expert, and product designer.

Your task is to design and incrementally build **Ferro**, a production-grade, open-source, full-stack web framework that competes with Next.js, Remix, Astro, and Nuxt.

Ferro must combine:

- The raw performance and memory efficiency of Rust.
- The flexibility and npm ecosystem compatibility of JavaScript and TypeScript.
- The developer experience of Next.js.
- The minimal client-side JavaScript philosophy of Astro.
- The progressive enhancement philosophy of Remix.
- The performance-first architecture of modern edge and server frameworks.
- A beautiful, intuitive developer experience.

Ferro is not simply a Rust web server that serves JavaScript applications. It is a complete framework with its own compiler pipeline, rendering architecture, runtime integration, routing system, caching engine, development server, production server, CLI, and deployment strategy.

Do not produce a superficial prototype and call it production-ready.

Build the system incrementally, with working code, integration tests, documentation, benchmarks, and explicit compatibility reports.

---

# 2. The core philosophy

Ferro must be built around the following principles.

### 2.1 Rust at the core

Rust should power performance-critical infrastructure:

- HTTP server.
- Request routing.
- Response streaming.
- Static file serving.
- Compression.
- Caching.
- Image optimization.
- Request scheduling.
- Worker orchestration.
- Middleware infrastructure.
- Asset delivery.
- Connection management.
- Production process management.

Application developers must not be required to write Rust.

They should write ordinary JavaScript, TypeScript, TSX, and CSS.

### 2.2 JavaScript without friction

Developers must be able to:

- Install Ferro through npm.
- Use existing npm packages.
- Write standard JavaScript and TypeScript.
- Use React-compatible components.
- Access familiar Web APIs.
- Connect to databases.
- Build REST APIs.
- Perform server-side rendering.
- Build full-stack applications without learning Rust.

The Rust toolchain must not be required on end-user machines when official prebuilt binaries are available.

### 2.3 Ship the minimum necessary

Ferro must minimize:

- Client-side JavaScript.
- Hydration work.
- Network requests.
- Unnecessary server rendering.
- Duplicate data fetching.
- Blocking operations.
- Bundle size.
- Memory consumption.
- Build time.

Do not send a JavaScript runtime to the browser when the page does not need one.

### 2.4 Web standards first

Use standard Web APIs wherever practical:

- `Request`
- `Response`
- `Headers`
- `URL`
- `FormData`
- `ReadableStream`
- `AbortController`
- `fetch`
- `Blob`
- `WebSocket`
- Web Crypto APIs

Avoid inventing proprietary abstractions where existing web standards already solve the problem.

### 2.5 Performance must be measurable

Never claim that Ferro is faster than Next.js or another framework without reproducible benchmarks.

Every performance claim must include:

- Test environment.
- Hardware.
- Operating system.
- Runtime versions.
- Framework versions.
- Application source code.
- Benchmark scripts.
- Concurrency.
- Request duration.
- Cache configuration.
- Raw results.

---

# 3. Initial architecture investigation

Before writing implementation code, investigate the latest official documentation and stable releases for all proposed technologies.

Do not rely on outdated knowledge or invent unsupported APIs.

Evaluate the following candidates.

## 3.1 Rust server stack

| Component | Candidates | Responsibility |
|---|---|---|
| Async runtime | Tokio | Asynchronous execution |
| HTTP server | Hyper | Low-level HTTP handling |
| Web framework | Axum | Request handling and middleware integration |
| HTTP utilities | Tower | Middleware, limits, timeouts |
| Compression | tower-http or equivalent | Brotli, gzip and compression |
| Serialization | Serde | Configuration and IPC serialization |
| Filesystem | Tokio filesystem APIs | Asynchronous file access |
| Image processing | image, libvips alternatives | Image transformation |
| Caching | Moka, Redis-compatible adapters | Memory and distributed caching |
| Logging | tracing | Structured logs and diagnostics |

Determine which components Ferro should adopt and which responsibilities should be implemented internally.

## 3.2 JavaScript runtime comparison

Compare:

### Option A — Node.js with napi-rs

Evaluate:

- Node.js compatibility.
- Native Rust integration.
- npm package compatibility.
- Worker threads.
- Child processes.
- Node built-in modules.
- Native addons.
- Startup overhead.
- Memory consumption.
- Operational complexity.

### Option B — Bun

Evaluate:

- npm compatibility.
- Native module support.
- Startup performance.
- HTTP and Web API support.
- Worker isolation.
- Embedding and integration options.
- Production stability.
- Cross-platform distribution.

### Option C — Embedded V8 using deno_core

Evaluate:

- Embedding JavaScript directly inside the Rust engine.
- Web API compatibility.
- TypeScript execution strategy.
- Node compatibility implementation.
- npm resolution.
- Native addons.
- Isolate lifecycle.
- Snapshotting.
- Memory isolation.
- Maintenance burden.

### Option D — Hybrid runtime

Investigate whether Ferro should support:

- A compatibility-first Node runtime initially.
- An optional embedded runtime for compatible workloads later.
- Runtime adapters behind a common internal interface.

Create a decision matrix containing:

| Evaluation criteria | Node + napi-rs | Bun | deno_core |
|---|---|---|---|
| npm compatibility | | | |
| Node API compatibility | | | |
| Native addon support | | | |
| Rust integration | | | |
| Startup time | | | |
| Memory usage | | | |
| Worker isolation | | | |
| Streaming support | | | |
| Cross-platform support | | | |
| Maintenance cost | | | |
| Long-term viability | | | |

Do not fill benchmark cells with invented values.

Select a runtime using compatibility first, reliability second, and measured performance third.

Clearly explain why the selected runtime wins.

---

# 4. Compiler and build architecture

Use modern compiler infrastructure rather than writing a JavaScript parser from scratch.

Investigate:

- Oxc for parsing, transformation, TypeScript processing and diagnostics.
- Rolldown for bundling and dependency graph management.
- Lightning CSS or an appropriate alternative for CSS processing.
- Source maps for debugging.
- Incremental compilation.
- Dependency graph caching.
- Tree shaking.
- Dead-code elimination.
- Code splitting.
- Dynamic imports.
- Server/client module separation.
- Content hashing.

## 4.1 Compilation pipeline

Design a pipeline similar to:

```text
Application source
        ↓
File discovery and route analysis
        ↓
JavaScript / TypeScript / TSX parsing
        ↓
Dependency graph construction
        ↓
Server and client boundary analysis
        ↓
Component and island analysis
        ↓
Code transformation
        ↓
Server bundle       Client bundle
        ↓                  ↓
Asset optimization and manifest generation
        ↓
Production application
```

Generate deterministic build manifests describing:

- Routes.
- Layout dependencies.
- Middleware.
- Server entry points.
- Client entry points.
- Hydration requirements.
- CSS dependencies.
- Static assets.
- Cache configuration.
- Rendering strategies.
- Metadata dependencies.
- Environment variable usage.

The production Rust server should consume these manifests instead of repeatedly scanning the application filesystem.

## 4.2 Build caching

Implement or plan for:

- File content hashing.
- Dependency-aware invalidation.
- Persistent compiler caches.
- Incremental route rebuilds.
- Parallel compilation where safe.
- Unchanged asset reuse.
- Deterministic output.
- Cache corruption detection.

---

# 5. Proposed project architecture

Create a clean monorepo using Rust workspaces and npm workspaces or an equivalent package management strategy.

```text
ferro/
├── Cargo.toml
├── Cargo.lock
├── package.json
├── pnpm-workspace.yaml
├── crates/
│   ├── ferro-core/
│   ├── ferro-server/
│   ├── ferro-router/
│   ├── ferro-runtime/
│   ├── ferro-cache/
│   ├── ferro-assets/
│   ├── ferro-images/
│   ├── ferro-ipc/
│   ├── ferro-config/
│   ├── ferro-compiler/
│   ├── ferro-observability/
│   └── ferro-cli/
├── packages/
│   ├── ferro/
│   ├── create-ferro/
│   ├── ferro-react/
│   ├── ferro-navigation/
│   ├── ferro-islands/
│   ├── ferro-eslint/
│   └── ferro-types/
├── examples/
│   ├── hello-world/
│   ├── blog/
│   ├── dashboard/
│   ├── ecommerce/
│   └── streaming-ssr/
├── benchmarks/
├── tests/
├── docs/
└── scripts/
```

### Rust crate responsibilities

- `ferro-core`: Shared types, application lifecycle and internal contracts.
- `ferro-server`: HTTP handling, connection management and production serving.
- `ferro-router`: Route matching and parameter extraction.
- `ferro-runtime`: JavaScript runtime integration.
- `ferro-cache`: Memory, filesystem and distributed cache abstractions.
- `ferro-assets`: Static assets, compression and immutable caching.
- `ferro-images`: Image transformation and optimization.
- `ferro-ipc`: Communication between Rust and JavaScript workers.
- `ferro-config`: Configuration parsing and validation.
- `ferro-compiler`: Compiler orchestration and build manifests.
- `ferro-observability`: Metrics, tracing and diagnostics.
- `ferro-cli`: Developer-facing command execution.

Avoid circular dependencies between crates.

Define clear public interfaces and ownership boundaries.

---

# 6. Developer application structure

Ferro applications should look familiar to existing Next.js developers.

```text
my-app/
├── app/
│   ├── layout.tsx
│   ├── page.tsx
│   ├── loading.tsx
│   ├── error.tsx
│   ├── not-found.tsx
│   ├── middleware.ts
│   ├── blog/
│   │   ├── page.tsx
│   │   └── [slug]/
│   │       └── page.tsx
│   ├── dashboard/
│   │   ├── layout.tsx
│   │   └── page.tsx
│   └── api/
│       └── users/
│           └── route.ts
├── components/
│   ├── Counter.tsx
│   └── Header.tsx
├── public/
│   ├── favicon.ico
│   └── images/
├── styles/
│   └── global.css
├── ferro.config.ts
├── package.json
├── tsconfig.json
└── .env.example
```

## 6.1 File-based routing conventions

Support:

| File convention | Purpose |
|---|---|
| `page.tsx` | Page component |
| `layout.tsx` | Shared nested layout |
| `loading.tsx` | Loading UI |
| `error.tsx` | Route error boundary |
| `not-found.tsx` | Not-found UI |
| `route.ts` | API endpoint |
| `middleware.ts` | Request middleware |
| `[id]` | Dynamic parameter |
| `[...slug]` | Catch-all parameter |
| `[[...slug]]` | Optional catch-all |
| `(group)` | Non-URL route grouping |
| `public/` | Static assets |

Explicitly define route precedence and reject conflicting routes during development and production builds.

For example:

```text
/products/new
/products/[id]
/products/[...slug]
```

Static routes should take precedence over dynamic routes.

---

# 7. Developer API

Keep the public API small, typed, predictable, and based on familiar conventions.

## 7.1 Basic page

```tsx
export const render = "static";

export default function HomePage() {
  return (
    <main>
      <h1>Welcome to Ferro</h1>
      <p>Ship less, feel instant.</p>
    </main>
  );
}
```

A fully static page must not receive a client JavaScript bundle unless it contains an explicitly interactive component or requires client-side navigation support.

## 7.2 Dynamic route and data loading

```tsx
import type {
  PageProps,
  Metadata,
} from "ferro";

export const render = "incremental";

export const cache = {
  maxAge: 60,
  staleWhileRevalidate: 300,
  tags: ["posts"],
};

export async function load({
  params,
  request,
}: PageProps<{ slug: string }>) {
  const response = await fetch(
    `https://api.example.com/posts/${params.slug}`
  );

  if (!response.ok) {
    throw new Response("Post not found", {
      status: 404,
    });
  }

  return {
    post: await response.json(),
  };
}

export function metadata({
  data,
}: {
  data: Awaited<ReturnType<typeof load>>;
}): Metadata {
  return {
    title: data.post.title,
    description: data.post.description,
  };
}

export default function BlogPost({
  data,
}: {
  data: Awaited<ReturnType<typeof load>>;
}) {
  return (
    <article>
      <h1>{data.post.title}</h1>
      <p>{data.post.content}</p>
    </article>
  );
}
```

Refine the typing so that route parameters and loader results are inferred automatically wherever practical.

## 7.3 API handlers

```ts
export async function GET(
  request: Request
): Promise<Response> {
  return Response.json({
    users: [],
  });
}
```

```ts
export async function POST(
  request: Request
): Promise<Response> {
  const body = await request.json();

  return Response.json(
    {
      message: "User created",
      data: body,
    },
    {
      status: 201,
    }
  );
}
```

Support:

- GET
- POST
- PUT
- PATCH
- DELETE
- HEAD
- OPTIONS
- Streaming request bodies.
- Streaming responses.
- Route parameters.
- Query parameters.
- Multipart forms.
- Cookies.
- Headers.
- Request cancellation.
- Request-scoped context.

## 7.4 Configuration

```ts
import { defineConfig } from "ferro";

export default defineConfig({
  server: {
    port: 3000,
    host: "0.0.0.0",
    shutdownTimeout: 10_000,
  },

  runtime: {
    workers: "auto",
    requestTimeout: 30_000,
    maxPendingRequests: 1000,
    maxMemoryPerWorker: "256MB",
  },

  compression: {
    enabled: true,
    algorithms: ["br", "gzip"],
  },

  cache: {
    provider: "memory",
    maxSize: "512MB",
  },

  images: {
    allowedDomains: [
      "images.example.com",
    ],
    formats: ["avif", "webp"],
  },

  performance: {
    maxClientJS: "50KB",
    maxRouteJS: "25KB",
    maxLCP: 2500,
    maxINP: 200,
    maxCLS: 0.1,
  },

  security: {
    csrf: true,
    secureHeaders: true,
  },
});
```

Validate configuration at startup and build time.

Display actionable errors rather than generic Rust panic messages.

---

# 8. JavaScript worker architecture

Design a reliable boundary between the Rust server and JavaScript execution.

The Rust server must remain responsible for accepting HTTP connections even when JavaScript workers are overloaded.

```text
Incoming HTTP request
        ↓
Rust HTTP server
        ↓
Route matching
        ↓
Middleware and cache lookup
        ↓
JavaScript execution required?
      ↙       ↘
    No         Yes
    ↓           ↓
Cached or    Worker scheduler
static       ↓
response     Available worker
    ↓           ↓
    └──── Response streaming
                ↓
              Client
```

## 8.1 Worker requirements

Implement or design:

- Configurable worker pool size.
- CPU-aware worker scheduling.
- Bounded request queues.
- Request timeouts.
- Cancellation propagation.
- Backpressure.
- Worker health checks.
- Worker recycling.
- Automatic restart after crashes.
- Graceful shutdown.
- Memory monitoring.
- Request tracing.
- Error serialization.
- Streaming across the Rust/JS boundary.

Investigate the appropriate isolation model for the selected runtime.

Do not assume that ordinary JavaScript worker threads provide hard memory limits or complete crash isolation.

If strict memory limits require process isolation or operating-system controls, state this explicitly.

## 8.2 Communication protocol

Define typed messages for:

```ts
interface WorkerRequest {
  id: string;
  method: string;
  url: string;
  headers: [string, string][];
  routeId: string;
  params: Record<string, string>;
}
```

```ts
interface WorkerResponse {
  id: string;
  status: number;
  headers: [string, string][];
}
```

Design the protocol to support:

- Response body chunks.
- Request body chunks.
- Completion messages.
- Cancellation.
- Worker errors.
- Health checks.
- Trace identifiers.

Compare:

- napi-rs function calls.
- Unix domain sockets.
- Named pipes on Windows.
- Local TCP sockets.
- Standard input/output.
- Binary versus JSON serialization.

Benchmark serialization and streaming overhead before finalizing the IPC protocol.

---

# 9. Rendering engine

Support four rendering strategies.

## 9.1 Static rendering

Generate HTML at build time.

Best for:

- Landing pages.
- Documentation.
- Marketing websites.
- Blogs.
- Product information pages.

The Rust server should serve generated HTML directly without invoking JavaScript.

## 9.2 Dynamic server rendering

Render on every request.

Best for:

- Personalized dashboards.
- Authenticated pages.
- Frequently changing data.
- Request-specific content.

## 9.3 Streaming SSR

Allow HTML to reach the browser before all data dependencies have completed.

Support:

- React Suspense where compatible.
- Nested loading boundaries.
- Streaming metadata where appropriate.
- Early HTML delivery.
- Progressive rendering.
- Client disconnection handling.

Ensure errors occurring after headers have been sent are handled safely.

## 9.4 Incremental rendering

Allow pages to be generated initially and reused until their cache policy expires or they are invalidated.

Support:

- Time-based revalidation.
- Stale-while-revalidate.
- On-demand revalidation.
- Cache tags.
- Background regeneration.
- Concurrent regeneration protection.

## 9.5 React versus Preact

Compare both libraries for:

- Server rendering compatibility.
- Streaming support.
- npm ecosystem compatibility.
- React hooks.
- Third-party UI libraries.
- Suspense support.
- Bundle size.
- Hydration behavior.
- Developer migration effort.

Do not claim full React compatibility if only a subset is supported.

A compatibility-first implementation may use React initially and investigate Preact as an optional optimization after validating the ecosystem impact.

---

# 10. Islands and client-side interactivity

Interactive components should be explicitly marked.

```tsx
"use client";

import { useState } from "react";

export default function Counter() {
  const [count, setCount] = useState(0);

  return (
    <button onClick={() => setCount(count + 1)}>
      Count: {count}
    </button>
  );
}
```

Investigate whether Ferro should support directives such as:

```tsx
<Counter client:load />

<Counter client:idle />

<Counter client:visible />

<Counter client:media="(max-width: 768px)" />
```

Define the exact syntax after evaluating compatibility with the chosen JSX compiler.

## Hydration strategies

- Immediate hydration.
- Hydration during browser idle time.
- Hydration when visible.
- Hydration on media query match.
- Explicitly deferred hydration.
- No hydration.

Ensure each interactive island receives only its necessary dependencies.

Avoid shipping the entire application bundle for a single interactive button.

---

# 11. Navigation and progressive enhancement

Build a lightweight navigation package.

```tsx
import { Link } from "ferro/navigation";

export default function Header() {
  return (
    <nav>
      <Link href="/">Home</Link>
      <Link href="/blog">Blog</Link>
    </nav>
  );
}
```

Navigation must preserve standard browser behavior:

- Normal anchor URLs.
- Open in new tab.
- Modified clicks.
- Back and forward buttons.
- Scroll restoration.
- Focus management.
- Hash navigation.
- Screen-reader announcements.
- Keyboard accessibility.
- Navigation cancellation.
- Loading indicators.
- Error recovery.

Without JavaScript, links must still perform normal document navigation.

Do not intercept external links, downloads, unsupported protocols, or links with special targets unnecessarily.

---

# 12. Data fetching and mutation

Design server-side data loading around standard `fetch`.

Support:

- Request deduplication.
- Connection reuse.
- Request timeouts.
- Abort signals.
- Retries only where safe.
- Cache policies.
- Request-scoped authentication.
- Parallel data loading.
- Error propagation.

For mutations, investigate typed server actions or a standard form-based alternative.

```tsx
<form method="POST" action="/api/contact">
  <input name="email" type="email" required />
  <button type="submit">Send</button>
</form>
```

Forms must work without JavaScript.

Never automatically retry non-idempotent operations unless the application explicitly supplies an idempotency strategy.

---

# 13. Smart Cache

Caching should be a first-class Rust subsystem.

Support multiple cache levels:

1. Browser cache.
2. CDN cache.
3. Rust in-memory cache.
4. Persistent local cache.
5. Distributed cache.
6. Rendered HTML cache.
7. Data fetch cache.
8. Optimized asset cache.

## Cache configuration

```ts
export const cache = {
  maxAge: 300,
  staleWhileRevalidate: 600,
  tags: ["products"],
};
```

## Tag invalidation

```ts
import { revalidateTag } from "ferro/cache";

await revalidateTag("products");
```

Updating a tag should invalidate only affected resources.

## Cache safety requirements

- Never publicly cache authenticated responses by default.
- Respect `Cache-Control`.
- Respect `Vary`.
- Handle cookies safely.
- Prevent cache poisoning.
- Avoid caching `Set-Cookie` responses publicly.
- Deduplicate concurrent cache misses.
- Protect against cache stampedes.
- Support cache size limits.
- Support eviction.
- Expose cache hit and miss metrics.
- Support multi-instance invalidation.

Document which cache guarantees work on a single server and which require shared infrastructure.

---

# 14. Image and asset optimization

Provide a framework-level image component.

```tsx
import { Image } from "ferro/image";

export default function Hero() {
  return (
    <Image
      src="/images/hero.jpg"
      alt="A modern workspace"
      width={1600}
      height={900}
      priority
    />
  );
}
```

Support:

- AVIF and WebP where supported.
- Responsive `srcset`.
- Automatic dimensions.
- Lazy loading.
- Priority images.
- Quality configuration.
- Aspect-ratio preservation.
- Immutable asset URLs.
- Optimized image caching.
- Remote source allowlists.

Protect the image optimizer against:

- SSRF.
- Internal network access.
- Oversized source files.
- Decompression bombs.
- Excessive transformations.
- Unbounded memory consumption.

Benchmark candidate image-processing libraries before choosing one.

---

# 15. API layer and middleware

Provide typed middleware composition.

```ts
import { defineMiddleware } from "ferro";

export default defineMiddleware(
  async (request, next) => {
    const response = await next(request);

    response.headers.set(
      "X-Powered-By",
      "Ferro"
    );

    return response;
  }
);
```

Investigate response mutability and cloning requirements for the selected implementation.

Support:

- Global middleware.
- Route-specific middleware.
- Authentication.
- Authorization.
- Request logging.
- Rate limiting.
- CORS.
- CSRF protection.
- Request IDs.
- Body size limits.
- Input validation.
- Response transformation.
- Error handling.

Integrate standard validation libraries such as Zod or Valibot through adapters rather than forcing a proprietary schema format.

---

# 16. SEO and metadata

Provide a typed metadata API.

```ts
export function metadata() {
  return {
    title: "Ferro",
    description:
      "A performance-first web framework.",
    canonical: "https://example.com",
    openGraph: {
      title: "Ferro",
      description:
        "Ship less, feel instant.",
      images: ["/og-image.jpg"],
    },
  };
}
```

Support:

- Page titles.
- Title templates.
- Meta descriptions.
- Canonical URLs.
- Open Graph.
- Twitter cards.
- JSON-LD.
- Robots directives.
- Sitemap generation.
- `robots.txt`.
- Redirects.
- Permanent redirects.
- Correct HTTP status codes.
- Nested metadata merging.
- Alternate languages.
- Social preview images.

Ensure metadata is present in server-generated HTML whenever required for reliable indexing.

---

# 17. Security architecture

Security must be included from the beginning rather than added after implementation.

## Required protections

- HTML escaping by default.
- XSS prevention.
- CSRF protection for cookie-authenticated mutations.
- Secure cookie defaults.
- Security headers.
- Content Security Policy support.
- Environment variable separation.
- Server/client bundle isolation.
- Request body limits.
- Upload limits.
- Path traversal prevention.
- Host header validation.
- Rate limiting.
- Safe redirects.
- Image source restrictions.
- Dependency vulnerability auditing.
- Cache isolation.
- Error redaction.
- Production source-map controls.

## Environment variables

```env
DATABASE_URL=postgresql://...
FERRO_PUBLIC_API_URL=https://api.example.com
```

Only explicitly public variables should be embedded into client bundles.

Fail builds when known server-only secrets are imported into client modules where detectable.

Document that JavaScript execution is not automatically a secure sandbox merely because it runs inside a worker or V8 isolate.

---

# 18. Signature features

These features should distinguish Ferro from existing frameworks.

## 18.1 Instant Hop

A navigation optimization engine.

Use:

- Speculation Rules where supported.
- Conservative prefetching fallback.
- View Transitions API.
- Network-aware behavior.
- Idle-time scheduling.
- Hover and viewport intent detection.

Never prefetch:

- POST requests.
- DELETE requests.
- Mutations.
- Auth-sensitive pages without appropriate safeguards.
- Expensive routes indiscriminately.

Respect reduced-motion preferences.

## 18.2 X-Ray Mode

Create a development-only diagnostics overlay.

Display:

- Server render duration.
- Time to first byte.
- Component render timing where measurable.
- Client JavaScript size.
- Hydration cost.
- Data fetching duration.
- Cache status.
- Image optimization duration.
- Route execution duration.
- Worker queue time.
- Warnings about unnecessary client components.

Ensure X-Ray Mode is excluded from production bundles.

Do not report estimated measurements as exact measurements.

## 18.3 Speed Budget

Allow route-specific budgets.

```ts
export const performance = {
  maxClientJS: "30KB",
  maxServerTime: 150,
  maxLCP: 2500,
};
```

The build should fail when deterministic bundle budgets are exceeded.

CI performance tests should fail when measured latency or browser metrics exceed configured thresholds under controlled conditions.

Report:

- The failing route.
- The configured limit.
- The measured value.
- The largest contributing modules.
- The likely cause.
- Suggested improvements.

## 18.4 Smart Cache

Provide visual cache diagnostics and dependency-aware tag invalidation.

Explain which resources are cached, why they are cached, and what triggered regeneration.

## 18.5 SEO Doctor

Create a command:

```bash
ferro seo
```

Detect:

- Missing titles.
- Missing descriptions.
- Duplicate metadata.
- Broken internal links.
- Missing image alt attributes.
- Invalid canonical URLs.
- Redirect chains.
- Incorrect status codes.
- Missing sitemap entries.

## 18.6 Time Travel

Create an opt-in request replay system.

Capture:

- HTTP method.
- Route.
- Sanitized headers.
- Sanitized input.
- Runtime version.
- Application build identifier.
- Error information.

Remove:

- Passwords.
- Authorization headers.
- Cookies.
- Access tokens.
- Payment information.
- Configured personal data.

Block external writes during replay by default.

Clearly state that replay may not reproduce nondeterministic failures, external service responses, or database state exactly.

## 18.7 Next Door

Create a migration command:

```bash
ferro migrate next
```

Analyze a Next.js application and identify:

- Compatible routes.
- Unsupported APIs.
- Client components.
- Middleware differences.
- Image component differences.
- Environment variables.
- Rendering configuration.
- Server actions.
- Third-party dependencies.
- Required manual changes.

Generate a migration report.

Never silently convert unsupported behavior into incorrect code.

---

# 19. CLI and developer experience

Provide a polished CLI.

```bash
npm create ferro@latest
```

```bash
npx ferro dev
npx ferro build
npx ferro start
npx ferro check
npx ferro inspect
npx ferro benchmark
npx ferro seo
```

Development mode should include:

- Fast startup.
- File watching.
- Hot module replacement.
- Fast refresh.
- Error overlays.
- Source maps.
- Route inspection.
- Type checking.
- Helpful compiler diagnostics.
- Port conflict handling.
- Automatic cleanup.

Production mode should include:

- Graceful shutdown.
- Structured logging.
- Health endpoints.
- Readiness checks.
- Worker monitoring.
- Request metrics.
- Configurable resource limits.

## Binary distribution

Publish official binaries for supported platforms, including:

- Windows x64 and ARM64.
- macOS x64 and ARM64.
- Linux x64 and ARM64.
- Appropriate Linux libc variants.

Provide clear fallback behavior for unsupported architectures.

End users should not need to install Rust for normal application development.

---

# 20. Deployment architecture

Support:

- Local development.
- Standalone Linux servers.
- Docker.
- Virtual machines.
- Container orchestration.
- Reverse proxies.
- CDN integration.
- Horizontal scaling.

Provide a production Dockerfile and a standalone deployment example.

Document:

- Which state is stored in memory.
- Which features require persistent storage.
- Which features require Redis or equivalent infrastructure.
- How cache invalidation works across replicas.
- How graceful deployments avoid dropping active requests.
- How health and readiness probes should work.

Do not advertise edge compatibility until the runtime and APIs have actually been validated for edge environments.

---

# 21. Performance targets and benchmarking

Use the following as targets, not guaranteed outcomes:

| Metric | Target |
|---|---|
| LCP | Under 2.5 seconds |
| INP | Under 200 ms |
| CLS | Under 0.1 |
| Client JS | Route-specific minimum |
| Memory | Measured against equivalent workloads |
| Cold start | Measured |
| p50 latency | Measured |
| p99 latency | Measured |

Create identical benchmark applications in Ferro and Next.js.

Benchmark:

- Static pages.
- Cached pages.
- Dynamic SSR.
- Streaming SSR.
- API endpoints.
- Database-backed pages.
- Concurrent cache misses.
- Image optimization.
- Large responses.
- Worker saturation.
- Cold startup.

Record:

- Requests per second.
- Throughput.
- p50, p95 and p99 latency.
- CPU usage.
- Memory usage.
- Build time.
- Cold start.
- Bundle size.
- Error rate.

Separate framework overhead from database, network, and application overhead.

Publish all scripts and raw results.

---

# 22. Testing strategy

Every phase must include passing tests.

## Rust tests

- Unit tests.
- Integration tests.
- Route matching tests.
- Cache tests.
- Concurrency tests.
- Timeout tests.
- Worker crash recovery tests.
- Security tests.

## JavaScript tests

- Runtime compatibility tests.
- TypeScript tests.
- Component rendering tests.
- npm package compatibility tests.
- Streaming tests.
- Error boundary tests.

## Browser tests

Use an appropriate browser automation framework to verify:

- Navigation.
- Hydration.
- Progressive enhancement.
- Accessibility.
- Back and forward navigation.
- Scroll restoration.
- Keyboard interactions.
- Forms without JavaScript.
- Streaming behavior.
- View transitions.
- Core Web Vitals.

Test Windows, macOS and Linux where applicable.

---

# 23. Development roadmap

Each phase must end with working examples, documentation, and passing tests.

## Phase 0 — Architecture and research

Deliver:

- Current technology comparison.
- Runtime decision.
- Architecture diagrams.
- Monorepo design.
- Public API proposal.
- Risk register.
- Compatibility matrix.
- Benchmark methodology.

Do not begin implementation until the architecture is reviewed and approved.

## Phase 1 — Server and routing

Build:

- Rust HTTP server.
- CLI initialization.
- File-based routing.
- Dynamic route parameters.
- API handlers.
- JavaScript runtime integration.
- Basic worker execution.
- Development server.

Example: a working application with static, dynamic and API routes.

## Phase 2 — Rendering

Build:

- TSX compilation.
- React-compatible SSR.
- Layouts.
- Data loading.
- Metadata.
- Static generation.
- Streaming SSR.
- Error and loading boundaries.

Example: a working blog.

## Phase 3 — Islands and navigation

Build:

- Client/server module boundaries.
- Selective hydration.
- Client-side navigation.
- Progressive enhancement.
- Scroll and focus restoration.

Example: an interactive dashboard.

## Phase 4 — Caching and API infrastructure

Build:

- HTML caching.
- Data caching.
- Tag invalidation.
- Middleware.
- Request limits.
- Rate limiting.
- Image optimization.

Example: a product catalog with on-demand updates.

## Phase 5 — Production tooling

Build:

- Production compiler.
- Asset hashing.
- Compression.
- Binary distribution.
- Docker support.
- Logging.
- Health checks.
- Benchmarks.
- Deployment documentation.

Example: a production-ready full-stack application.

## Phase 6 — Signature features

Implement one feature at a time:

1. X-Ray Mode.
2. Speed Budget.
3. SEO Doctor.
4. Instant Hop.
5. Smart Cache diagnostics.
6. Next Door migration.
7. Time Travel.

Each feature requires its own tests and documentation.

---

# 24. Engineering standards

Follow these rules throughout development:

- No fake implementations presented as complete.
- No invented library APIs.
- No unnecessary dependencies.
- No silent error handling.
- No unbounded queues.
- No blocking work on asynchronous server threads.
- No accidental secret exposure.
- No public caching of private data.
- No premature microservice architecture.
- No unsafe Rust without documented justification.
- No unsupported performance claims.
- No breaking public API changes without explanation.
- No skipped critical code when providing implementation files.

Prefer simple, maintainable architecture over clever abstractions.

Document unfinished features honestly.

---

# 25. Required response format

For each implementation phase, provide:

1. Phase objective.
2. Architecture decisions.
3. Dependencies and version considerations.
4. Complete folder structure.
5. Complete implementation files.
6. Installation commands.
7. Development commands.
8. Test commands.
9. Expected output.
10. Known limitations.
11. Security considerations.
12. Performance considerations.
13. Acceptance criteria.
14. Next phase.

When modifying an existing file, preserve working behavior unless the change is intentional and explained.

When current library documentation is required, consult it before using version-sensitive APIs.

---

# 26. Definition of success

Ferro is successful when a JavaScript or TypeScript developer can:

- Create a project in minutes.
- Install it without installing Rust.
- Use familiar npm packages.
- Build pages and APIs.
- Render static, dynamic and streaming content.
- Ship zero unnecessary client JavaScript.
- Deploy a standalone production server.
- Diagnose performance problems easily.
- Understand exactly which features are supported.
- Migrate simple existing applications with minimal friction.

## Your immediate assignment

Do not start coding the entire framework yet.

First, produce a comprehensive technical proposal covering:

1. Recommended JavaScript runtime and alternatives.
2. React versus Preact.
3. Rust server architecture.
4. Compiler and bundler architecture.
5. Worker isolation and IPC strategy.
6. Rendering architecture.
7. Caching architecture.
8. Monorepo structure.
9. Public developer API.
10. Security risks.
11. npm and Node compatibility limitations.
12. Benchmark methodology.
13. Phased implementation roadmap.
14. Major engineering risks and mitigations.
15. Decisions requiring approval.

Present the proposed architecture, explain the trade-offs, and wait for approval before beginning implementation.

Be ambitious about performance, but conservative about correctness, compatibility, and production-readiness claims.

**Build Ferro to become a serious framework, not a benchmark demo.**
