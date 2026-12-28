# Chat and live updates

A WebSocket keeps a connection open, so the server can send something the moment it happens. Good for chat, live scores and notifications.

## The server side

Add a file named `socket.ts` to a folder in `app`. The folder is the address:

```ts
// app/chat/[room]/socket.ts
import { defineSocket, publish } from "ferrojs";

export default defineSocket({
  open(socket, { params }) {
    socket.data.room = `chat:${params.room}`;
    socket.subscribe(socket.data.room);
  },
  message(socket, data) {
    if (typeof data !== "string" || data.length > 500) return;
    publish(socket.data.room, data);
  },
});
```

- `open` runs when someone connects, `message` for each message, and `close` when they leave.
- `socket.send("...")` sends to this visitor only.
- `socket.subscribe("name")` joins a group. `publish("name", "...")` sends to everyone in it.
- `socket.data` is yours, to remember things about this visitor.

`publish` works in [server functions](data.md#on-the-server-after-a-click-server-functions) too. So a form can save something and tell everyone at once.

## The browser side

This uses the browser's own `WebSocket`, and connects again when the connection is lost:

```tsx
// components/Chat.tsx
"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

export function Chat({ room }: { room: string }) {
  const [messages, setMessages] = useState<string[]>([]);
  const socket = useRef<WebSocket>(null);

  useEffect(() => {
    let stopped = false;
    let retry: ReturnType<typeof setTimeout>;
    function connect() {
      const address = `${location.origin.replace("http", "ws")}/chat/${encodeURIComponent(room)}`;
      const ws = new WebSocket(address);
      ws.onmessage = (event) => setMessages((old) => [...old.slice(-99), String(event.data)]);
      ws.onclose = () => {
        if (!stopped) retry = setTimeout(connect, 1000 + Math.random() * 2000);
      };
      socket.current = ws;
    }
    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      socket.current?.close();
    };
  }, [room]);

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (socket.current?.readyState !== WebSocket.OPEN) return;
    socket.current.send(String(new FormData(form).get("text")));
    form.reset();
  }

  return (
    <form onSubmit={send}>
      <ul aria-live="polite">
        {messages.map((message, i) => (
          <li key={i}>{message}</li>
        ))}
      </ul>
      <label>
        Message <input name="text" required maxLength={500} />
      </label>
      <button>Send</button>
    </form>
  );
}
```

```tsx
// app/chat/[room]/page.tsx
import type { LoadArgs, PageProps } from "ferrojs";
import { Chat } from "@/components/Chat";

export const load = ({ params }: LoadArgs<"/chat/[room]">) => ({ room: params.room });

export default function ChatPage({ data }: PageProps<typeof load>) {
  return <Chat room={data.room} />;
}
```

Open `/chat/friends` in two windows and write something.

## Only for some people

Return a `Response` from `open` to refuse. Middleware does not run for sockets, so check here:

```ts
// app/alerts/socket.ts
import { defineSocket, getCookies } from "ferrojs";

const sessions = new Map<string, string>(); // Use your database here.

export default defineSocket({
  open(socket, { request }) {
    const user = sessions.get(getCookies(request).session ?? "");
    if (!user) return new Response("Please sign in", { status: 401 });
    socket.subscribe(`alerts:${user}`);
  },
});
```

Other websites cannot connect with your visitors' cookies, unless you list them in `security.allowedOrigins`.

## Limits

- With several servers, set [`FERRO_CACHE_URL`](caching.md#more-than-one-server), so that `publish` reaches visitors on all of them. Without it, each server has its own groups. While Redis is away, messages reach only the server that sent them.
- Messages are not kept. Someone who was offline misses them, so save important ones in your database.
- A visitor can send up to 128 KB per message, and you can send up to 1 MB.
- A visitor who reads too slowly, with 4 MB waiting, is disconnected.
- When you put a new version online, everyone is disconnected and connects again.

Next: [SEO](seo.md)
