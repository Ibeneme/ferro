// Browser side of "use server" files: each function becomes a request to the server.
export const callAction = (id) => async (...args) => {
  const body = new FormData();
  const forms = [];
  const plain = args.map((arg, i) => (arg instanceof FormData ? (forms.push(i), null) : arg));
  body.append("args", JSON.stringify(plain));
  body.append("forms", JSON.stringify(forms));
  for (const i of forms) for (const [key, value] of args[i]) body.append(`${i}:${key}`, value);

  const response = await fetch(`/_ferro/action/${id}`, { method: "POST", headers: { "x-ferro-action": "1" }, body });
  const isJson = response.headers.get("content-type")?.includes("json");
  const answer = isJson ? await response.json() : { error: `The server answered with status ${response.status}.` };
  if (answer.redirect) {
    const target = new URL(answer.redirect, location.href);
    if (!/^https?:$/.test(target.protocol)) throw new Error(`Cannot go to ${target.protocol}`);
    location.assign(target);
    // The page is going away, so the caller must not continue.
    return new Promise(() => {});
  }
  if (!response.ok) throw new Error(answer.error);
  return answer.value;
};
