// Runs in the browser, only on pages that contain a "use client" component.
import { createElement } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";

const waitFor = {
  load: (_, start) => start(),
  only: (_, start) => start(),
  idle: (_, start) => (window.requestIdleCallback ? requestIdleCallback(start, { timeout: 2000 }) : setTimeout(start, 200)),
  media(element, start) {
    const query = matchMedia(element.getAttribute("media"));
    if (query.matches) start();
    else query.addEventListener("change", start, { once: true });
  },
  visible(element, start) {
    // The island itself has no box (display: contents), so watch what is inside it.
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        observer.disconnect();
        start();
      },
      { rootMargin: "200px" },
    );
    const targets = [...element.children].filter((c) => c.localName !== "template");
    if (targets.length === 0) start();
    for (const child of targets) observer.observe(child);
  },
};

class FerroIsland extends HTMLElement {
  connectedCallback() {
    if (this.started) return;
    if (!this.isComplete()) {
      // The page is still arriving; wait for the end marker.
      const observer = new MutationObserver(() => {
        if (!this.isComplete()) return;
        observer.disconnect();
        this.connectedCallback();
      });
      observer.observe(this, { childList: true });
      return;
    }
    this.started = true;
    (waitFor[this.getAttribute("mode")] ?? waitFor.load)(this, () => {
      this.start().catch((error) => console.error("A component could not start:", error));
    });
  }

  isComplete() {
    const last = this.lastChild;
    return last?.nodeType === Node.COMMENT_NODE && last.data === "ferro";
  }

  async start() {
    const module = await import(/* @vite-ignore */ this.getAttribute("src"));
    if (!this.isConnected) return;
    const props = JSON.parse(this.getAttribute("props"));
    const hidden = this.querySelector(":scope > template[data-ferro-slot]");
    const html = hidden?.innerHTML ?? this.querySelector("ferro-slot")?.innerHTML;
    if (html !== undefined) {
      this.inside = { __html: html };
      props.children = this.slotElement = createElement("ferro-slot", {
        style: { display: "contents" },
        suppressHydrationWarning: true,
        dangerouslySetInnerHTML: this.inside,
      });
    }
    hidden?.remove();
    this.lastChild.remove();
    this.component = module[this.getAttribute("name")];
    const element = createElement(this.component, props);
    const options = { identifierPrefix: this.getAttribute("prefix") };
    if (this.getAttribute("mode") === "only") {
      this.root = createRoot(this, options);
      this.root.render(element);
    } else {
      this.root = hydrateRoot(this, element, options);
    }
    this.setAttribute("ready", "");
  }

  /** Keeps this component on the next page (navigate.js). Returns the server content in it: [old, new]. */
  update(next) {
    if (!this.root) return;
    const props = next.getAttribute("props");
    if (props !== this.getAttribute("props")) {
      this.setAttribute("props", props);
      // The same element for the server content, so that React leaves it alone.
      this.root.render(createElement(this.component, { ...JSON.parse(props), ...(this.slotElement && { children: this.slotElement }) }));
    }
    const hidden = next.querySelector(":scope > template[data-ferro-slot]");
    const content = hidden?.content ?? next.querySelector("ferro-slot");
    if (!this.inside || !content) return;
    // What React puts there if the component hides the content now and shows it later.
    this.inside.__html = (hidden ?? content).innerHTML;
    const shown = this.querySelector("ferro-slot");
    if (shown) return [shown, content];
  }

  disconnectedCallback() {
    // Moving an element disconnects and reconnects it; only unmount if it really left.
    queueMicrotask(() => {
      if (!this.isConnected) this.root?.unmount();
    });
  }
}

customElements.define("ferro-island", FerroIsland);
