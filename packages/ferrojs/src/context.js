import { createContext } from "react";

/** Set once per page render on the server; null in the browser. */
export const RenderContext = createContext(null);
/** True while rendering the inside of a "use client" component. */
export const InsideIsland = createContext(false);
