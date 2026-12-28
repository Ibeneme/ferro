# Getting started

FerroJS lets you build websites with React. You write normal React in TypeScript or JavaScript. A server written in Rust sends your pages to visitors. You never need to write or install Rust.

## What you need

- **Node.js 22.12 or newer.** Get it from [nodejs.org](https://nodejs.org). Check your version with `node --version`.
- **A code editor**, such as [VS Code](https://code.visualstudio.com).
- **A little React.** If you know what a component is, you are ready. If not, do the [React quick start](https://react.dev/learn) first.

## Create your app

Open a terminal and run:

```bash
npx https://github.com/Ibeneme/ferro/releases/download/v0.4.0/create-ferrojs-0.4.0.tgz my-app
```

Add `--supabase` or `--firebase` at the end to start with one of them set up.

npm asks for permission to run the package. Press Enter. This makes a folder called `my-app`. Tailwind CSS is already set up in it.

> The packages are not on the npm registry yet, which is why the command has a long address.

Go into the folder and install what the app needs:

```bash
cd my-app
npm install
```

Start it:

```bash
npm run dev
```

Open <http://localhost:3000>. You should see "Your app is running."

## Change something

1. Open `app/page.tsx` in your editor.
2. Change `Your app is running.` to anything you like.
3. Save the file.

The browser updates by itself. Press Ctrl+C in the terminal when you want to stop.

## Add a page

Make a folder called `hello` inside `app`. Inside it, make a file called `page.tsx`:

```tsx
// app/hello/page.tsx
export default function HelloPage() {
  return <h1 className="text-4xl font-bold">Hello!</h1>;
}
```

Open <http://localhost:3000/hello>. The folder name became the address.

## The four commands

| Command | When to use it |
|---|---|
| `npm run dev` | While you work. Pages update when you save. |
| `npm run check` | To find type mistakes. |
| `npm run build` | Before going online. Prepares fast, final files. |
| `npm start` | Runs what `build` made, using the Rust server. |

`npm run dev` does not use the Rust server and does not cache anything. To see how your app really performs, run `npm run build` and then `npm start`.

Next: [Folders](folders.md)
