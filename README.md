# FerroJS

**Ship less, feel instant.** Build websites with ordinary React and TypeScript, served by an engine written in Rust.

```bash
npx https://github.com/Ibeneme/ferro/releases/download/v0.3.0/create-ferrojs-0.3.0.tgz my-app
```

Add `--supabase` or `--firebase` to start with one of them set up.

```bash
cd my-app
npm install
npm run dev
```

Open <http://localhost:3000>. You need Node.js 22.12 or newer. You do not need Rust.

> **Version 0.3 is an early release.** It is well tested automatically, but has not run real production sites yet. See [what is missing](docs/limitations.md).

## What a page looks like

```tsx
// app/products/[id]/page.tsx  ->  /products/7
import { Link, type LoadArgs, type PageProps } from "ferrojs";
import { LikeButton } from "@/components/LikeButton";

export async function load({ params }: LoadArgs<"/products/[id]">) {
  return { name: `Product ${params.id}` };
}

export default function ProductPage({ data }: PageProps<typeof load>) {
  return (
    <main className="mx-auto max-w-2xl p-8">
      <h1 className="text-4xl font-bold">{data.name}</h1>
      <LikeButton />
      <Link href="/products">All products</Link>
    </main>
  );
}
```

## What you get

- **React as you know it**, in `.tsx`, `.jsx`, `.ts` or `.js`
- **Folders become pages**, with layouts, loading and error pages, and middleware
- **Tailwind CSS, set up from the start**, plus normal CSS and CSS Modules
- **SEO built in**: sitemap, canonical links, sharing previews, and a check for mistakes in every build
- **Pictures made small automatically**, in the size each screen needs
- **Server functions** you call like normal functions, also from forms without JavaScript
- **WebSockets** for chat and live updates
- **Firebase, Supabase or your own API**, called directly
- **No JavaScript by default.** Only components marked `"use client"` are sent to the browser
- **Finished pages served by Rust**, from memory, without running JavaScript
- **Saved pages and data**, shared between servers with Redis if you have more than one
- **A site that stays up** when a page crashes, freezes or leaks memory
- **Streaming**, so visitors see the page before slow data is ready

## Documentation

Start with [Getting started](docs/getting-started.md), or see [all pages](docs/README.md).

## Is it faster than Next.js?

In our test, one server handled more than 50 times as many requests for finished pages as Next.js, and about 7 times as many for pages made for each visitor. That is about server capacity, not about how fast a page opens for one visitor. Read the [benchmarks](benchmarks/README.md) for all numbers, how they were measured, and where FerroJS does not win.

## The name

The package is called `ferrojs`. The npm package named `ferro` is unrelated.

## Contribute

See [Work on FerroJS](docs/how-it-works.md#work-on-ferrojs). Bug reports and criticism are welcome in [issues](https://github.com/Ibeneme/ferro/issues). The design history is in the [proposal](docs/PROPOSAL.md) and the [original brief](docs/BRIEF.md).

## Made by

[Ibeneme](https://github.com/Ibeneme) at [Boring Thinkers](https://www.boringthinkers.com), a software engineering studio.

## License

[MIT](LICENSE)
