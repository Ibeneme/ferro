// Actions, WebSockets, pictures and the small Preact mode in a real browser.
import { expect, test } from "@playwright/test";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { copyApp, dev, ferro, png, start } from "./helpers.mjs";

for (const mode of ["production", "development"]) {
  test.describe(mode, () => {
    let app;
    test.beforeAll(async ({}, info) => {
      const dir = await copyApp(`features-${mode}`, "tests/features");
      const temp = await mkdtemp(path.join(os.tmpdir(), "ferro-browser-"));
      process.env.COUNT_FILE = path.join(temp, "count");
      process.env.NOTES_FILE = path.join(temp, "notes");
      await mkdir(path.join(dir, "public"), { recursive: true });
      await writeFile(path.join(dir, "public/photo.png"), png(600, 450));
      if (mode === "production") {
        const { code, output } = await ferro(dir, "build");
        expect(code, output).toBe(0);
        app = await start(dir, { runtime: { workers: 2 } });
      } else app = await dev(dir, 4960 + info.workerIndex);
    });
    test.afterAll(() => app?.stop());

    test("actions work from buttons and forms", async ({ page }) => {
      const problems = [];
      page.on("response", (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`));
      page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
      page.on("pageerror", (e) => problems.push(e.message));
      await page.goto(app.base);
      await expect(page.locator("ferro-island[ready]")).toBeAttached();
      await page.getByRole("button", { name: "Add" }).click();
      await expect(page.locator("#sum")).toHaveText("5");
      await page.getByRole("button", { name: "Sign in" }).click();
      await expect(page.locator("#sum")).toHaveText("nobody");
      await page.getByRole("button", { name: "Sign in" }).click();
      await expect(page.locator("#sum")).toHaveText("ada");
      await page.getByLabel("Text").fill("ü & more");
      await page.getByRole("button", { name: "Check" }).click();
      await expect(page.locator("#state")).toHaveText("start+ü & more+");
      await expect(page.getByAltText("A photo")).toHaveJSProperty("complete", true);
      await page.getByAltText("A photo").evaluate((img) => img.decode());
      expect(problems).toEqual([]);
      await page.getByLabel("Note").fill("go");
      await page.getByRole("button", { name: "Save" }).click();
      await expect(page).toHaveURL(`${app.base}/plain?done`);
    });

    test("a form works without JavaScript", async ({ browser }) => {
      const context = await browser.newContext({ javaScriptEnabled: false });
      const page = await context.newPage();
      await page.goto(`${app.base}/plain`);
      await page.getByLabel("Note").fill("no script");
      await page.getByRole("button", { name: "Save" }).click();
      await expect(page).toHaveURL(`${app.base}/plain`);
      await expect(page.locator("#notes")).toContainText("[no script]");
      await context.close();
    });

    test("two visitors chat", async ({ browser }) => {
      const pages = await Promise.all([1, 2].map(async () => (await browser.newContext()).newPage()));
      for (const page of pages) {
        await page.goto(app.base);
        await expect(page.locator("#chat")).toContainText("worker");
      }
      await pages[0].getByRole("button", { name: "Say hello" }).click();
      for (const page of pages) await expect(page.locator("#chat")).toContainText("hello");
      await Promise.all(pages.map((page) => page.context().close()));
    });
  });
}

test("the small Preact mode runs the same components", async ({ page }) => {
  const dir = await copyApp("features-preact");
  const config = path.join(dir, "ferrojs.config.js");
  const text = await readFile(config, "utf8");
  await writeFile(config, text.replace(/(export default (?:defineConfig\()?\{)/, '$1 browser: "preact",'));
  const { code, output } = await ferro(dir, "build");
  expect(code, output).toBe(0);
  const app = await start(dir, { runtime: { workers: 1 } });
  try {
    const problems = [];
    page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    await page.goto(`${app.base}/islands`);
    await expect(page.getByTestId("load")).toHaveText("load 5");
    await expect(page.locator("ferro-island[ready]").first()).toBeAttached();
    await page.getByTestId("load").click();
    await expect(page.getByTestId("load")).toHaveText("load 6");
    await expect(page.getByTestId("only")).toHaveText(`width ${page.viewportSize().width}`);
    expect(problems).toEqual([]);
  } finally {
    await app.stop();
  }
});
