// Search engine files and checks made during the build.
import { isHidden } from "./metadata.js";

const escapeXml = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** @param entries [{ url, modified? }] */
export function sitemap(entries) {
  // shortcut: one file, limited to 50,000 pages by the format; add a sitemap index when an app needs more
  if (entries.length > 50_000) throw new Error(`The sitemap has ${entries.length} pages; the limit is 50000. Put your own sitemap.xml in public/.`);
  const rows = entries.map(({ url, modified }) => {
    const date = modified && new Date(modified);
    if (date && Number.isNaN(date.getTime())) throw new Error(`${url}: metadata.modified is not a date: ${JSON.stringify(modified)}`);
    return `<url><loc>${escapeXml(url)}</loc>${date ? `<lastmod>${date.toISOString()}</lastmod>` : ""}</url>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${rows.join("\n")}\n</urlset>\n`;
}

export const robots = (site) => `User-agent: *\nAllow: /\n\nSitemap: ${site}/sitemap.xml\n`;

/**
 * Looks for common mistakes in finished pages.
 * @param pages  [{ path, html, meta }]
 * @param exists (path) => boolean, whether a link on this site leads somewhere
 */
export function auditPages(pages, exists) {
  const problems = [];
  const seen = { title: new Map(), description: new Map() };
  for (const { path, html, meta } of pages) {
    const say = (text) => problems.push(`${path}: ${text}`);
    for (const [, href] of html.matchAll(/<a\b[^>]*?\shref="(\/(?!\/)[^"]*)"/g)) {
      const target = href.replaceAll("&amp;", "&").replace(/[?#].*$/, "");
      if (!exists(target)) say(`links to ${target}, which does not exist.`);
    }
    for (const [tag] of html.matchAll(/<img\b[^>]*>/g)) {
      if (!/\salt=/.test(tag)) say(`a picture has no alt text: ${/\ssrc="([^"]*)"/.exec(tag)?.[1] ?? "?"}`);
    }
    if (!/<html\b[^>]*\slang="[^"]+/.test(html)) say('<html> has no language. Write <html lang="en">.');
    if (isHidden(meta)) continue;
    const headings = html.match(/<h1\b/g)?.length ?? 0;
    if (headings !== 1) say(`has ${headings} <h1> headings; use exactly one.`);
    for (const key of ["title", "description"]) {
      if (!meta[key]) say(`has no ${key}. Add it to metadata.`);
      else seen[key].set(meta[key], [...(seen[key].get(meta[key]) ?? []), path]);
    }
    if (meta.openGraph.images.some((i) => !URL.canParse(i.url))) say("has a sharing picture without a full address. Set `site` in ferrojs.config.");
  }
  for (const [key, values] of Object.entries(seen)) {
    for (const [value, paths] of values) {
      if (paths.length > 1) problems.push(`${paths.slice(0, 4).join(", ")}${paths.length > 4 ? " and more" : ""} have the same ${key}: "${value}"`);
    }
  }
  return [...new Set(problems)];
}
