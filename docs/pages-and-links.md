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

- **It loads early.** The next page starts loading when the pointer rests on the link. Turn this off for one link with `prefetch={false}`. Do that for links that change something, such as "Log out".
- **It knows the current page.** The link to the page you are on gets `aria-current="page"`. Style it in Tailwind with `aria-[current=page]:font-bold`.

### Keep things running between pages

With `navigation: { client: true }` in `ferrojs.config.ts`, a `Link` changes only the parts of the page that are different. The starter app already does this. It means:

- **Components in a `layout.tsx` keep running** when the next page has the same layout: an open menu stays open, music keeps playing, a cart keeps its items.
- **Components in a `page.tsx` start again** on each page.
- The back button returns to the same place on the page.

It adds about 2 KB of JavaScript to every page. If JavaScript is off or something goes wrong, the link loads the page normally.

Good to know:

- An ordinary `<a>` always loads the whole page. Use it for links that log someone out.
- While the next page loads, `<html>` has `aria-busy="true"`, so you can show a loading bar with CSS. The page appears once all its data is there, so `loading.tsx` shows only on a full load.
- For visitor statistics, listen for each new page: `document.addEventListener("ferro:navigate", ...)`.

Without this setting, each click opens a complete new page and all state starts again. The next page then loads early only in some browsers, such as Chrome and Edge.

To fade between pages, set `navigation: { client: true, viewTransitions: true }`. The starter app already does. Browsers without support change pages normally, and people who ask for less motion see no fade.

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

- sends each visitor a copy in the size their screen needs, as WebP or AVIF, which are usually much smaller
- keeps the colours of phone photos, and turns photos the right way up
- waits to load a picture until it is near the screen

In our test, four large photos became 89 to 130 KB as WebP at 1600 pixels, and about half of that as AVIF. AVIF scored very slightly lower in measured likeness to the original. Zoomed in, colours and edges look the same, but very fine film grain becomes smoother. Set `images: { avif: false }` if you need to keep it.

| Option | Meaning |
|---|---|
| `width`, `height` | The size you show it at. They stop the page from jumping while it loads. |
| `priority` | Load at once. Use it for the main picture at the top of a page. |
| `sizes` | When the width changes with the screen, such as `sizes="(max-width: 700px) 100vw, 50vw"` |
| `optimize={false}` | Send the original file |

Drawings and screenshots in PNG stay exact or nearly so. SVG, GIF and moving pictures are sent unchanged. Phone photos with wide colours stay WebP, because AVIF copies would look dull. For higher or lower quality, set [`images.quality`](settings.md#others).

`npm run build` prepares the pictures on `static` pages, for up to one minute. For all others, the first visitor waits a moment, often under half a second, while the WebP copy is made. The AVIF copy follows in the background. After that both are ready for everyone, also after a restart. `npm run dev` always shows the original.

Next: [Components](components.md)

### Pictures from other websites

Pictures in Supabase, Firebase or another storage can be made small too. List the hosts in `ferrojs.config.ts`:

```ts
images: { remote: ["images.example.com"] }
```

Then add `optimize`:

```tsx
<Image src="https://images.example.com/photo.jpg" alt="Our shop" width={600} height={400} optimize />
```

- List only hosts you trust. Anyone can ask your server to fetch any picture from them.
- A changed picture shows up after about a day. Use a new address to show it at once.
- Files over 25 MB, and pictures that cannot be fetched, come from the other website directly.
- They use at most about 1 GB of disk space. The oldest are deleted first.
- A name must lead to a public address. For storage in your own network, write the whole address, such as `"http://storage:9000"`.
