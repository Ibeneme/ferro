"use client";
import { useId, useState } from "react";

export function Counter({ name, start = 0 }) {
  const [count, setCount] = useState(start);
  const id = useId();
  return <button id={id} data-testid={name} onClick={() => setCount(count + 1)}>{name} {count}</button>;
}

/** Stays while its props change. */
export function Where({ page }) {
  const [clicks, setClicks] = useState(0);
  return <button data-testid="where" onClick={() => setClicks(clicks + 1)}>{page} {clicks}</button>;
}

/** Wraps every page, as providers do, and can hide it. */
export function Frame({ children }) {
  const [open, setOpen] = useState(true);
  const [count, setCount] = useState(0);
  return (
    <section>
      <button data-testid="frame" onClick={() => setCount(count + 1)}>frame {count}</button>
      <button data-testid="toggle" onClick={() => setOpen(!open)}>toggle</button>
      {open && <div>{children}</div>}
    </section>
  );
}
