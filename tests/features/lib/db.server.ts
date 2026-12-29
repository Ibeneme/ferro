import { cacheData } from "ferrojs";
import { appendFileSync, existsSync, readFileSync } from "node:fs";

export const SECRET = "never-in-the-browser";
/** Counts in a file, because each worker and each machine is its own process. */
const count = () => {
  const file = process.env.COUNT_FILE!;
  appendFileSync(file, "x");
  return readFileSync(file).length;
};
export const getStory = cacheData("story", async (id: string) => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  if (id === "broken") throw new Error("database is down");
  return { id, version: count(), at: new Date(0) };
}, { maxAge: 60, tags: (id) => [`story:${id}`, "stories"] });
export const getOld = cacheData("old", () => ({ version: count() }), { maxAge: 0, staleWhileRevalidate: 60 });
export const notes = () => (existsSync(process.env.NOTES_FILE!) ? readFileSync(process.env.NOTES_FILE!, "utf8") : "");
export const saveNote = (text: string) => appendFileSync(process.env.NOTES_FILE!, `[${text}]`);
