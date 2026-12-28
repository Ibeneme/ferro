// Server side of "use server" files: remembers their functions and runs them for visitors.
import { AsyncLocalStorage } from "node:async_hooks";
import { NotFoundError, RedirectError } from "./index.js";

export const ACTIONS = "/_ferro/action";
const actions = new Map();
const calls = new AsyncLocalStorage();
globalThis.__ferroCall = () => calls.getStore();

export const hasActions = () => actions.size > 0;

/** Marks a function as callable from the browser. */
export function action(fn, id, file, name) {
  if (typeof fn !== "function") {
    throw new Error(`${file} starts with "use server", so it can only export functions, but "${name}" is not one.`);
  }
  actions.set(id, fn);
  // React asks for this when it writes <form action={fn}>, so the form works before any JavaScript runs.
  fn.$$FORM_ACTION = () => ({ name: null, action: `${ACTIONS}/${id}`, encType: "multipart/form-data", method: "POST", target: null, data: null });
  return fn;
}

/** The reverse of action-client.js. */
function readArguments(form) {
  const args = JSON.parse(form.get("args"));
  const forms = JSON.parse(form.get("forms"));
  if (!Array.isArray(args) || !Array.isArray(forms)) throw new Error("not a list");
  for (const i of forms) args[i] = new FormData();
  for (const [key, value] of form) {
    const [, i, name] = /^(\d+):([^]*)$/.exec(key) ?? [];
    if (i !== undefined && forms.includes(Number(i))) args[i].append(name, value);
  }
  return args;
}

export async function runAction(request, requestId, dev) {
  const fn = actions.get(new URL(request.url).pathname.slice(ACTIONS.length + 1));
  const fromScript = request.headers.has("x-ferro-action");
  const call = { request, cookies: [] };
  const answer = (status, json, location) => ({
    status: location && !fromScript ? 303 : status,
    headers: [
      ["cache-control", "no-store"],
      ...call.cookies.map((cookie) => ["set-cookie", cookie]),
      ...(location && !fromScript ? [["location", location]] : [["content-type", fromScript ? "application/json" : "text/plain; charset=utf-8"]]),
    ],
    body: fromScript ? JSON.stringify(json) : location ? "" : json.error,
  });
  if (!fn) return answer(404, { error: "This page is out of date. Reload it and try again." });
  let args;
  try {
    const form = await request.formData();
    args = fromScript ? readArguments(form) : [form];
  } catch {
    return answer(400, { error: "The form could not be read." });
  }
  try {
    const value = await calls.run(call, () => fn(...args));
    // Without JavaScript, show the page the form was on again.
    const from = URL.parse(request.headers.get("referer") ?? "");
    return answer(200, { value }, fromScript ? undefined : from?.host === new URL(request.url).host ? from.href : "/");
  } catch (error) {
    if (error instanceof RedirectError) return answer(200, { redirect: error.location }, error.location);
    if (error instanceof NotFoundError) return answer(404, { error: "Not found" });
    console.error(`[${requestId}] ${fn.name}:`, error);
    return answer(500, { error: dev ? String(error?.message ?? error) : `Something went wrong (${requestId})` });
  }
}
