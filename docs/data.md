# Loading data

## Show data on a page

Export a function called `load`. It runs on the server before the page is shown. What it returns arrives as `data`:

```tsx
// app/users/page.tsx
import type { LoadArgs, PageProps } from "ferrojs";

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
    <ul>
      {data.users.map((user) => (
        <li key={user.id}>{user.name}</li>
      ))}
    </ul>
  );
}
```

`load` receives:

- `params`: the changing parts of the address
- `request`: a standard [Request](https://developer.mozilla.org/docs/Web/API/Request) with the address, headers and cookies
- `signal`: pass it to `fetch`, and the work stops if the visitor leaves

Layouts can have `load` too. All of them run at the same time.

A page with `load` runs for every visitor. If its content is the same for everyone, make it much faster with one line: see [Speed and caching](caching.md).

## Use a database

Any npm package works. Put the code in a file ending in `.server.ts`. The build then stops if that file is ever about to be sent to the browser.

```ts
import postgres from "postgres";

export const sql = postgres(process.env.DATABASE_URL!);
```

Each worker process opens its own connections. With 8 workers and a pool of 10, that is up to 80, so keep the pool small.

## Passwords and keys

Put them in a file called `.env`, which is never sent to GitHub:

```text
DATABASE_URL=postgres://...
FERRO_PUBLIC_SITE_NAME=My app
```

| Name | Where you can read it |
|---|---|
| `DATABASE_URL` | Server only, with `process.env.DATABASE_URL` |
| `FERRO_PUBLIC_...` | Everywhere, with `import.meta.env.FERRO_PUBLIC_SITE_NAME`. **Everyone can see it.** |

The build stops if an interactive component reads `process.env`. Public values are fixed when you run `build`; others are read when the server starts.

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

## API routes

A `route.ts` file returns data instead of a page. Export a function for each HTTP method:

```ts
// app/api/notes/route.ts
const notes: string[] = [];

export function GET() {
  return Response.json(notes);
}

export async function POST(request: Request) {
  const body = await request.json();
  if (typeof body?.text !== "string" || body.text.length > 500) {
    return Response.json({ error: "text is required, up to 500 characters" }, { status: 400 });
  }
  notes.push(body.text);
  return Response.json({ ok: true }, { status: 201 });
}
```

The list above is only for learning. Each worker has its own memory and forgets it when it restarts. Use a database for anything real.

A folder can hold `page.tsx` or `route.ts`, not both.

## Forms

A normal HTML form works without any JavaScript. Send it to an API route and redirect afterwards. The starter app's contact page shows this: `app/contact/page.tsx` and `app/api/contact/route.ts`.

Forms posted from other websites are blocked for you. That protects visitors who are logged in. In `npm run dev` this check is off.

**Always check what arrives.** The `required` in your HTML is only a convenience; anyone can send anything.

## Cookies and logins

Read cookies with `getCookies(request)`. Set them with a header:

```ts
// app/api/login/route.ts
import { randomUUID } from "node:crypto";

export async function POST(request: Request) {
  const form = await request.formData();
  // Check the email and password against your database here.
  if (!form.get("email")) return new Response("Email is required", { status: 400 });

  const session = randomUUID(); // Save this in your database next to the user.
  return new Response(null, {
    status: 303,
    headers: {
      location: "/members",
      "set-cookie": `session=${session}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=604800`,
    },
  });
}
```

To protect a whole folder, add `middleware.ts`:

```ts
// app/members/middleware.ts
import { defineMiddleware, getCookies, redirect } from "ferrojs";

export default defineMiddleware(async (request, next) => {
  const { session } = getCookies(request);
  // Look the session up in your database here. A cookie alone proves nothing.
  if (!session) redirect("/login");
  return next();
});
```

```tsx
// app/members/page.tsx
export default function MembersPage() {
  return <h1>Members only</h1>;
}
```

Middleware guards the pages in its folder and in deeper folders. **It does not guard API routes elsewhere**, so check the session there too. For real apps, use a login package that works with standard `Request` and `Response` objects instead of writing your own.

Next: [Deploying](deploying.md)
