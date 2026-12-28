# What is missing

FerroJS 0.4 is young. It has many automatic tests but has not run real production sites yet. Options may change between 0.x versions.

## Not available

| Feature | What to do now |
|---|---|
| API routes | [Server functions](data.md#on-the-server-after-a-click-server-functions), or your API, Firebase or Supabase directly |
| React Server Components | `load` |
| Cache that survives a restart without Redis | Pages are made again on the first visit |
| Certificates made for you, HTTP/3 | [Bring your own certificate](deploying.md#https), or put a proxy such as Caddy in front |
| Edge and serverless platforms | A normal server or container |
| Styles made while running (styled-components, Emotion) | Tailwind, CSS files or CSS Modules |

## Known limits

- React context does not cross from one interactive component to another.
- Middleware runs only for pages, not for files in `public`, server functions or WebSockets.
- A server function called from a script does not refresh the page by itself. Return the new value, or call `location.reload()`.
- An error while a page is streaming cannot change the status code, because it was already sent. Visitors see your error page inside the page.
- Without [`navigation.client`](pages-and-links.md#keep-things-running-between-pages), all state starts again on each page.
- Slow data does not stream when a `"use client"` component wraps the page. The visitor gets the whole page once the data is there.

- [`security.csp`](settings.md#a-strict-security-policy) allows inline styles, because every `style={{ }}` in React is one. It is not active in `npm run dev`.

## Differences from Next.js

| Next.js App Router | FerroJS |
|---|---|
| `async` page components that fetch | `load` function, result in `data` |
| `next/link` | `Link` from `ferrojs` |
| `next/image` | `Image` from `ferrojs` |
| `unstable_cache`, `"use cache"` | `cacheData` |
| `export const revalidate = 60` | `render = "incremental"` and `cache = { maxAge: 60 }` |
| `generateStaticParams` | `paths` |
| `generateMetadata` | `metadata` as a function |
| `cookies()`, `headers()` | `getCookies(request)`, `request.headers` |
| Server Actions | `"use server"` files. Not inside a function. |
| `route.ts` | Server functions, or your API called directly |
| `sitemap.ts`, `robots.ts` | Made for you when `site` is set |
| One `middleware.ts` | One in any folder |
| `useRouter().push()` | `location.assign()`, a full load |
| `NEXT_PUBLIC_` | `FERRO_PUBLIC_`, read with `import.meta.env` |

`page.tsx`, `layout.tsx`, `loading.tsx`, `error.tsx`, `not-found.tsx`, `[slug]`, `(group)` and `"use client"` work much the same. Unlike in Next.js, `"use client"` components are separate React roots.
