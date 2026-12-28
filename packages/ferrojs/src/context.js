import { createContext } from "react";

/** Set once per page render on the server; null in the browser. */
export const RenderContext = createContext(null);
/** The layout file being rendered, so that the browser knows which components to keep. Null in pages. */
export const InsideLayout = createContext(null);
/** True while rendering the inside of a "use client" component. */
export const InsideIsland = createContext(false);
