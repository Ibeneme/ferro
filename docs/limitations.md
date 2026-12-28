# What is missing

FerroJS 0.2 is young. It has many automatic tests but has not run real production sites yet. Options may change between 0.x versions.

## Not available

| Feature | What to do now |
|---|---|
| Client-side router | Each link loads a full page |
| API routes, Server Actions | Call your API, Firebase or Supabase [directly](data.md) |
| React Server Components | `load` |
| Image resizing and conversion | Compress files yourself, or use an image service |
| Cache for data (only pages are cached) | Cache inside your own code |
| Cache shared between servers | Short cache times |
| Cache that survives a restart | Pages are made again on the first visit |
| Its own WebSocket server | Live updates from Supabase or Firebase, or a separate server |
| HTTP/2 and HTTPS | Put a proxy in front |
| Edge and serverless platforms | A normal server or container |
| Nonces for a strict Content-Security-Policy | FerroJS uses small inline scripts, so a strict policy blocks them |
| Styles made while running (styled-components, Emotion) | Tailwind, CSS files or CSS Modules |

## Known limits

- React context does not cross from one interactive component to another.
- Middleware runs only for addresses that match a route, not for files in `public`.
- An error while a page is streaming cannot change the status code, because it was already sent. Visitors see your error page inside the page.
- `useId` values and state start again on each page.

## Differences from Next.js

| Next.js App Router | FerroJS |
|---|---|
| `async` page components that fetch | `load` function, result in `data` |
| `next/link` | `Link` from `ferrojs` |
| `next/image` | `Image` from `ferrojs`, without resizing |
| `export const revalidate = 60` | `render = "incremental"` and `cache = { maxAge: 60 }` |
| `generateStaticParams` | `paths` |
| `generateMetadata` | `metadata` as a function |
| `cookies()`, `headers()` | `getCookies(request)`, `request.headers` |
| Server Actions, `route.ts` | Your API, Firebase or Supabase, called directly |
| `sitemap.ts`, `robots.ts` | Made for you when `site` is set |
| One `middleware.ts` | One in any folder |
| `useRouter().push()` | `location.assign()` |
| `NEXT_PUBLIC_` | `FERRO_PUBLIC_`, read with `import.meta.env` |

`page.tsx`, `layout.tsx`, `loading.tsx`, `error.tsx`, `not-found.tsx`, `[slug]`, `(group)` and `"use client"` work much the same. Unlike in Next.js, `"use client"` components are separate React roots.
