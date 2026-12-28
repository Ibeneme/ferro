// Runs in the browser when navigation.client is on. A <Link> loads the next page in the background and
// changes only what is different, so components in shared layouts keep running. Anything unusual
// falls back to a normal page load.
const self = document.querySelector("script[data-ferro-navigate]");
const FRESH = 10_000;
const loading = new Map();
const positions = new Map();
let here = history.state?.ferro ?? crypto.randomUUID();
let current;
/** The address of the page on screen, which other code or "#" links may have moved away from. */
let shown = location.href.split("#")[0];

/** The link to follow, if FerroJS should follow it and not the browser. */
function linkOf(event) {
  const link = event.target.closest?.("a[data-link]");
  if (!link || link.origin !== location.origin || link.hasAttribute("download") || (link.target && link.target !== "_self")) return;
  return link;
}
const page = (url) => url.split("#")[0];

function load(url, signal) {
  const saved = loading.get(url);
  loading.delete(url);
  if (saved && Date.now() - saved.at < FRESH) return saved.promise;
  return fetch(url, { headers: { accept: "text/html", "x-ferro-navigate": "1" }, signal }).then(async (response) => {
    if (!response.headers.get("content-type")?.startsWith("text/html")) throw new Error("not a page");
    const next = new DOMParser().parseFromString(await response.text(), "text/html");
    // With security.csp, this page only runs its own scripts. A full load brings the policy of the next one.
    const code = response.headers.has("content-security-policy") && [...next.scripts].some((s) => !s.src && (!s.type || /script|module/.test(s.type)));
    if (code) throw new Error("needs a full load");
    return { url: response.url, next };
  });
}

function prefetch(event) {
  const link = linkOf(event);
  if (!link?.hasAttribute("data-prefetch")) return;
  const url = page(link.href);
  if (url === page(location.href) || Date.now() - loading.get(url)?.at < FRESH) return;
  const start = () => {
    const promise = load(url);
    promise.catch(() => loading.delete(url));
    loading.set(url, { at: Date.now(), promise });
  };
  if (event.type !== "pointerover") return start();
  // Passing over a link is not interest in it.
  const timer = setTimeout(start, 65);
  link.addEventListener("pointerleave", () => clearTimeout(timer), { once: true });
}

const isIsland = (node) => node.localName === "ferro-island";
const layoutIsland = (node) => isIsland(node) && node.getAttribute("layout");

/** Whether the old node can become the new one. */
function same(old, next) {
  if (old.nodeType !== next.nodeType || old.localName !== next.localName) return false;
  if (old.nodeType !== Node.ELEMENT_NODE) return true;
  if (isIsland(old)) {
    // Page components start again on each page, as in other frameworks. Layout components stay.
    if (!layoutIsland(old)) return false;
    return ["layout", "src", "name", "prefix"].every((a) => old.getAttribute(a) === next.getAttribute(a)) && (old.root || old.isEqualNode(next));
  }
  if (old.id !== next.id) return false;
  // These hold what the visitor did, which belongs to the old page unless nothing changed.
  return !old.matches("input,textarea,select,details,dialog,video,audio,iframe,canvas,script,style,object") || old.isEqualNode(next);
}

/** A copy for this document. Scripts from a parsed page never run, so they are made again. */
function adopt(node) {
  const copy = document.importNode(node, true);
  const scripts = copy.localName === "script" ? [copy] : [...(copy.querySelectorAll?.("script") ?? [])];
  let result = copy;
  for (const script of scripts) {
    const fresh = document.createElement("script");
    for (const { name, value } of script.attributes) fresh.setAttribute(name, value);
    fresh.textContent = script.textContent;
    if (script === copy) result = fresh;
    else script.replaceWith(fresh);
  }
  return result;
}

function morphAttributes(old, next) {
  for (const { name } of [...old.attributes]) if (!next.hasAttribute(name)) old.removeAttribute(name);
  for (const { name, value } of next.attributes) if (old.getAttribute(name) !== value) old.setAttribute(name, value);
}

/** Makes the children of `old` look like those of `next`. Nodes that stay are never moved, which would restart them. */
function morph(old, next) {
  let at = old.firstChild;
  for (const child of [...next.childNodes]) {
    let match = at;
    while (match && !same(match, child)) match = match.nextSibling;
    if (!match) {
      old.insertBefore(adopt(child), at);
      continue;
    }
    while (at !== match) {
      const gone = at;
      at = at.nextSibling;
      gone.remove();
    }
    at = match.nextSibling;
    if (match.nodeType !== Node.ELEMENT_NODE) {
      if (match.data !== child.data) match.data = child.data;
    } else if (isIsland(match)) {
      const inside = match.update?.(child);
      if (inside) morph(...inside);
    } else {
      morphAttributes(match, child);
      morph(match, child);
    }
  }
  while (at) {
    const gone = at;
    at = at.nextSibling;
    gone.remove();
  }
}

const sheets = (root) => [...root.querySelectorAll('link[rel="stylesheet"], style[data-href]')];
const sheetName = (node) => node.getAttribute("href") ?? node.dataset.href;

/** Adds the styles of the next page and waits for them, so it never shows without them. */
async function addStyles(next) {
  const have = new Set(sheets(document).map(sheetName));
  await Promise.all(
    sheets(next).filter((s) => !have.has(sheetName(s))).map((sheet) => {
      const copy = document.importNode(sheet, true);
      const done = copy.localName === "link" && new Promise((resolve) => (copy.onload = copy.onerror = resolve));
      document.head.append(copy);
      return done;
    }),
  );
}

function show(next) {
  const wanted = new Set(sheets(next).map(sheetName));
  for (const sheet of sheets(document)) if (!wanted.has(sheetName(sheet))) sheet.remove();
  for (const sheet of sheets(next)) sheet.remove();
  const known = "title,meta,link:not([rel=stylesheet]),script[type='application/ld+json']";
  for (const node of document.head.querySelectorAll(known)) node.remove();
  for (const node of [...next.head.children]) {
    if (node.matches(known)) document.head.append(adopt(node));
    else if (node.src && ![...document.scripts].some((s) => s.src === node.src)) document.head.append(adopt(node));
  }
  document.documentElement.lang = next.documentElement.lang;
  morph(document.body, next.body);
}

/** Tells screen readers about the new page and lets Tab start at its top. */
function announce() {
  let region = document.getElementById("ferro-announcer");
  if (!region) {
    region = document.createElement("div");
    region.id = "ferro-announcer";
    region.setAttribute("role", "status");
    region.style.cssText = "position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap";
    // Outside <body>, so that changing the page keeps it.
    document.documentElement.append(region);
  }
  region.textContent = document.title;
  document.body.tabIndex = -1;
  document.body.focus({ preventScroll: true });
  document.body.removeAttribute("tabindex");
}

/** @param entry the history entry to return to, or undefined for a new one */
async function go(address, entry) {
  current?.abort();
  const { signal } = (current = new AbortController());
  document.documentElement.setAttribute("aria-busy", "true");
  try {
    const { url, next } = await load(page(address), signal);
    const nextSelf = next.querySelector("script[data-ferro-navigate]");
    // Another root layout, or a new version of the site.
    if (nextSelf?.dataset.ferroNavigate !== self.dataset.ferroNavigate) throw new Error("needs a full load");
    await addStyles(next);
    if (signal.aborted) return;
    const target = page(url) + new URL(address).hash;
    if (!entry) {
      history.scrollRestoration = "manual";
      positions.set(here, [scrollX, scrollY]);
      history.replaceState({ ...history.state, ferro: here }, "");
      here = crypto.randomUUID();
      history.pushState({ ferro: here }, "", target);
    }
    const update = () => {
      show(next);
      shown = page(url);
      const [x, y] = (entry && positions.get(entry)) ?? [0, 0];
      const anchor = !entry && document.getElementById(decodeURIComponent(new URL(target).hash.slice(1)));
      if (anchor) anchor.scrollIntoView();
      else scrollTo({ left: x, top: y, behavior: "instant" });
    };
    const fade = self.hasAttribute("data-fade") && document.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (fade) await document.startViewTransition(update).updateCallbackDone;
    else update();
    announce();
    document.dispatchEvent(new CustomEvent("ferro:navigate", { detail: { url: location.href } }));
  } catch (error) {
    if (signal.aborted) return;
    if (entry) location.reload();
    else location.assign(address);
  } finally {
    if (!signal.aborted) document.documentElement.removeAttribute("aria-busy");
  }
}

addEventListener("click", (event) => {
  const link = linkOf(event);
  if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  // The browser handles places on the same page.
  if (link.hash && page(link.href) === page(location.href)) return;
  event.preventDefault();
  go(link.href);
});
for (const type of ["pointerover", "touchstart", "focusin"]) addEventListener(type, prefetch, { passive: true });
addEventListener("scroll", () => positions.set(here, [scrollX, scrollY]), { passive: true });
addEventListener("popstate", (event) => {
  const entry = event.state?.ferro;
  // Without our mark, this is usually a place on the same page.
  if (entry ? entry === here : page(location.href) === shown) return;
  here = entry ?? crypto.randomUUID();
  go(location.href, here);
});
// A reload is the browser's work again.
addEventListener("pagehide", () => (history.scrollRestoration = "auto"));
