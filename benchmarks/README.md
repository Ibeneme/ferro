# Benchmarks

**In this test, FerroJS 0.3 answered more than 50 times as many requests for finished pages as Next.js, and about 7 times as many for pages made for each visitor.** This says how much one server can handle. It does not mean that a page opens 50 times faster for one visitor.

Measured on 28 December 2026 with Next.js 16.5.3, React 19.3.1 and Node.js 24.24.0, on a GitHub Actions machine with 4 CPUs (Intel Xeon Platinum 8573C). One Node.js process each:

| | FerroJS | Next.js |
|---|---:|---:|
| Static page, requests per second | 131,154 | 2,220 |
| Kept (cached) page, requests per second | 121,076 | 2,151 |
| Page made for each visitor, requests per second | 1,956 | 277 |
| Page made for each visitor, median time under full load | 31 ms | 213 ms |
| Start until the first answer | 268 ms | 418 ms |
| Memory at rest | 46 MB | 75 MB |
| Memory after load | 120 MB | 493 MB |
| JavaScript for a page with one button (gzip) | 67 KB | 134 KB |

[All numbers](frameworks/results/v0.3.0.md), including two processes, gzip and the slowest 1%, and the [raw data](frameworks/results/v0.3.0.json).

[Version 0.2](frameworks/results/v0.2.0.md) was measured on an AMD machine, where the last kind of page was about 9 times ahead. GitHub picks the machine, so do not compare the two versions with each other. A few changes were made to 0.3 after this measurement, none of them to speed.

Version 0.4 makes pages for each visitor in one go when they wait for nothing. On a Mac with 8 CPUs, one worker went from about 3,900 to about 5,800 requests per second with the same page. It has not been compared with Next.js yet.

## Why there is a difference

- **Static and kept pages:** Rust sends them from memory. No JavaScript runs. Next.js runs Node.js code for each request.
- **Pages made for each visitor:** both run React in Node.js. The Next.js App Router also runs React Server Components and adds their data to the page, so that its links can change pages without a full load. Its answer was about 4 times as large. FerroJS does not do that work, and does not have that feature.

## What this does not show

- **How fast a page opens for one visitor.** Distance, pictures and scripts usually matter more than these milliseconds.
- **Slow databases.** If your data takes 200 ms, both wait 200 ms.
- **Next.js behind a CDN**, which is how it often runs. A CDN sends finished pages without asking the server, so the first two rows matter much less there.
- **Real apps.** The pages are a table with 100 rows, and a page with one button.
- **Other machines.** Everything ran on one shared cloud machine, and only on Linux. The load came from the same machine, on two CPUs of its own.
- **Tuned setups.** Both use their normal production settings. Next.js uses its `standalone` output. If you know a fairer setup, please [open an issue](https://github.com/Ibeneme/ferro/issues).

## Where FerroJS does not win

- A second FerroJS worker added almost nothing here. The two CPUs were already busy with one worker and the Rust server. With more CPUs it helps: on a Mac with 8, a second worker added about half.
- Next.js has many more features and has been proven on large sites. See [what is missing](../docs/limitations.md).

## Run it yourself

On Linux with 4 or more CPUs, [wrk](https://github.com/wg/wrk) and Rust:

```bash
npm ci && cargo build --release
```

```bash
node benchmarks/frameworks/run.mjs
```

The [script](frameworks/run.mjs) builds both apps, checks that every page has the right content, warms up, and then measures each page 3 times for 6 seconds with 64 connections. The order changes each round. The servers get two CPUs and the load generator the other two. The numbers above are medians.
