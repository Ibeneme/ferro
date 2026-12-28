import type { ReactNode } from "react";
// A CSS Module: these class names cannot clash with any other file.
import styles from "./Card.module.css";

export function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className={styles.card}>
      <h2 className={styles.title}>{title}</h2>
      {children}
    </div>
  );
}
