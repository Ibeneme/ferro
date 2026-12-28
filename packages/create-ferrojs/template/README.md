# My app

Built with [FerroJS](https://github.com/Ibeneme/ferro).

| Command | What it does |
|---|---|
| `npm run dev` | Starts the app for development at http://localhost:3000 |
| `npm run check` | Checks your TypeScript |
| `npm run build` | Prepares the app for real visitors |
| `npm start` | Runs the built app with the Rust server |

Before you go online, put your real address in `site` in `ferrojs.config.ts`.

## Folders

```text
app/              Pages. Each folder is part of the address.
  layout.tsx      Wraps every page
  page.tsx        The home page
  global.css      Tailwind and site-wide styles
  about/page.tsx  /about
  blog/[slug]/    /blog/anything
components/       Pieces you reuse on many pages
  ui/             Small ones, such as buttons and cards
lib/              Data and helper functions
public/           Images and files, served as they are
```
