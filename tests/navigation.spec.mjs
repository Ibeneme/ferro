// Changing pages without a full load (navigation.client) in a real browser.
import { expect, test } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { copyApp, dev, ferro, start } from "./helpers.mjs";

for (const mode of ["production", "preact", "development"]) {
  test.describe(mode, () => {
    let app;
    let problems;
    const click = (page, name) => page.locator("nav, section").getByRole("link", { name, exact: true }).click();
    const same = (page) => page.evaluate(() => window.same === true);

    test.beforeAll(async ({}, info) => {
      const dir = await copyApp(`navigation-${mode}`, "tests/navigation");
      await mkdir(path.join(dir, "public"), { recursive: true });
      await writeFile(path.join(dir, "public/file.txt"), "a file");
      if (mode === "development") return void (app = await dev(dir, 4980 + info.workerIndex));
      if (mode === "preact") await writeFile(path.join(dir, "ferrojs.config.js"), 'export default { browser: "preact", navigation: { client: true }, security: { csp: true } };');
      const { code, output } = await ferro(dir, "build");
      expect(code, output).toBe(0);
      app = await start(dir, { runtime: { workers: 1 } });
    });
    test.afterAll(() => app?.stop());
    test.beforeEach(async ({ page }) => {
      problems = [];
      page.on("pageerror", (e) => problems.push(e.message));
      page.on("console", (m) => m.type() === "error" && !/404/.test(m.text()) && problems.push(m.text()));
      await page.goto(app.base);
      await page.evaluate(() => (window.same = true));
      for (const name of ["layout", "footer", "page"]) await expect(page.locator(`ferro-island:has(> [data-testid=${name}])`)).toHaveAttribute("ready");
    });
    test.afterEach(() => expect(problems).toEqual([]));

    test("layout components keep running; page components start again", async ({ page }) => {
      for (const name of ["layout", "footer", "page", "frame"]) await page.getByTestId(name).click();
      await page.getByLabel("Search").fill("typed");
      await click(page, "One");
      await expect(page.locator("h1")).toHaveText("One");
      await expect(page).toHaveURL(`${app.base}/one`);
      await expect(page).toHaveTitle("One | Site");
      await expect(page.locator("h1")).toHaveCSS("color", "rgb(1, 2, 3)");
      await expect(page.locator("nav").getByRole("link", { name: "One" })).toHaveAttribute("aria-current", "page");
      for (const name of ["layout", "footer", "frame"]) await expect(page.getByTestId(name)).toHaveText(`${name} 1`);
      await expect(page.getByLabel("Search")).toHaveValue("typed");
      await expect(page.getByTestId("page")).toHaveText("page 0");
      await page.getByTestId("page").click();
      await expect(page.getByTestId("page")).toHaveText("page 1");
      await page.getByTestId("layout").click();
      await expect(page.getByTestId("layout")).toHaveText("layout 2");
      const ids = await page.locator("[id]").evaluateAll((all) => all.map((e) => e.id));
      expect(new Set(ids).size, ids.join()).toBe(ids.length);
      await expect(page.locator("#ferro-announcer")).toHaveText("One | Site");
      await page.goBack();
      await expect(page.locator("h1")).toHaveText("Home");
      await expect(page).toHaveTitle("Home");
      await expect(page.getByTestId("layout")).toHaveText("layout 2");
      await page.goForward();
      await expect(page.locator("h1")).toHaveText("One");
      expect(await same(page)).toBe(true);
    });

    test("a layout component gets new props; a deeper layout comes and goes", async ({ page }) => {
      await click(page, "A");
      await page.getByTestId("shop").click();
      await page.getByTestId("where").click();
      await expect(page.getByTestId("where")).toHaveText("/shop/a 1");
      await click(page, "B");
      await expect(page.locator("h1")).toHaveText("B");
      await expect(page.getByTestId("where")).toHaveText("/shop/b 1");
      await expect(page.getByTestId("shop")).toHaveText("shop 1");
      await click(page, "Home");
      await expect(page.getByTestId("shop")).toHaveCount(0);
      await click(page, "A");
      await expect(page.getByTestId("shop")).toHaveText("shop 0");
      expect(await same(page)).toBe(true);
    });

    test("a layout component that hides the page shows the new one later", async ({ page }) => {
      await page.getByTestId("toggle").click();
      await expect(page.locator("h1")).toHaveCount(0);
      await click(page, "One");
      await expect(page).toHaveTitle("One | Site");
      await page.getByTestId("toggle").click();
      await expect(page.locator("h1")).toHaveText("One");
      await page.getByTestId("page").click();
      await expect(page.getByTestId("page")).toHaveText("page 1");
    });

    test("slow data, queries, scripts and quick clicks", async ({ page }) => {
      await click(page, "Slow");
      await expect(page.locator("html")).toHaveAttribute("aria-busy", "true");
      await click(page, "Two");
      await expect(page.locator("h1")).toHaveText("Two 1");
      await page.waitForTimeout(600);
      await expect(page.locator("h1"), "the last click wins").toHaveText("Two 1");
      await expect(page).toHaveURL(`${app.base}/two?q=1`);
      expect(await page.evaluate(() => window.ran)).toBe(1);
      await click(page, "Slow");
      await expect(page.getByTestId("late")).toBeVisible();
      await expect(page.getByText("wait", { exact: true })).toHaveCount(0);
      await expect(page.locator("html")).not.toHaveAttribute("aria-busy");
      // The preact app has security.csp, where a page with its own inline script needs a full load.
      expect(await same(page)).toBe(mode !== "preact");
    });

    test("scroll position, places on a page and the back button", async ({ page }) => {
      await click(page, "Tall");
      await expect(page.locator("h1")).toHaveText("Tall");
      await page.getByRole("link", { name: "Bottom" }).scrollIntoViewIfNeeded();
      const before = await page.evaluate(() => scrollY);
      expect(before).toBeGreaterThan(500);
      await click(page, "Bottom");
      await expect(page.locator("h1")).toHaveText("One");
      expect(await page.evaluate(() => scrollY)).toBe(0);
      await page.goBack();
      await expect(page.locator("h1")).toHaveText("Tall");
      await expect.poll(() => page.evaluate(() => scrollY)).toBe(before);
      await click(page, "One");
      await click(page, "End");
      await expect(page.locator("#end")).toBeInViewport();
      await click(page, "Home");
      await expect(page.locator("h1")).toHaveText("Home");
      await page.goBack();
      await expect(page.locator("h1")).toHaveText("Tall");
      expect(await same(page)).toBe(true);
    });

    test("a component around the page keeps the title in <head> and waits for late data", async ({ request }) => {
      const html = await (await request.get(`${app.base}/slow`)).text();
      const [head, body] = html.split("<body");
      for (const tag of ["<title>Slow | Site</title>", 'name="description"', 'charSet="utf-8"']) {
        expect(head).toContain(tag);
        expect(body).not.toContain(tag);
      }
      expect(body).toContain("xxxxx");
      expect(body).not.toContain("wait");
    });

    test("missing pages, files and plain links", async ({ page }) => {
      await click(page, "Missing");
      await expect(page.locator("h1")).toHaveText("404");
      await click(page, "Home");
      await expect(page.locator("h1")).toHaveText("Home");
      expect(await same(page)).toBe(true);
      await click(page, "Plain");
      await expect(page.locator("h1")).toHaveText("One");
      expect(await same(page), "a plain <a> loads the page fully").toBe(false);
      await click(page, "File");
      await expect(page.locator("body")).toHaveText("a file");
    });
  });
}
