// Server side of "use client". Each such component is rendered as its own React root,
// so the browser can start it alone and React's useId values match on both sides.
import { createElement, Fragment, isValidElement, use, useContext, useId } from "react";
import { renderToPipeableStream, renderToString } from "react-dom/server";
import { PassThrough } from "node:stream";
import { text } from "node:stream/consumers";
import { InsideIsland, InsideLayout, RenderContext } from "./context.js";

const MODES = ["load", "idle", "visible", "media", "only"];

function serialize(props, label) {
  return JSON.stringify(props, function (key, value) {
    const original = this[key];
    const bad =
      typeof original === "function" ? "a function"
      : typeof original === "symbol" ? "a symbol"
      : typeof original === "bigint" ? "a BigInt (use a string)"
      : original instanceof Date ? "a Date (use date.toISOString())"
      : original instanceof Map || original instanceof Set ? "a Map or Set (use an array or object)"
      : original instanceof Promise ? "a Promise (await it first)"
      : isValidElement(original) ? "JSX (only children can be JSX)"
      : null;
    if (bad) {
      throw new Error(
        `The prop "${key}" of <${label}> is ${bad}. ${label} is a "use client" component, so its props travel to the browser as JSON.`,
      );
    }
    return value;
  });
}

const slot = (html) =>
  createElement("ferro-slot", {
    style: { display: "contents" },
    suppressHydrationWarning: true,
    dangerouslySetInnerHTML: { __html: html },
  });

/** Renders to finished HTML, with everything that arrives late. */
const renderWhole = (element, identifierPrefix) =>
  new Promise((resolve, reject) => {
    const stream = renderToPipeableStream(element, {
      identifierPrefix,
      progressiveChunkSize: Infinity,
      onAllReady: () => text(stream.pipe(new PassThrough())).then(resolve, reject),
      onError: reject,
      onShellError: reject,
    });
  });

/** Wraps one export of a "use client" file. Hooks, helpers and constants pass through. */
export function island(value, id, name) {
  const isComponent = typeof value === "function" || (typeof value === "object" && value?.$$typeof);
  if (!isComponent || (name !== "default" && !/^[A-Z]/.test(name))) return value;
  const label = value.displayName || value.name || (name === "default" ? id : name);

  function Island(allProps) {
    const inside = useContext(InsideIsland);
    const page = useContext(RenderContext);
    const layout = useContext(InsideLayout);
    // Within another island this is ordinary React: the browser already has the parent.
    if (inside || !page) return createElement(value, allProps);

    const props = {};
    let mode = "load";
    let media;
    for (const [key, v] of Object.entries(allProps)) {
      if (!key.startsWith("client:")) {
        props[key] = v;
      } else if (v !== false) {
        mode = key.slice(7);
        if (!MODES.includes(mode)) throw new Error(`Unknown option "${key}" on <${label}>. Use client:${MODES.join(", client:")}.`);
        if (mode === "media") media = v;
      }
    }

    const asset = page.assets.island(id);
    // React runs this function again after waiting for the children, so remember what was started.
    const started = (page.started[useId()] ??= {});
    // Numbered per layout: a kept component must never share its ids with one from the next page.
    const count = (page.islands[layout?.depth ?? "page"] ??= { n: 0 });
    const prefix = (started.prefix ??= `f${layout ? `${layout.depth}-` : ""}${count.n++}-`);
    const { children, ...rest } = props;
    // JSX children are rendered here once and handed to the browser as finished HTML.
    let slotHtml = null;
    if (children != null && typeof children !== "string" && typeof children !== "number") {
      if (typeof children === "function") serialize({ children }, label);
      started.children ??= renderWhole(
        createElement(RenderContext, { value: page }, createElement(InsideLayout, { value: layout }, children)),
        `${prefix}s`,
      );
      slotHtml = use(started.children);
    } else if (children != null) {
      rest.children = children;
    }

    let html = "";
    if (mode !== "only") {
      const element = createElement(value, slotHtml === null ? rest : { ...rest, children: slot(slotHtml) });
      html = renderToString(createElement(InsideIsland, { value: true }, element), { identifierPrefix: prefix });
    }
    // Keep children the component did not show yet, such as the inside of a closed dialog.
    if (slotHtml !== null && !html.includes("<ferro-slot")) {
      html += `<template data-ferro-slot>${slotHtml}</template>`;
    }

    const head = [createElement("script", { key: "runtime", type: "module", async: true, src: page.assets.runtime })];
    if (mode === "load" || mode === "only") {
      for (const href of [asset.src, ...asset.imports]) {
        if (page.preloaded.has(href)) continue;
        page.preloaded.add(href);
        head.push(createElement("link", { key: href, rel: "modulepreload", href }));
      }
    }
    return createElement(
      Fragment,
      null,
      head,
      createElement("ferro-island", {
        style: { display: "contents" },
        src: asset.src,
        name,
        mode,
        media,
        prefix,
        layout: layout?.file,
        props: serialize(rest, label),
        // The comment tells the browser that everything before it has arrived.
        dangerouslySetInnerHTML: { __html: `${html}<!--ferro-->` },
      }),
    );
  }
  Island.displayName = `Island(${label})`;
  return Island;
}
