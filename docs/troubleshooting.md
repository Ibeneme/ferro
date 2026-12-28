# Fixing problems

**Set `FERRO_DEBUG=1`** before a command to see full error details.

### My button does nothing

The component needs `"use client"` as its first line. The terminal prints a hint with the file name.

### `The prop "x" is a function`

Pages cannot send functions to interactive components. Move the function into the component. See [what you can pass](components.md#what-you-can-pass-to-an-interactive-component).

### `window is not defined`

The code ran on the server. Use `window` inside `useEffect` or an event handler, or add `client:only` where you use the component.

### React says the server and the browser do not match

The first render gave different results, often because of `Date.now()`, `Math.random()` or the visitor's time zone. Set such values inside `useEffect`.

### `...reads request.headers, but it uses render = "incremental"`

The page is shared by all visitors, so it cannot depend on one person's cookies. Use `export const render = "dynamic"`.

### `...is a static page with a [parameter]`

Add `paths()` to list the pages, or use `render = "dynamic"`.

### `FerroJS has no API routes since version 0.2`

Remove the `route.ts` file, and call your API, Firebase or Supabase directly. See [Data](data.md).

### The browser blocks my API call (CORS)

Allow your website's address in the settings of the API, or call the API in `load`.

### My change does not show after `npm start`

`npm start` runs the last build. Run `npm run build` again.

### Tailwind classes do nothing

- Is `@import "tailwindcss";` in `app/global.css`?
- Does `app/layout.tsx` import `./global.css`?
- Is `tailwindcss()` in the config, inside `vite.plugins`?
- Do you build class names from pieces? [Write them in full](styling.md#tailwind-css).

### `port 3000 is already in use`

Another program uses it. Run `npm start -- --port 3001`.

### 403 `Cross-site request blocked`

A form or `fetch` came from another site. If that site is yours, add it to `security.allowedOrigins`. If you use a proxy, make sure it passes on the original `Host` header.

### 502, 503 and 504

| Code | Meaning |
|---|---|
| 502 | The worker stopped during the request. Look for an error or `process.exit` in the output. |
| 503 | Too many requests are waiting, or workers are still starting |
| 504 | The page took longer than `runtime.requestTimeout` |

### `There is no ready-made Rust server for...`

Ready-made servers exist for Linux, macOS and Windows on x64 and arm64. For others, install [Rust](https://rustup.rs), download [the source](https://github.com/Ibeneme/ferro), run `cargo build --release`, and set `FERRO_SERVER` to the path of `target/release/ferro-server`.

### Still stuck?

[Open an issue](https://github.com/Ibeneme/ferro/issues). Include the command, the full message, and the output of `node --version`.
