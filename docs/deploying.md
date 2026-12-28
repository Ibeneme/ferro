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

Most hosting services do HTTPS for you. Set `trustProxy: true` there, leave `host` alone, and skip the rest of this part.

### With Caddy

This is the easiest way on your own server. [Caddy](https://caddyserver.com) gets certificates by itself and renews them:

```text
example.com {
    reverse_proxy localhost:3000
}
```

Then set this in `ferrojs.config.ts`, so your app sees the visitor's real address:

```ts
server: { host: "127.0.0.1", trustProxy: true, allowedHosts: ["example.com"] }
```

### With your own certificate

If you already have certificate files, for example from your company or Cloudflare, FerroJS can speak HTTPS and HTTP/2 itself:

```ts
server: {
  port: 443,
  allowedHosts: ["example.com"],
  https: { cert: "/etc/certs/example.com.pem", key: "/etc/certs/example.com.key", redirectPort: 80 },
}
```

- `cert` must contain the whole chain, such as `fullchain.pem` from Let's Encrypt. Keep the key out of Git.
- Visitors who arrive at `redirectPort` without HTTPS are sent to HTTPS.
- FerroJS does not get or renew certificates. When the files change, it uses the new ones within seconds, without a restart.
- Ports below 1024 often need extra rights on Linux. In Docker, map one instead: `-p 443:3000`, and leave out `port` and `redirectPort`.
- `npm run dev` stays on HTTP.

## Health checks

- `/_ferro/health` answers 200 while the server runs.
- `/_ferro/ready` answers 200 when it can take visitors, and 503 while starting or stopping.

## Before you go online

- [ ] `npm run check` and `npm run build` finish without problems
- [ ] Passwords are in variables, not in code
- [ ] `allowedHosts` is set
- [ ] `security.csp` is on, and no page reports a blocked file
- [ ] `runtime.workers` fits your memory. Allow about 100 MB or more for each.
- [ ] `site` is your real address
- [ ] Supabase or Firebase rules allow only what visitors may do

## More than one server

Set `FERRO_CACHE_URL` so that they [share kept pages and data](caching.md#more-than-one-server). Without it, `revalidateTag` clears only the server that ran it.

Build once and copy the result to every server, for example as one Docker image. WebSocket messages then reach visitors on [all servers](live-updates.md#limits) too.
