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
  security?: {
    /** Block form posts from other websites. On by default. */
    csrf?: boolean;
    allowedOrigins?: string[];
    headers?: Record<string, string>;
    rateLimit?: { windowMs: number; max: number };
  };
  navigation?: {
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

export function defineConfig(config: FerroConfig): FerroConfig;
export function defineMiddleware(middleware: Middleware): Middleware;
export function notFound(): never;
export function redirect(location: string, status?: 301 | 302 | 303 | 307 | 308): never;
export function getCookies(request: Request): Record<string, string | undefined>;
export function revalidateTag(...tags: string[]): Promise<void>;
export function revalidatePath(...paths: string[]): Promise<void>;

export const Link: ComponentType<AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; prefetch?: boolean }>;
export const Image: ComponentType<
  ImgHTMLAttributes<HTMLImageElement> & { src: string; alt: string; width: number; height: number; priority?: boolean }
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
