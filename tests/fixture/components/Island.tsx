"use client";
import { useEffect, useId, useState, type ReactNode } from "react";
import styles from "./Island.module.css";

export function Counter({ name, start = 0 }: { name: string; start?: number }) {
  const id = useId();
  const [count, setCount] = useState(start);
  return <button id={id} data-testid={name} className={styles.counter} onClick={() => setCount(count + 1)}>{name} {count}</button>;
}

export function Panel({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <section>
      <button data-testid="toggle" onClick={() => setOpen(!open)}>Toggle</button>
      {open && <div data-testid="panel">{children}</div>}
      <Counter name="nested" />
    </section>
  );
}

export function Frame({ children }: { children: ReactNode }) {
  const [n, setN] = useState(0);
  return <div data-testid="frame"><button data-testid="frame-button" onClick={() => setN(n + 1)}>frame {n}</button>{children}</div>;
}

export function OnlyBrowser() {
  const [width] = useState(() => window.innerWidth);
  return <p data-testid="only">width {width}</p>;
}

export default function Env() {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return <p data-testid="env">{import.meta.env.FERRO_PUBLIC_NAME} {String(ready)}</p>;
}
