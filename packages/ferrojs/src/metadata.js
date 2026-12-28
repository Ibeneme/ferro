// Turns metadata objects into React elements. React moves them into <head>.
import { createElement as h } from "react";

/** Later entries win. A layout may set title: { default, template: "%s | Site" }. */
export function mergeMetadata(list) {
  const merged = {};
  let template;
  for (const item of list) {
    if (!item) continue;
    const { title, openGraph, twitter, ...rest } = item;
    Object.assign(merged, rest);
    // A page that sets only its image keeps the site name from the layout.
    if (openGraph) merged.openGraph = { ...merged.openGraph, ...openGraph };
    if (twitter) merged.twitter = { ...merged.twitter, ...twitter };
    if (title && typeof title === "object") {
      if (title.default) merged.title = title.default;
      template = title.template ?? template;
    } else if (title) {
      merged.title = template ? template.replace("%s", () => title) : title;
    }
  }
  return merged;
}

export const isHidden = (meta) => /\b(noindex|none)\b/i.test(meta.robots ?? "");

/** Fills in what can be worked out: full addresses, the canonical link and sharing previews. */
export function resolveMetadata(meta, site, address) {
  const full = (value) => (value && site ? new URL(value, site).href : value);
  const canonical = isHidden(meta) ? meta.canonical : (meta.canonical ?? (site && address !== null ? address : undefined));
  const images = [meta.openGraph?.images ?? []].flat().map((i) => (typeof i === "string" ? { url: full(i) } : { ...i, url: full(i.url) }));
  return {
    ...meta,
    canonical: full(canonical),
    languages: Object.fromEntries(Object.entries(meta.languages ?? {}).map(([lang, href]) => [lang, full(href)])),
    openGraph: {
      type: "website",
      title: meta.title,
      description: meta.description,
      url: full(canonical),
      ...meta.openGraph,
      images,
    },
    twitter: { card: images.length ? "summary_large_image" : "summary", ...meta.twitter, image: full(meta.twitter?.image) },
  };
}

const escapeJson = (value) =>
  JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

/** Takes the result of resolveMetadata. */
export function metadataElements(meta) {
  const out = [
    h("meta", { key: "charset", charSet: "utf-8" }),
    h("meta", { key: "viewport", name: "viewport", content: meta.viewport ?? "width=device-width, initial-scale=1" }),
  ];
  const add = (type, props) => out.push(h(type, { key: out.length, ...props }));
  const named = (name, content) => content != null && add("meta", { name, content: String(content) });
  const property = (name, content) => content != null && add("meta", { property: name, content: String(content) });

  if (meta.title) add("title", { children: meta.title });
  named("description", meta.description);
  // Without this, Google may show only small pictures in its results.
  named("robots", meta.robots ?? "max-image-preview:large");
  named("theme-color", meta.themeColor);
  named("author", meta.author);
  named("google-site-verification", meta.verification?.google);
  named("msvalidate.01", meta.verification?.bing);
  if (meta.canonical) add("link", { rel: "canonical", href: meta.canonical });
  if (meta.icon) add("link", { rel: "icon", href: meta.icon });
  for (const [lang, href] of Object.entries(meta.languages)) add("link", { rel: "alternate", hrefLang: lang, href });

  const og = meta.openGraph;
  if (og.title) {
    property("og:title", og.title);
    property("og:description", og.description);
    property("og:url", og.url);
    property("og:type", og.type);
    property("og:site_name", og.siteName);
    property("og:locale", og.locale);
    for (const image of og.images) {
      property("og:image", image.url);
      property("og:image:width", image.width);
      property("og:image:height", image.height);
      property("og:image:alt", image.alt);
    }
    if (og.type === "article") {
      property("article:published_time", og.publishedTime);
      property("article:modified_time", og.modifiedTime ?? meta.modified);
    }
    // Title, description and image come from the og: tags unless they are set here.
    named("twitter:card", meta.twitter.card);
    named("twitter:title", meta.twitter.title);
    named("twitter:description", meta.twitter.description);
    named("twitter:image", meta.twitter.image);
  }
  for (const item of [meta.jsonLd ?? []].flat()) {
    add("script", { type: "application/ld+json", dangerouslySetInnerHTML: { __html: escapeJson(item) } });
  }
  return out;
}
