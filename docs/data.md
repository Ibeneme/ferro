# Data, APIs, Firebase and Supabase

Your app talks **directly** to your API, Firebase, Supabase or any other service. You do not write API routes. There are three places to do it:

| Where | Use it for | How |
|---|---|---|
| On the server, before the page is shown | Things visitors and Google should see at once | `load` |
| In the browser, after the page is shown | Clicks, forms, live changes, logged-in users | a `"use client"` component |
| On the server, after a click or a form | Saving things, logins, secret keys | a `"use server"` function |

## On the server: `load`

Export a function called `load`. What it returns arrives as `data`:

```tsx
// app/users/page.tsx
import type { LoadArgs, Metadata, PageProps } from "ferrojs";

export const metadata: Metadata = { title: "Users", description: "Everyone who works here." };

interface User {
  id: number;
  name: string;
}

export async function load({ signal }: LoadArgs) {
  const response = await fetch("https://jsonplaceholder.typicode.com/users", { signal });
  if (!response.ok) throw new Error(`The users API answered ${response.status}`);
  return { users: (await response.json()) as User[] };
}

export default function UsersPage({ data }: PageProps<typeof load>) {
  return (
    <>
      <h1>Users</h1>
      <ul>
        {data.users.map((user) => (
          <li key={user.id}>{user.name}</li>
        ))}
      </ul>
    </>
  );
}
```

`load` receives:

- `params`: the changing parts of the address
- `request`: a standard [Request](https://developer.mozilla.org/docs/Web/API/Request) with the address, headers and cookies
- `signal`: pass it to `fetch`, and the work stops if the visitor leaves

Layouts can have `load` too. All of them run at the same time.

A page with `load` runs for every visitor. If its content is the same for everyone, make it much faster with one line: see [Speed and caching](caching.md).

## In the browser: call the API yourself

```tsx
// components/UserSearch.tsx
"use client";

import { useState, type FormEvent } from "react";

export function UserSearch() {
  const [names, setNames] = useState<string[]>([]);
  const [error, setError] = useState("");

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const name = new FormData(event.currentTarget).get("name");
    try {
      const response = await fetch(`https://jsonplaceholder.typicode.com/users?username=${encodeURIComponent(String(name))}`);
      if (!response.ok) throw new Error(`Status ${response.status}`);
      const users: { name: string }[] = await response.json();
      setNames(users.map((user) => user.name));
    } catch {
      setError("The search did not work. Please try again.");
    }
  }

  return (
    <form onSubmit={search}>
      <label>
        Username <input name="name" required />
      </label>
      <button>Search</button>
      <p role="alert">{error}</p>
      <ul>
        {names.map((name) => (
          <li key={name}>{name}</li>
        ))}
      </ul>
    </form>
  );
}
```

The API must allow calls from your website. This is called CORS, and it is a setting of the API. If the API cannot do that, call it in `load` instead, where CORS does not apply.

## On the server, after a click: server functions

Put `"use server"` on the first line of a file. Its functions always run on the server, but you can use them anywhere:

```ts
// lib/guestbook.ts
"use server";

import { revalidatePath } from "ferrojs";

const names: string[] = []; // Use your database here.

export async function sign(form: FormData) {
  const name = String(form.get("name") ?? "").trim();
  if (!name || name.length > 50) return;
  names.push(name);
  await revalidatePath("/guestbook");
}

export async function countNames() {
  return names.length;
}
```

**In a form.** This works even before any JavaScript has loaded. Afterwards the page is shown again:

```tsx
// app/guestbook/page.tsx
import { countNames, sign } from "@/lib/guestbook";
import { GuestCount } from "@/components/GuestCount";

export const render = "dynamic";
export const load = async () => ({ count: await countNames() });

export default function GuestbookPage({ data }: { data: { count: number } }) {
  return (
    <form action={sign}>
      <label>
        Your name <input name="name" required maxLength={50} />
      </label>
      <button>Sign</button>
      <p>{data.count} people signed.</p>
      <GuestCount />
    </form>
  );
}
```

**From a button**, like a normal function:

```tsx
// components/GuestCount.tsx
"use client";

import { useState } from "react";
import { countNames } from "@/lib/guestbook";

export function GuestCount() {
  const [count, setCount] = useState<number>();
  return (
    <button type="button" onClick={async () => setCount(await countNames())}>
      {count === undefined ? "Count again" : `${count} now`}
    </button>
  );
}
```

React's `useActionState` works too.

### Keep server functions safe

**Every function in a `"use server"` file is a public address.** Anyone can call it with any values, not only through your page. So each function must check, by itself:

- **who is calling.** Middleware does not run for server functions.
- **the values.** TypeScript does not check what a stranger sends.

```ts
// lib/account.ts
"use server";

import { getCookies, getRequest, redirect, setCookie } from "ferrojs";

const sessions = new Map<string, string>(); // Use your database here.

export async function changeName(name: string) {
  const user = sessions.get(getCookies(getRequest()).session ?? "");
  if (!user) redirect("/");
  if (typeof name !== "string" || name.length > 50) return { error: "Please use a shorter name." };
  return { saved: `${user} is now ${name}` };
}

export async function signOut() {
  sessions.delete(getCookies(getRequest()).session ?? "");
  setCookie("session", "", { maxAge: 0 });
  redirect("/");
}
```

Good to know:

- Other websites cannot call them from a visitor's browser.
- When a function fails, the visitor sees only an error number. The details are in your log. To show a message, `return` it.
- Values travel as plain data: text, numbers, lists and objects. Send files in a `FormData`. The limit is `server.bodyLimit`, 1 MB at first.

## In the browser: with a state library

Any React state library works. [Zustand](https://zustand.docs.pmnd.rs) is small. Interactive components that import the same store share its data, even in different places on the page:

```bash
npm install zustand
```

```ts
// lib/cart.ts
import { create } from "zustand";

interface Cart {
  items: string[];
  add: (item: string) => void;
}

export const useCart = create<Cart>((set) => ({
  items: [],
  add: (item) => set((cart) => ({ items: [...cart.items, item] })),
}));
```

```tsx
// components/CartButtons.tsx
"use client";

import { useCart } from "@/lib/cart";

export function AddToCart({ item }: { item: string }) {
  const add = useCart((cart) => cart.add);
  return <button onClick={() => add(item)}>Add {item}</button>;
}

export function CartCount() {
  const count = useCart((cart) => cart.items.length);
  return <p>{count} in your cart</p>;
}
```

The store lives as long as the page is not fully loaded again. With [`navigation.client`](pages-and-links.md#keep-things-running-between-pages), which the starter app uses, links keep it. To keep it after a reload too, use Zustand's [persist](https://zustand.docs.pmnd.rs/integrations/persisting-store-data).

**Use stores only in `"use client"` components.** On the server, one store would be shared by all visitors.

[TanStack Query](https://tanstack.com/query) loads, keeps and refreshes API data. Put its provider in the same interactive component that uses it:

```tsx
// components/Todos.tsx
"use client";

import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { useState } from "react";

function List() {
  const { data, error, isPending } = useQuery({
    queryKey: ["todos"],
    queryFn: async () => {
      const response = await fetch("https://jsonplaceholder.typicode.com/todos?_limit=5");
      if (!response.ok) throw new Error(`Status ${response.status}`);
      return (await response.json()) as { id: number; title: string }[];
    },
  });
  if (isPending) return <p>Loading...</p>;
  if (error) return <p role="alert">Could not load the list.</p>;
  return (
    <ul>
      {data.map((todo) => (
        <li key={todo.id}>{todo.title}</li>
      ))}
    </ul>
  );
}

export function Todos() {
  const [client] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <List />
    </QueryClientProvider>
  );
}
```

## Supabase

Start a new app with Supabase ready to use:

```bash
npx https://github.com/Ibeneme/ferro/releases/download/v0.4.0/create-ferrojs-0.4.0.tgz my-app --supabase
```

Open `/notes` in your app. It shows the steps: create a project, run `notes.sql`, and copy two values into `.env`.

To add it to an app you already have, run `npm install @supabase/supabase-js` and create:

```ts
import { createClient } from "@supabase/supabase-js";

export const supabase = createClient(
  import.meta.env.FERRO_PUBLIC_SUPABASE_URL,
  import.meta.env.FERRO_PUBLIC_SUPABASE_KEY,
);
```

The same file works in `load` and in the browser. Logins, live updates and file storage work in the browser as the [Supabase docs](https://supabase.com/docs/reference/javascript) describe.

## Firebase

```bash
npx https://github.com/Ibeneme/ferro/releases/download/v0.4.0/create-ferrojs-0.4.0.tgz my-app --firebase
```

Open `/notes` and follow the steps there.

To add it to an app you already have, run `npm install firebase` and create:

```ts
import { getApps, initializeApp } from "firebase/app";
import { getFirestore } from "firebase/firestore/lite";

const app = getApps()[0] ?? initializeApp({
  apiKey: import.meta.env.FERRO_PUBLIC_FIREBASE_API_KEY,
  projectId: import.meta.env.FERRO_PUBLIC_FIREBASE_PROJECT_ID,
  appId: import.meta.env.FERRO_PUBLIC_FIREBASE_APP_ID,
});

export const db = getFirestore(app);
```

`firestore/lite` reads and writes. For live updates use `firebase/firestore`, which is larger. Use `firebase/auth` for logins in the browser.

## Keep your data safe

- **Keys in the browser are public.** That is normal for the Supabase publishable key and the Firebase config. Your **rules** protect the data: Row Level Security in Supabase, Security Rules in Firebase. Without rules, anyone can read or delete everything.
- **Never** put a Supabase `secret` or `service_role` key, a Firebase service account, or a paid API key (Stripe, OpenAI) in a name that starts with `FERRO_PUBLIC_`.
- The notes example lets anyone add a note, so that you can try it at once. Its rules file says what to change before you go online.
- **A login in the browser is not known to `load`.** Supabase and Firebase keep it in the browser. Load private data in a `"use client"` component, where the login is known.

## Secret keys

Put them in `.env`, which is never sent to GitHub:

```text
STRIPE_KEY=sk_...
FERRO_PUBLIC_API_URL=https://api.example.com
```

| Name | Where you can read it |
|---|---|
| `STRIPE_KEY` | Server only, with `process.env.STRIPE_KEY` in `load` |
| `FERRO_PUBLIC_...` | Everywhere, with `import.meta.env.FERRO_PUBLIC_API_URL`. **Everyone can see it.** |

The build stops if an interactive component reads `process.env`. Name files with secret code `something.server.ts`; the build stops if one is about to be sent to the browser. Public values are fixed when you run `build`; others are read when the server starts.

To **do** something with a secret key, such as taking a payment, use a server function.

## Show the page before slow data is ready

Return a promise without `await`, and give it to `Await`:

```tsx
// app/report/page.tsx
import { Await, type PageProps } from "ferrojs";

const slowReport = () => new Promise<string>((done) => setTimeout(done, 2000, "Sales went up"));

export async function load() {
  return { report: slowReport() };
}

export default function ReportPage({ data }: PageProps<typeof load>) {
  return (
    <>
      <h1>Report</h1>
      <Await promise={data.report} fallback={<p>Working on it...</p>}>
        {(report) => <p>{report}</p>}
      </Await>
    </>
  );
}
```

Visitors see the heading at once, and the report when it is ready.

## Something was not found

```tsx
// app/orders/[id]/page.tsx
import { notFound, type LoadArgs, type PageProps } from "ferrojs";

const orders = new Map([["1", { total: 25 }]]);

export async function load({ params }: LoadArgs<"/orders/[id]">) {
  const order = orders.get(params.id);
  if (!order) notFound();
  return { order };
}

export default function OrderPage({ data }: PageProps<typeof load>) {
  return <p>Total: ${data.order.total}</p>;
}
```

## Protect a folder with middleware

`middleware.ts` runs on the server before every page in its folder and in deeper folders:

```ts
// app/members/middleware.ts
import { defineMiddleware, getCookies, redirect } from "ferrojs";

export default defineMiddleware(async (request, next) => {
  const { session } = getCookies(request);
  // Look the session up in your login service here. A cookie alone proves nothing.
  if (!session) redirect("/");
  return next();
});
```

```tsx
// app/members/page.tsx
export default function MembersPage() {
  return <h1>Members only</h1>;
}
```

This needs a login service that uses cookies. With Supabase or Firebase logins in the browser, protect the **data** with rules instead.

Next: [Chat and live updates](live-updates.md)
