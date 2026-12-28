// The real Supabase and Firebase packages, on the server and in the browser, against stand-in servers.
import { expect, test } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ferro, root, run, start } from "./helpers.mjs";

async function create(flag, env) {
  const work = path.join(root, "tests/.tmp", `backend${flag}-${process.pid}`);
  await mkdir(work, { recursive: true });
  const made = await run(process.execPath, [path.join(root, "packages/create-ferrojs/index.js"), "app", flag], { cwd: work });
  expect(made.code, made.output).toBe(0);
  const dir = path.join(work, "app");
  const build = async () => {
    const [check, built] = await Promise.all([ferro(dir, "check"), ferro(dir, "build")]);
    expect(check.code, check.output).toBe(0);
    expect(built.code, built.output).toBe(0);
    return built.output;
  };
  // Before the values are filled in, the page must explain what to do.
  await build();
  const empty = await start(dir, { runtime: { workers: 1 } }, "empty");
  expect(await empty.text("/notes")).toContain(".env.example");
  await empty.stop();
  await writeFile(path.join(dir, ".env"), env);
  console.log(flag, /\/notes.*/.exec(await build())[0]);
  return dir;
}

async function useNotes(page, app) {
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  expect(await app.text("/notes"), "the server must load the first list").toContain("from the database");
  await page.goto(`${app.base}/notes`);
  await expect(page.locator("ferro-island")).toHaveAttribute("ready");
  await page.getByLabel("New note").fill("typed in the browser");
  await page.getByRole("button", { name: "Add" }).click();
  await expect(page.getByRole("listitem").first()).toHaveText("typed in the browser");
  expect(problems).toEqual([]);
}

test("Supabase", async ({ page }) => {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    seen.push(`${req.method} ${req.url.split("?")[0]} ${req.headers.apikey}`);
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json" };
    if (req.method === "OPTIONS") return void res.writeHead(204, cors).end();
    res.writeHead(200, cors).end(JSON.stringify(req.method === "POST" ? { id: "2", text: JSON.parse(body).text } : [{ id: "1", text: "from the database" }]));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}`;
  const dir = await create("--supabase", `FERRO_PUBLIC_SUPABASE_URL=${url}\nFERRO_PUBLIC_SUPABASE_KEY=public-key\n`);
  const app = await start(dir, { runtime: { workers: 1 } });
  try {
    await useNotes(page, app);
    expect(seen).toContain("GET /rest/v1/notes public-key");
    expect(seen).toContain("POST /rest/v1/notes public-key");
  } finally {
    await app.stop();
    server.close();
  }
});

test("Firebase", async ({ page }) => {
  const env = "API_KEY=k\nFERRO_PUBLIC_FIREBASE_AUTH_DOMAIN=d\nFERRO_PUBLIC_FIREBASE_PROJECT_ID=demo\nFERRO_PUBLIC_FIREBASE_APP_ID=a\n";
  const dir = await create("--firebase", `FERRO_PUBLIC_FIREBASE_${env}`);
  // Firestore has a fixed address, so answer for it inside the worker and inside the browser.
  const time = "2026-01-01T00:00:00Z";
  const found = JSON.stringify([
    { document: { name: "projects/demo/databases/(default)/documents/notes/1", fields: { text: { stringValue: "from the database" } }, createTime: time, updateTime: time }, readTime: time },
  ]);
  const fake = path.join(dir, "fake.mjs");
  await writeFile(
    fake,
    `const real = globalThis.fetch;
globalThis.fetch = async (url, init) => String(url).includes("firestore.googleapis.com")
  ? new Response(${JSON.stringify(found)}, { headers: { "content-type": "application/json" } }) : real(url, init);`,
  );
  const writes = [];
  await page.route("https://firestore.googleapis.com/**", (route) => {
    writes.push(route.request().postData());
    return route.fulfill({ json: { writeResults: [{ updateTime: time }], commitTime: time }, headers: { "access-control-allow-origin": "*" } });
  });
  process.env.NODE_OPTIONS = `--import=${pathToFileURL(fake)}`;
  const app = await start(dir, { runtime: { workers: 1 } }).finally(() => delete process.env.NODE_OPTIONS);
  try {
    await useNotes(page, app);
    expect(writes.join()).toContain("typed in the browser");
  } finally {
    await app.stop();
  }
});
