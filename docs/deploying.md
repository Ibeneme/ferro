# Deploying

Your app needs a computer that can run Node.js: a virtual server, or a service that runs containers or Node apps.

It does not run on "edge" or serverless function platforms, such as Vercel Functions or Cloudflare Workers.

## With Docker

The starter app has a `Dockerfile`:

```bash
docker build -t my-app .
```

```bash
docker run -p 3000:3000 --env-file .env my-app
```

Your `.env` file is not copied into the image, on purpose. If the build itself needs a value, pass it with a build argument or secret.

## On a server

```bash
npm ci
npm run build
npm start
```

Use a process manager such as systemd so that it starts again after a reboot. Let it run `node_modules/.bin/ferrojs start` directly instead of `npm start`, so that stop signals arrive.

## HTTPS

FerroJS speaks plain HTTP. Put a proxy in front for HTTPS. [Caddy](https://caddyserver.com) gets certificates by itself:

```text
example.com {
    reverse_proxy localhost:3000
}
```

Then set this in `ferrojs.config.ts`, so your app sees the visitor's real address:

```ts
server: { host: "127.0.0.1", trustProxy: true, allowedHosts: ["example.com"] }
```

Most hosting services do HTTPS for you. Set `trustProxy: true` there, but leave `host` alone.

## Health checks

- `/_ferro/health` answers 200 while the server runs.
- `/_ferro/ready` answers 200 when it can take visitors, and 503 while starting or stopping.

## Before you go online

- [ ] `npm run check` and `npm run build` finish without problems
- [ ] Passwords are in variables, not in code
- [ ] `allowedHosts` is set
- [ ] `runtime.workers` fits your memory. Allow about 100 MB or more for each.
- [ ] `site` is your real address
- [ ] Supabase or Firebase rules allow only what visitors may do

## More than one server

Set `FERRO_CACHE_URL` so that they [share kept pages and data](caching.md#more-than-one-server). Without it, `revalidateTag` clears only the server that ran it.

Build once and copy the result to every server, for example as one Docker image. WebSocket messages then reach visitors on [all servers](live-updates.md#limits) too.
