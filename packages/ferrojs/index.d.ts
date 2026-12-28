/// <reference types="vite/client" />
import type { AnchorHTMLAttributes, ComponentType, ImgHTMLAttributes, ReactNode } from "react";
import type { UserConfig } from "vite";

type Segment<S extends string> =
  S extends `[[...${infer Name}]]` ? { [K in Name]: string[] }
  : S extends `[...${infer Name}]` ? { [K in Name]: string[] }
  : S extends `[${infer Name}]` ? { [K in Name]: string }
  : {};

/** The parameters in a route: `Params<"/blog/[slug]">` is `{ slug: string }`. */
export type Params<Path extends string> =
  Path extends `${infer Head}/${infer Tail}` ? Segment<Head> & Params<Tail> : Segment<Path>;

/** What `load` receives. Write the route's path: `LoadArgs<"/blog/[slug]">`. */
export interface LoadArgs<Path extends string = string> {
  params: string extends Path ? Record<string, string | string[]> : Params<Path>;
  request: Request;
  /** Cancelled when the visitor leaves. Pass it to `fetch`. */
  signal: AbortSignal;
}

type AnyLoad = (args: any) => unknown;
type ParamsOf<L> = L extends (args: infer A) => unknown ? (A extends { params: infer P } ? P : {}) : {};

/** Props of a page: `PageProps<typeof load>`. */
export interface PageProps<L extends AnyLoad = () => undefined> {
  data: Awaited<ReturnType<L>>;
  params: ParamsOf<L>;
}

/** Props of a layout. */
export interface LayoutProps<L extends AnyLoad = () => undefined> extends PageProps<L> {
  children: ReactNode;
}

/** Props of `error.tsx`. */
export interface ErrorProps {
  error: { message: string; /** Matches the ID in the server log. */ digest: string };
}

/** Text that starts with "/" becomes a full address when `site` is set in ferrojs.config. */
export interface Metadata {
  title?: string | { default?: string; template?: string };
  description?: string;
  /** The main address of this page. Filled in automatically when `site` is set. */
  canonical?: string;
  icon?: string;
  /** For example "noindex" to keep the page out of search results and the sitemap. */
  robots?: string;
  author?: string;
  /** When the content last changed. Shown in the sitemap. */
  modified?: string;
  themeColor?: string;
  viewport?: string;
  /** The same page in other languages: `{ en: "/about", fr: "/fr/about" }`. */
  languages?: Record<string, string>;
  /** Preview when a link is shared. Title, description and address are filled in. */
  openGraph?: {
    title?: string;
    description?: string;
    url?: string;
    type?: string;
    siteName?: string;
    locale?: string;
    publishedTime?: string;
    modifiedTime?: string;
    images?: (string | { url: string; width?: number; height?: number; alt?: string })[];
  };
  twitter?: { card?: string; title?: string; description?: string; image?: string };
  /** Codes that prove you own the site. */
  verification?: { google?: string; bing?: string };
  /** Structured data from schema.org. */
  jsonLd?: object | object[];
}

/** Props of `metadata` when it is a function: `MetadataArgs<typeof load>`. */
export type MetadataArgs<L extends AnyLoad = () => undefined> = PageProps<L>;

export type RenderMode = "static" | "incremental" | "dynamic";

export interface CachePolicy {
  /** Seconds a page stays fresh. */
  maxAge: number;
  /** Seconds after that during which visitors get the old page while a new one is made. */
  staleWhileRevalidate?: number;
  /** Labels for `revalidateTag`. `"post:[slug]"` is filled in from the URL. */
  tags?: string[];
  /** Query parameters that change the page. Others are ignored. */
  query?: string[];
}

export type Middleware = (request: Request, next: (request?: Request) => Promise<Response>) => Response | Promise<Response>;

export interface FerroConfig {
  /** Your address, such as "https://example.com". Turns on the sitemap, robots.txt and canonical links. */
  site?: string;
  server?: {
    host?: string;
    port?: number;
    /** Milliseconds to let running requests finish when stopping. */
    shutdownTimeout?: number;
    /** Largest request body, for example "1MB". */
    bodyLimit?: number | string;
    maxConnections?: number;
    /** Trust X-Forwarded-* headers. Only turn on behind your own proxy. */
    trustProxy?: boolean;
    /** Only answer for these host names. */
    allowedHosts?: string[];
    /** Serve Prometheus metrics at /_ferro/metrics. */
    metrics?: boolean;
    /**
     * Speak HTTPS and HTTP/2 directly, with your own certificate files. Paths start at the project folder.
     * New files are used within seconds, without a restart. Used by `start`; `dev` stays on HTTP.
     */
    https?: {
      cert: string;
      key: string;
      /** Usually 80: visitors who arrive there are sent to HTTPS. */
      redirectPort?: number;
    };
  };
  runtime?: {
    /** Node.js processes to run. "auto" is one per CPU core. */
    workers?: "auto" | number;
    /** Requests one worker handles at a time. */
    concurrency?: number;
    requestTimeout?: number;
    maxPendingRequests?: number;
    maxMemoryPerWorker?: number | string;
    hangTimeout?: number;
  };
  cache?: { maxSize?: number | string };
  /** Quality of converted pictures, 1 to 100. The default, 92, looks the same as the original to most people. */
  images?: {
    quality?: number;
    /** Also make AVIF copies, which are about half as large as WebP. On by default. */
    avif?: boolean;
    /** Websites whose pictures <Image optimize> may fetch and convert, such as "images.example.com". */
    remote?: string[];
    /** Convert the pictures on static pages during the build, for up to a minute. On by default. */
    prepare?: boolean;
  };
  security?: {
    /** Block form posts from other websites. On by default. */
    csrf?: boolean;
    allowedOrigins?: string[];
    headers?: Record<string, string>;
    /**
     * Sends a strict Content-Security-Policy, which stops code that somebody smuggled into a page.
     * Use an object to allow more, such as `{ "connect-src": ["https://api.example.com"] }`. Off by default.
     */
    csp?: boolean | Partial<Record<PolicyDirective, string[]>>;
    rateLimit?: { windowMs: number; max: number };
  };
  /**
   * What runs interactive components in the browser. "preact" is much smaller than React and works
   * with most React code. The default is "react". Used by `build`; `dev` always uses React.
   */
  browser?: "react" | "preact";
  navigation?: {
    /**
     * Change pages without loading them from the start, so that components in shared layouts keep
     * running. Adds about 2 KB of JavaScript to every page. Off by default.
     */
    client?: boolean;
    /** Load linked pages just before they are clicked. On by default. */
    prefetch?: boolean;
    /** Fade between pages in browsers that support it. */
    viewTransitions?: boolean;
  };
  /** The build fails when a page sends more JavaScript than this (gzip). */
  performance?: { maxClientJS?: number | string };
  compression?: boolean;
  redirects?: { source: string; destination: string; permanent?: boolean }[];
  /** Extra Vite settings, such as plugins. */
  vite?: UserConfig;
}

type PolicyDirective =
  | "script-src" | "default-src" | "style-src" | "img-src" | "font-src" | "media-src" | "connect-src" | "frame-src"
  | "worker-src" | "manifest-src" | "object-src" | "base-uri" | "form-action" | "frame-ancestors";

export function defineConfig(config: FerroConfig): FerroConfig;
export function defineMiddleware(middleware: Middleware): Middleware;
/** The secret for `<script nonce={useNonce()}>` when `security.csp` is on. Only outside "use client" components. */
export function useNonce(): string | undefined;
export function notFound(): never;
export function redirect(location: string, status?: 301 | 302 | 303 | 307 | 308): never;
export function getCookies(request: Request): Record<string, string | undefined>;
/**
 * Remembers what a function returns, for all visitors. Results travel as JSON, so a Date comes back as text.
 *
 *     const getPosts = cacheData("posts", () => db.posts(), { maxAge: 60, tags: ["posts"] });
 */
export function cacheData<Args extends unknown[], T>(
  /** Unique in your app. */
  name: string,
  fn: (...args: Args) => Promise<T> | T,
  options: {
    /** Seconds a result stays fresh. */
    maxAge: number;
    /** Seconds after that during which the old result is used while a new one is fetched. */
    staleWhileRevalidate?: number;
    /** Labels for `revalidateTag`. */
    tags?: string[] | ((...args: Args) => string[]);
  },
): (...args: Args) => Promise<T>;
/** The visitor's request. Only inside a "use server" function. */
export function getRequest(): Request;
/** Sets a cookie. Only inside a "use server" function. */
export function setCookie(
  name: string,
  value: string,
  options?: {
    /** Seconds until it expires. 0 removes it. Without this, it lasts until the browser closes. */
    maxAge?: number;
    path?: string;
    domain?: string;
    /** Hide it from scripts. On by default. */
    httpOnly?: boolean;
    /** Only send it over https. On by default on https pages. */
    secure?: boolean;
    sameSite?: "Lax" | "Strict" | "None";
  },
): void;

/** One visitor's connection. */
export interface Socket {
  /** Yours to use, for example to remember who this is. */
  data: Record<string, any>;
  send(data: string | ArrayBuffer | ArrayBufferView): void;
  close(): void;
  /** Receive everything sent with `publish(topic, ...)`. */
  subscribe(topic: string): void;
  unsubscribe(topic: string): void;
}
export interface SocketHandler {
  /** Runs before the visitor is connected. Return a Response, such as status 401, to refuse. */
  open?(socket: Socket, info: { request: Request; params: Record<string, string | string[]> }): unknown;
  message?(socket: Socket, data: string | Uint8Array): unknown;
  close?(socket: Socket): unknown;
}
export function defineSocket(handler: SocketHandler): SocketHandler;
/** Sends a message to every open WebSocket that subscribed to this topic. */
export function publish(topic: string, data: string | ArrayBuffer | ArrayBufferView): void;
export function revalidateTag(...tags: string[]): Promise<void>;
export function revalidatePath(...paths: string[]): Promise<void>;

export const Link: ComponentType<AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; prefetch?: boolean }>;
export const Image: ComponentType<
  ImgHTMLAttributes<HTMLImageElement> & { src: string; alt: string; width: number; height: number;
    /** Load at once. For the main picture at the top of a page. */
    priority?: boolean;
    /** Set to false to send the original file. Set to true for pictures from hosts in `images.remote`. */
    optimize?: boolean }
>;
export function Await<T>(props: { promise: Promise<T>; fallback?: ReactNode; children: (value: T) => ReactNode }): ReactNode;

declare module "react" {
  namespace JSX {
    interface IntrinsicAttributes {
      /** Start as soon as the page loads. This is the default for "use client" components. */
      "client:load"?: boolean;
      /** Start when the browser has nothing else to do. */
      "client:idle"?: boolean;
      /** Start when scrolled into view. */
      "client:visible"?: boolean;
      /** Start when a media query matches, for example "(max-width: 768px)". */
      "client:media"?: string;
      /** Never render on the server. */
      "client:only"?: boolean;
    }
  }
}
