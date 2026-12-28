import type { ReactNode } from "react";
import styles from "./Box.module.css";
export const Box = ({ children }: { children: ReactNode }) => <div data-testid="box" className={styles.box}>{children}</div>;
