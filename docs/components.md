# Components

Components are the same as in any React project: functions that return JSX, in `.tsx`, `.jsx`, `.ts` or `.js` files.

```tsx
// components/Greeting.tsx
export function Greeting({ name }: { name: string }) {
  return <p>Hello, {name}!</p>;
}
```

```tsx
// app/greeting/page.tsx
import { Greeting } from "@/components/Greeting";

export default function GreetingPage() {
  return <Greeting name="Ada" />;
}
```

There is one new idea to learn.

## Two kinds of component

**Normal components run on the server.** Visitors get finished HTML. No JavaScript is sent, so the page is light. But nothing can react to a click.

**Interactive components also run in the browser.** Put `"use client"` on the first line. Now `useState`, `useEffect` and `onClick` work.

```tsx
// components/LikeButton.tsx
"use client";

import { useState } from "react";

export function LikeButton({ start }: { start: number }) {
  const [likes, setLikes] = useState(start);
  return <button onClick={() => setLikes(likes + 1)}>{likes} likes</button>;
}
```

Use it like any other component:

```tsx
// app/likes/page.tsx
import { LikeButton } from "@/components/LikeButton";

export default function LikesPage() {
  return (
    <article>
      <h1>A long article</h1>
      <p>This text sends no JavaScript.</p>
      <LikeButton start={3} />
    </article>
  );
}
```

Only `LikeButton` is sent to the browser, together with React itself. A page without any interactive component sends no JavaScript at all.

**Which one do I need?** Start without `"use client"`. Add it when you need one of these:

| You use | Needs `"use client"` |
|---|---|
| `useState`, `useEffect`, `useRef` | Yes |
| `onClick`, `onChange` | Yes |
| `window`, `localStorage` | Yes |
| Text, pictures, links | No |
| A normal `<form action="...">` that another service receives | No |

Forget it, and `npm run dev` prints a hint naming the file.

**Keep interactive components small.** Make the button interactive, not the whole page.

## Choose when it starts

| Write | It starts |
|---|---|
| `<Chart />` | As soon as the page loads |
| `<Chart client:idle />` | When the browser has nothing else to do |
| `<Chart client:visible />` | When it is scrolled into view |
| `<Menu client:media="(max-width: 768px)" />` | When the screen matches |
| `<Map client:only />` | As soon as the page loads, and it never runs on the server |

Use `client:visible` for things far down the page. Use `client:only` for packages that crash on the server because they need `window`.

## What you can pass to an interactive component

Props travel to the browser as text, so they must be plain data: text, numbers, `true`/`false`, `null`, lists and objects.

| Does not work | Do this |
|---|---|
| `onSave={() => ...}` from a page | Write the function inside the interactive component |
| `date={new Date()}` | `date={date.toISOString()}` |
| `icon={<Star />}` | Pass it as `children` |

**Everything you pass is visible to visitors.** Never pass a whole user record; pick the fields you need.

`children` can be anything, including server components:

```tsx
// components/Accordion.tsx
"use client";

import { useState, type ReactNode } from "react";

export function Accordion({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <section>
      <button aria-expanded={open} onClick={() => setOpen(!open)}>
        {title}
      </button>
      {open && children}
    </section>
  );
}
```

## Share state between interactive components

Each interactive component on a page is separate. React context does not cross from one to another. You can:

- put them inside one parent that has `"use client"`; inside it, context works normally
- or use a store such as Zustand, imported by both. See [the example](data.md#in-the-browser-with-a-state-library).

## Use packages from npm

Install and import them as usual. When a package has interactive components, wrap it in your own file:

```tsx
"use client";
export { DatePicker } from "some-date-package";
```

Then import `DatePicker` from your file, not from the package.

Next: [Styling](styling.md)
