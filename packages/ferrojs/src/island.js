// Server side of "use client". Each such component is rendered as its own React root,
// so the browser can start it alone and React's useId values match on both sides.
import { createElement, Fragment, isValidElement, useContext } from "react";
import { renderToString } from "react-dom/server";
import { InsideIsland, RenderContext } from "./context.js";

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

/** Wraps one export of a "use client" file. Hooks, helpers and constants pass through. */
export function island(value, id, name) {
  const isComponent = typeof value === "function" || (typeof value === "object" && value?.$$typeof);
  if (!isComponent || (name !== "default" && !/^[A-Z]/.test(name))) return value;
  const label = value.displayName || value.name || (name === "default" ? id : name);

  function Island(allProps) {
    const inside = useContext(InsideIsland);
    const page = useContext(RenderContext);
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
    const prefix = `f${page.islands++}-`;
    const { children, ...rest } = props;
    // JSX children are rendered here once and handed to the browser as finished HTML.
    let slotHtml = null;
    if (children != null && typeof children !== "string" && typeof children !== "number") {
      if (typeof children === "function") serialize({ children }, label);
      slotHtml = renderToString(createElement(RenderContext, { value: page }, children), { identifierPrefix: `${prefix}s` });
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
        props: serialize(rest, label),
        // The comment tells the browser that everything before it has arrived.
        dangerouslySetInnerHTML: { __html: `${html}<!--ferro-->` },
      }),
    );
  }
  Island.displayName = `Island(${label})`;
  return Island;
}
