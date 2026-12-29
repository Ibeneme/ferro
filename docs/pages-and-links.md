# Pages and links

## Make a page

A page is a React component exported as `default` from a file called `page.tsx`:

```tsx
// app/team/page.tsx
export default function TeamPage() {
  return <h1>Our team</h1>;
}
```

This is `/team`.

## Go from page to page

Use `Link`:

```tsx
// components/Menu.tsx
import { Link } from "ferrojs";

export function Menu() {
  return (
    <nav>
      <Link href="/">Home</Link>
      <Link href="/about">About</Link>
      <Link href="/blog">Blog</Link>
    </nav>
  );
}
```

`Link` makes an ordinary link and adds two things:

- **It loads early.** In browsers that support it, such as Chrome and Edge, the next page starts loading when the pointer rests on the link. Turn this off for one link with `prefetch={false}`. Do that for links that change something, such as "Log out".
- **It knows the current page.** The link to the page you are on gets `aria-current="page"`. Style it in Tailwind with `aria-[current=page]:font-bold`.

Each click opens a complete new page. State inside components, such as a counter, starts again. Keep things that must survive in the address, a cookie or `localStorage`.

To fade between pages, set `navigation: { viewTransitions: true }` in `ferrojs.config.ts`. The starter app already does. Browsers without support change pages normally, and people who ask for less motion see no fade.

### Go to a page from code

In an interactive component, use the browser's own command:

```tsx
// components/GoHome.tsx
"use client";

export function GoHome() {
  return <button onClick={() => location.assign("/")}>Go home</button>;
}
```

On the server, in `load` or middleware, use `redirect("/login")` from `ferrojs`.

## Pages with changing addresses

You do not make 100 files for 100 products. Put the changing part in square brackets:

```tsx
// app/products/[id]/page.tsx
import type { LoadArgs, PageProps } from "ferrojs";

export function load({ params }: LoadArgs<"/products/[id]">) {
  return { name: `Product ${params.id}` };
}

export default function ProductPage({ data }: PageProps<typeof load>) {
  return <h1>{data.name}</h1>;
}
```

`/products/7` shows "Product 7". `LoadArgs<"/products/[id]">` tells TypeScript which names exist, so `params.idd` is a visible mistake.

## Share a layout

`app/layout.tsx` wraps everything. It must contain `<html>` and `<body>`. A layout in a deeper folder wraps only the pages in that folder, inside the outer one:

```tsx
// app/account/layout.tsx
import type { LayoutProps } from "ferrojs";

export default function AccountLayout({ children }: LayoutProps) {
  return (
    <div className="grid grid-cols-[200px_1fr]">
      <aside>Account menu</aside>
      <section>{children}</section>
    </div>
  );
}
```

```tsx
// app/account/page.tsx
export default function AccountPage() {
  return <h1>Your account</h1>;
}
```

## Titles and search engines

Export `metadata`:

```tsx
// app/pricing/page.tsx
import type { Metadata } from "ferrojs";

export const metadata: Metadata = {
  title: "Pricing",
  description: "What it costs",
  openGraph: { images: ["/pricing.png"] },
};

export default function PricingPage() {
  return <h1>Pricing</h1>;
}
```

The layout can set a pattern for all titles: `title: { default: "My app", template: "%s | My app" }`. The page above becomes "Pricing | My app".

When the title depends on data, export a function: `export const metadata = ({ data }: MetadataArgs<typeof load>) => ({ title: data.name })`.

Sitemap, canonical links and sharing previews are made for you. See [SEO](seo.md) for all fields.

## Missing pages and errors

- `app/not-found.tsx` shows when no page matches, or when your code calls `notFound()`.
- `app/error.tsx` shows when a page fails. Visitors see an ID, never the real message. Search for that ID in your server's output to find the real error.

You can put both in deeper folders to give a section its own version.

## Pictures

Put `photo.jpg` in `public` and use it as `/photo.jpg`:

```tsx
// app/photo/page.tsx
import { Image } from "ferrojs";

export default function PhotoPage() {
  return <Image src="/photo.jpg" alt="The view from our office" width={1200} height={800} />;
}
```

Put your best, full-size picture in `public`. On the live site, `Image`:

- sends each visitor a copy in the size their screen needs, as WebP, which is usually much smaller
- keeps the colours of phone photos, and turns photos the right way up
- waits to load a picture until it is near the screen

A 2.4 MB photo of 6016 pixels became 69 KB at 1600 pixels in our test.

| Option | Meaning |
|---|---|
| `width`, `height` | The size you show it at. They stop the page from jumping while it loads. |
| `priority` | Load at once. Use it for the main picture at the top of a page. |
| `sizes` | When the width changes with the screen, such as `sizes="(max-width: 700px) 100vw, 50vw"` |
| `optimize={false}` | Send the original file |

Drawings and screenshots in PNG stay exact or nearly so. SVG and GIF files, and pictures from other websites, are sent unchanged. For higher or lower quality, set [`images.quality`](settings.md#others).

The first visitor to ask for a size waits a moment, often under half a second, while it is made. After that it is ready for everyone, also after a restart. `npm run dev` always shows the original.

Next: [Components](components.md)
