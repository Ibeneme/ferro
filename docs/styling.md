# Styling

All of these work together. Use what you like.

## Tailwind CSS

It is set up in every new app. There is nothing to install or configure. Write classes and save:

```tsx
// app/styled/page.tsx
export default function StyledPage() {
  return (
    <button className="rounded-lg bg-stone-900 px-4 py-2 text-white hover:bg-accent sm:px-8">
      Save
    </button>
  );
}
```

Add your own colours and fonts in `app/global.css`:

```css
@import "tailwindcss";

@theme {
  --color-brand: #0f766e;
}
```

`bg-brand`, `text-brand` and `border-brand` now exist. The [Tailwind docs](https://tailwindcss.com/docs) list every class.

Write class names in full. Tailwind reads your files as text, so it cannot see names you build from pieces:

```tsx
<p className={`text-${color}-600`} />                    // Does not work
<p className={error ? "text-red-600" : "text-green-600"} />  // Works
```

## Normal CSS files

Import a CSS file where you need it:

```tsx
import "./about.css";
```

Styles for the whole site belong in `app/global.css`, which the layout imports. A page loads only the CSS that its own files import. Stylesheets up to 20 KB are put inside the HTML, so the browser shows the page without waiting for another download.

## CSS Modules

Two files can both have a `.title` class without a clash when the file name ends in `.module.css`:

```css
/* components/Price.module.css */
.price {
  font-size: 2rem;
}
```

```tsx
// components/Price.tsx
import styles from "./Price.module.css";

export const Price = ({ amount }: { amount: number }) => <p className={styles.price}>${amount}</p>;
```

## Inline styles

```tsx
<div style={{ width: `${percent}%` }} />
```

Good for values that change while the page runs.

## Sass

```bash
npm install --save-dev sass
```

Then import `.scss` files, or `.module.scss` for modules.

## Styled-components, Emotion and similar

These create styles while the page runs, and FerroJS does not collect them on the server. They work only inside `client:only` components. Prefer the options above.

## Fonts

Put the font file in `public/fonts` and add this to `global.css`:

```css
@font-face {
  font-family: "Inter";
  src: url("/fonts/inter.woff2") format("woff2");
  font-display: swap;
}
```

## Remove Tailwind

1. Delete `@import "tailwindcss";` and the `@theme` block from `app/global.css`.
2. Delete the `tailwindcss()` plugin and its import from `ferrojs.config.ts`.
3. Run `npm uninstall tailwindcss @tailwindcss/vite`.

Next: [Loading data](data.md)
