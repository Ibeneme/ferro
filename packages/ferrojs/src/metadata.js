// Turns metadata objects into React elements. React moves them into <head>.
import { createElement as h } from "react";

/** Later entries win. A layout may set title: { default, template: "%s | Site" }. */
export function mergeMetadata(list) {
  const merged = {};
  let template;
  for (const item of list) {
    if (!item) continue;
    const { title, ...rest } = item;
    Object.assign(merged, rest);
    if (title && typeof title === "object") {
      if (title.default) merged.title = title.default;
      template = title.template ?? template;
    } else if (title) {
      merged.title = template ? template.replace("%s", () => title) : title;
    }
  }
  return merged;
}

const escapeJson = (value) =>
  JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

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
  named("robots", meta.robots);
  named("theme-color", meta.themeColor);
  if (meta.canonical) add("link", { rel: "canonical", href: meta.canonical });
  if (meta.icon) add("link", { rel: "icon", href: meta.icon });
  for (const [lang, href] of Object.entries(meta.languages ?? {})) add("link", { rel: "alternate", hrefLang: lang, href });

  const og = meta.openGraph;
  if (og) {
    property("og:title", og.title ?? meta.title);
    property("og:description", og.description ?? meta.description);
    property("og:url", og.url ?? meta.canonical);
    property("og:type", og.type ?? "website");
    property("og:site_name", og.siteName);
    for (const image of og.images ?? []) property("og:image", image);
  }
  const twitter = meta.twitter;
  if (twitter) {
    named("twitter:card", twitter.card ?? "summary_large_image");
    named("twitter:title", twitter.title ?? meta.title);
    named("twitter:description", twitter.description ?? meta.description);
    named("twitter:image", twitter.image);
  }
  for (const item of [meta.jsonLd ?? []].flat()) {
    add("script", { type: "application/ld+json", dangerouslySetInnerHTML: { __html: escapeJson(item) } });
  }
  return out;
}
