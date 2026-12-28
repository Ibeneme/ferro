# SEO: being found in search engines

Google reads HTML. FerroJS sends every page as finished HTML, so your text is there before any JavaScript runs.

## Do this first

Put your real address in `ferrojs.config.ts`:

```ts
site: "https://example.com"
```

Then give every page a title and a description:

```tsx
// app/services/page.tsx
import type { Metadata } from "ferrojs";

export const metadata: Metadata = {
  title: "Our services",
  description: "Garden design and care in Lagos, from small yards to parks.",
};

export default function ServicesPage() {
  return <h1>Our services</h1>;
}
```

## What you get for free

| Feature | What it does |
|---|---|
| `/sitemap.xml` | Lists your pages for search engines |
| `/robots.txt` | Lets search engines in and points to the sitemap |
| Canonical link | Tells Google the main address of a page, so `?utm_source=...` copies do not compete |
| Sharing previews | Title, description and address for WhatsApp, Facebook, X, LinkedIn and Slack |
| Large picture previews | Allows big pictures in Google results |
| Correct codes | Missing pages answer 404, and moved pages 308 |
| One address per page | `/about/` leads to `/about` |
| Speed | Finished pages from memory, small styles inside the HTML, and no JavaScript unless a page needs it |

The first three need `site`.

## Mistakes are found for you

`npm run build` checks your finished pages and prints lines such as:

```text
SEO: /about: has no description. Add it to metadata.
SEO: /blog: links to /blog/old-post, which does not exist.
SEO: /team: a picture has no alt text: /ada.jpg
SEO: /pricing, /plans have the same title: "Pricing"
SEO: /contact: has 2 <h1> headings; use exactly one.
```

It checks `static` pages only, because other pages do not exist until someone visits. These lines do not stop the build.

## The sitemap

It contains every page except those that:

- have `robots: "noindex"`
- are behind middleware
- name another page as canonical

For `incremental` and `dynamic` pages with a changing address, such as `/shop/[id]`, export `paths` so that FerroJS knows them:

```tsx
// app/catalog/[id]/page.tsx
import type { LoadArgs, PageProps } from "ferrojs";

export const render = "incremental";
export const cache = { maxAge: 300 };

const products = [{ id: "1", name: "Chair" }];

export const paths = () => products.map(({ id }) => ({ id }));

export const load = ({ params }: LoadArgs<"/catalog/[id]">) => ({
  name: products.find((p) => p.id === params.id)?.name ?? "Unknown",
});

export default function CatalogPage({ data }: PageProps<typeof load>) {
  return <h1>{data.name}</h1>;
}
```

The list is made during `npm run build`. Products added later are still found through links, and join the sitemap at the next build. To write your own `sitemap.xml` or `robots.txt`, put it in `public`; it replaces ours.

## All fields

```tsx
// app/article/page.tsx
import type { Metadata } from "ferrojs";

export const metadata: Metadata = {
  title: "How to grow tomatoes",
  description: "A guide for a small balcony.",
  author: "Ada Obi",
  modified: "2026-12-28",
  languages: { en: "/article", fr: "/fr/article" },
  openGraph: {
    type: "article",
    publishedTime: "2026-12-01",
    images: [{ url: "/tomatoes.jpg", width: 1200, height: 630, alt: "Ripe tomatoes" }],
  },
  jsonLd: {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: "How to grow tomatoes",
    datePublished: "2026-12-01",
    author: { "@type": "Person", name: "Ada Obi" },
  },
};

export default function ArticlePage() {
  return <h1>How to grow tomatoes</h1>;
}
```

- **`openGraph.images`**: 1200 × 630 pixels works well everywhere.
- **`jsonLd`**: structured data. Google can show extra details for products, recipes, events and more. See [Google's list](https://developers.google.com/search/docs/appearance/structured-data/search-gallery) and test with the [Rich Results Test](https://search.google.com/test/rich-results).
- **`languages`**: list every language on each version, including itself.
- **`robots: "noindex"`**: keeps a page out of Google.
- **`verification: { google: "code" }`**: proves to Google Search Console that the site is yours. Put it in `app/layout.tsx`.

When values depend on data, export a function. See `app/blog/[slug]/page.tsx` in the starter app.

## After going online

1. Add your site to [Google Search Console](https://search.google.com/search-console) and [Bing Webmaster Tools](https://www.bing.com/webmasters).
2. Submit `https://example.com/sitemap.xml` in both.
3. Test your speed with [PageSpeed Insights](https://pagespeed.web.dev).

**No framework can promise a high position.** FerroJS takes care of the technical part. Useful content, clear titles and links from other sites decide the rest, and new sites often need weeks to appear.

## Common mistakes

- **Loading the main text in the browser.** Text that a `"use client"` component fetches is seen late, or not at all, by some search engines and AI crawlers. Load it in `load`.
- **`client:only` for important content.** It is not in the HTML.
- **A test site that Google finds.** Set `robots: "noindex"` in its layout.

Next: [Deploying](deploying.md)
