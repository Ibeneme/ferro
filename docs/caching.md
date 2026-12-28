# Speed and caching

The fastest page is one that is already finished. Choose one of three modes with one line at the top of `page.tsx`:

| Mode | When the page is made | Good for |
|---|---|---|
| `static` | Once, during `npm run build` | About pages, docs, blogs |
| `incremental` | On the first visit, then kept for a while | Shops, news, public profiles |
| `dynamic` | For every visitor | Dashboards, carts, search |

You do not have to choose. A page without `load` and without a changing address is `static`. Everything else is `dynamic`, which is always correct but slower. `npm run build` prints the mode of every page.

Rust sends `static` pages and kept `incremental` pages by itself. Your JavaScript does not run for them.

## Static

```tsx
// app/hours/page.tsx
export const render = "static";

export async function load() {
  return { hours: "9 to 5" };
}

export default function HoursPage({ data }: { data: { hours: string } }) {
  return <p>Open {data.hours}</p>;
}
```

To change it, build again. With a changing address, list all pages with `paths`. See `app/blog/[slug]/page.tsx` in the starter app.

## Incremental

```tsx
// app/shop/[id]/page.tsx
import type { LoadArgs, PageProps } from "ferrojs";

export const render = "incremental";
export const cache = {
  maxAge: 60,
  staleWhileRevalidate: 300,
  tags: ["product:[id]"],
  query: ["color"],
};

export async function load({ params, request }: LoadArgs<"/shop/[id]">) {
  const color = new URL(request.url).searchParams.get("color") ?? "any";
  return { id: params.id, color };
}

export default function ShopPage({ data }: PageProps<typeof load>) {
  return (
    <p>
      Product {data.id}, colour {data.color}
    </p>
  );
}
```

- `maxAge`: for 60 seconds everyone gets the kept page.
- `staleWhileRevalidate`: for 300 more seconds visitors still get the old page at once, while a new one is made in the background.
- `tags`: labels for clearing pages. `[id]` is filled in.
- `query`: the parts after `?` that change the page. Others are ignored and `load` does not see them.

When 500 people ask for the same missing page at once, it is made once.

### Clear a page when data changes

The simplest way is a short `maxAge`. To clear a page at once, let your database or admin tool call an address of your site, protected by a secret:

```ts
// app/refresh/middleware.ts
import { timingSafeEqual } from "node:crypto";
import { defineMiddleware, revalidateTag } from "ferrojs";

export default defineMiddleware(async (request) => {
  const secret = Buffer.from(process.env.REFRESH_SECRET ?? "");
  const given = Buffer.from(request.headers.get("x-refresh-secret") ?? "");
  if (!secret.length || secret.length !== given.length || !timingSafeEqual(secret, given)) {
    return new Response("Not allowed", { status: 403 });
  }
  const { id } = await request.json();
  await revalidateTag(`product:${id}`);
  return new Response("Cleared");
});
```

```tsx
// app/refresh/page.tsx
export const render = "dynamic";
export default () => null;
```

Supabase [Database Webhooks](https://supabase.com/docs/guides/database/webhooks) can call it whenever a row changes. `revalidatePath("/shop/1")` clears by address instead.

From a [server function](data.md#on-the-server-after-a-click-server-functions), call `revalidateTag` or `revalidatePath` right after you save.

### Private data is safe

Kept pages are shared by everyone, so they must not contain one person's data. If an `incremental` or `static` page tries to read cookies or headers, it fails with a message that explains the fix.

### Check that it works

The `x-ferro-cache` response header says `HIT`, `STALE` or `MISS`:

```bash
curl -I http://localhost:3000/shop/1
```

`npm run dev` never keeps pages, so test with `npm run build` and `npm start`.

## Keep data, not the whole page

A page for one visitor cannot be kept, but the data in it often can. `cacheData` remembers what a function returns, for all visitors:

```ts
// lib/rates.ts
import { cacheData } from "ferrojs";

interface Rates {
  rates: Record<string, number>;
}

export const getRates = cacheData(
  "rates",
  async (currency: string) => {
    const response = await fetch(`https://api.frankfurter.dev/v1/latest?base=${encodeURIComponent(currency)}`);
    if (!response.ok) throw new Error(`Status ${response.status}`);
    return (await response.json()) as Rates;
  },
  { maxAge: 3600, tags: (currency) => ["rates", `rates:${currency}`] },
);
```

Use it like a normal function: `await getRates("EUR")`.

- The first text is a name. It must be used only once in your app.
- `maxAge`, `staleWhileRevalidate` and `tags` mean the same as for pages, and `revalidateTag` clears both.
- Each different set of arguments is kept separately.
- Errors are not kept.
- Results are kept as JSON, so a `Date` comes back as text.
- **Everyone gets the same result.** Never read cookies inside. If the result belongs to one person, their ID must be an argument.
- An `incremental` page that uses kept data can be as old as both together.

## More than one server

Without further settings, each server keeps its own pages and data. To share them, start a [Redis](https://redis.io) database and set this variable on every server:

```text
FERRO_CACHE_URL=redis://localhost:6379
```

Use `rediss://` for an encrypted connection.

- A page or result made by one server is used by all others that run the same build.
- `revalidateTag` clears all servers. The others notice within about one second.
- Kept pages survive a restart.
- [WebSocket messages](live-updates.md) reach visitors on all servers.
- If Redis stops, every server goes on alone. Clears made in the meantime reach the others when Redis is back.

Only your servers should be able to reach Redis, because it holds your pages and data.

## Keep pages light

`npm run build` shows how much JavaScript each page sends. Set a limit, and the build fails when a page grows past it. In `ferrojs.config.ts` for all pages:

```ts
performance: { maxClientJS: "120KB" }
```

Or in one page: `export const performance = { maxClientJS: "0KB" };`

React itself is about 60 KB of that, sent only to pages with an interactive component.

### Make it about 8 times smaller

[Preact](https://preactjs.com) does the same job as React in the browser with much less code. In our test, a page with one button went from 67 KB to 8 KB. Turn it on in `ferrojs.config.ts`:

```ts
browser: "preact"
```

You write the same React code. Most libraries work, but not all, so try your interactive components with `npm run build` and `npm start`. `npm run dev` always uses React. These do not work in `"use client"` components with Preact: `useActionState`, `useOptimistic` and `<form action={serverFunction}>`. Use `onSubmit` and call the function there. Forms in other components are not affected.
