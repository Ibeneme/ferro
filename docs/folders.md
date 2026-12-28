# Folders

A new app looks like this:

```text
my-app/
├── app/                    Pages. The folders become addresses.
│   ├── layout.tsx          Wraps every page (menu, footer)
│   ├── page.tsx            Home page: /
│   ├── global.css          Tailwind and site-wide styles
│   ├── not-found.tsx       Shown when an address does not exist
│   ├── error.tsx           Shown when a page fails
│   ├── about/page.tsx      /about
│   ├── blog/page.tsx       /blog
│   ├── blog/[slug]/page.tsx   /blog/anything
│   └── api/hello/route.ts  /api/hello, returns data instead of a page
├── components/             Pieces used on several pages
│   ├── Header.tsx
│   ├── Counter.tsx
│   └── ui/                 Small pieces: buttons, cards
├── lib/                    Data and helper functions
├── public/                 Images and other files, served as they are
├── ferrojs.config.ts       Settings
├── tsconfig.json           TypeScript settings
└── package.json            Your commands and packages
```

Only `app` and `public` have special meaning. `components` and `lib` are a suggestion; name them as you like.

## Where do I put it?

| I want to add... | Put it in |
|---|---|
| A new page | `app/<address>/page.tsx` |
| Something used on many pages | `components/` |
| A button, input or card | `components/ui/` |
| Code that reads a database | `lib/`, in a file ending in `.server.ts` |
| A photo or logo | `public/` |
| Something on every page | `app/layout.tsx` |

## Special file names inside `app`

| File | What it does |
|---|---|
| `page.tsx` | A page people can visit |
| `layout.tsx` | Wraps the pages in its folder and in deeper folders |
| `route.ts` | An API endpoint |
| `loading.tsx` | Shown while a page waits for slow data |
| `error.tsx` | Shown when something fails |
| `not-found.tsx` | Shown for missing things |
| `middleware.ts` | Runs before the pages in its folder |

All other files in `app` are ignored, so you can keep a component next to the page that uses it. `.js`, `.jsx`, `.ts` and `.tsx` all work.

## Special folder names inside `app`

| Folder | Address | Use |
|---|---|---|
| `about` | `/about` | A fixed address |
| `[slug]` | `/anything` | One part that changes |
| `[...path]` | `/a`, `/a/b`, `/a/b/c` | Any number of parts |
| `[[...path]]` | The same, and also `/` | As above, but the part is optional |
| `(shop)` | Not in the address | Groups pages, for example to share a layout |
| `_drafts` | None | Private. Ignored completely. |

## The `@/` shortcut

`@/` means "the main folder of my app". These two lines do the same thing:

```ts
import { Header } from "../../../components/Header";
import { Header } from "@/components/Header";
```

Next: [Pages and links](pages-and-links.md)
