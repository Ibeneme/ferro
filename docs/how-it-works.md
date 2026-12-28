# How it works inside

You do not need this page to use FerroJS.

## Two programs

```mermaid
flowchart LR
  V[Visitor] --> R["ferro-server (Rust)"]
  R -->|finished pages, CSS, images| V
  R <-->|pages that need JavaScript| W1[Node.js worker 1]
  R <--> W2[Node.js worker 2]
```

**`ferro-server`** is written in Rust. It accepts connections, checks limits, finds the route, and sends files and kept pages from memory.

It also makes smaller copies of pictures, keeps cached pages and data (in memory, and in Redis if you use it), and holds WebSocket connections.

**Workers** are normal Node.js processes that run your React code. If one crashes, freezes or uses too much memory, the server replaces it. The requests on that worker fail; the rest of the site keeps running.

Rust does not make React itself faster. A `dynamic` page still runs React in Node.js, plus a small cost for passing it through the server. The gain is on `static` and `incremental` pages, where no JavaScript runs, and in keeping the site responsive when your code is not. See the [benchmarks](../benchmarks/README.md).

## What happens to a request

1. Built-in addresses under `/_ferro/` are answered.
2. The host name is checked.
3. Files from `public` and the build are sent.
4. The rate limit is applied.
5. Redirects are applied, and an extra `/` at the end is removed.
6. WebSockets are connected. Forms and server functions called from other websites are blocked.
7. The route is found. The most exact match wins: `about`, then `[slug]`, then `[...path]`.
8. A `static` page is sent from memory. An `incremental` page is sent from the cache or made once. Everything else goes to the least busy worker.

A request is never sent to a second worker after a failure, because the first may already have saved something.

## Between Rust and Node.js

They talk over a Unix socket, or a named pipe on Windows. Each message is a length, a type, a request number and data. Requests share one connection. Each side may send at most 256 KB of a body before the other confirms it, so a slow visitor cannot fill the memory. When a visitor leaves, the worker is told, and `request.signal` is aborted.

A page that waits for nothing is rendered in one go, which is about twice as fast as a stream. The first time a page has to wait, the worker remembers it and streams it from then on.

The format is in [ipc.rs](../crates/ferro-server/src/ipc.rs) and [worker.js](../packages/ferrojs/src/worker.js).

## What `build` does

1. Vite builds your server code and notes which files have `"use client"` and which CSS each page uses.
2. Vite builds one browser file for each interactive component, plus shared files.
3. Static pages are rendered to HTML and checked for SEO mistakes. The sitemap is written.
4. Text files are compressed with Brotli and gzip. Smaller pictures for static pages are made.
5. `.ferro/build/manifest.json` is written. It lists every route, file and setting. The Rust server reads only this.

## Interactive components

On the server, a `"use client"` component is wrapped in a `<ferro-island>` element with its props as JSON. In the browser a small script finds these elements, waits for the chosen moment, loads the component's file, and lets React take over the HTML that is already there.

## `npm run dev`

Development uses Vite and Node.js without Rust, so that there is one thing less to start and errors point to your files. The routing rules exist twice, in [routes.js](../packages/ferrojs/src/routes.js) and [router.rs](../crates/ferro-server/src/router.rs). One shared [test file](../tests/routing.json) checks that both agree.

## Work on FerroJS

You need Node.js 22.12+, and Rust 1.85+.

```bash
npm install
```

```bash
cargo build --release
```

```bash
npm test
```

Browser tests: run `npx playwright install chromium` once, then `npm run test:browser`.

| Folder | Contents |
|---|---|
| `crates/ferro-server` | The Rust server |
| `packages/ferrojs` | The npm package: rendering, build, dev server, commands |
| `packages/create-ferrojs` | The create command, starter app, and Firebase and Supabase files |
| `tests` | All tests and the app they use |
| `benchmarks` | Speed measurements |
