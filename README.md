# FerroJS

**Ship less, feel instant.** Build websites with ordinary React and TypeScript, served by an engine written in Rust.

```bash
npx https://github.com/Ibeneme/ferro/releases/download/v0.1.0/create-ferrojs-0.1.0.tgz my-app
```

```bash
cd my-app
npm install
npm run dev
```

Open <http://localhost:3000>. You need Node.js 22.12 or newer. You do not need Rust.

> **Version 0.1 is a first release.** It is well tested automatically, but has not run real production sites yet. See [what is missing](docs/limitations.md).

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
- **Tailwind CSS**, normal CSS and CSS Modules
- **No JavaScript by default.** Only components marked `"use client"` are sent to the browser
- **Finished pages served by Rust**, from memory, without running JavaScript
- **A site that stays up** when a page crashes, freezes or leaks memory
- **API routes, forms, streaming**, and protection against forms from other websites

## Documentation

Start with [Getting started](docs/getting-started.md), or see [all pages](docs/README.md).

## Is it faster than Next.js?

It depends on the page. Read the [benchmarks](benchmarks/README.md), which show the numbers, how they were measured, and where FerroJS does not win.

## The name

The package is called `ferrojs`. The npm package named `ferro` is unrelated.

## Contribute

See [Work on FerroJS](docs/how-it-works.md#work-on-ferrojs). Bug reports and criticism are welcome in [issues](https://github.com/Ibeneme/ferro/issues). The design history is in the [proposal](docs/PROPOSAL.md) and the [original brief](docs/BRIEF.md).

## License

[MIT](LICENSE)
