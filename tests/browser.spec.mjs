// Checks in a real browser: interactive components, forms, navigation and live updates.
import { expect, test } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { copyApp, dev, ferro, start } from "./helpers.mjs";

/** Collects everything that went wrong in the page, including React's hydration warnings. */
function watch(page) {
  const problems = [];
  page.on("response", (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`));
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
  return problems;
}

for (const mode of ["production", "development"]) {
  test.describe(mode, () => {
    let app;
    let dir;
    test.beforeAll(async ({}, info) => {
      dir = await copyApp(`browser-${mode}`);
      if (mode === "production") {
        const { code, output } = await ferro(dir, "build");
        expect(code, output).toBe(0);
        app = await start(dir, { runtime: { workers: 1 } });
      } else {
        app = await dev(dir, 4900 + info.workerIndex);
      }
    });
    test.afterAll(() => app?.stop());

    test("islands start, keep their server HTML and work", async ({ page }) => {
      const problems = watch(page);
      await page.goto(`${app.base}/islands`);
      const load = page.getByTestId("load");
      await expect(load).toHaveText("load 5");
      await expect(page.locator("ferro-island[ready]").first()).toBeAttached();
      await load.click();
      await expect(load).toHaveText("load 6");
      await expect(load).toHaveCSS("border-top-width", "5px");
      await expect(page.getByTestId("env")).toHaveText("visible true");
      await expect(page.getByTestId("only")).toHaveText(`width ${page.viewportSize().width}`);
      const idle = page.getByTestId("idle");
      await expect(async () => {
        await idle.click();
        await expect(idle).not.toHaveText("idle 0", { timeout: 100 });
      }).toPass();
      expect(problems).toEqual([]);
    });

    for (const path of ["/smuggled", "/smuggled-live", "/smuggled-shared", "/guard/smuggled"]) {
      test(`security.csp runs only the app's own scripts: ${path}`, async ({ page }) => {
        test.skip(mode === "development", "the policy is for production");
        await page.context().addCookies([{ name: "session", value: "ok", url: app.base }]);
        await page.goto(app.base + path);
        await page.waitForTimeout(300);
        expect(await page.evaluate(() => [window.mine, window.evil])).toEqual(["<b>&", undefined]);
        // The browser asks whether its copy is still good. The policy must stay the same.
        await page.reload();
        expect(await page.evaluate(() => [window.mine, window.evil])).toEqual(["<b>&", undefined]);
      });
    }

    test("client:visible and client:media wait for their moment", async ({ page }) => {
      await page.goto(`${app.base}/islands`);
      const island = (name) => page.locator(`ferro-island:has(> [data-testid=${name}])`);
      await expect(island("load")).toHaveAttribute("ready");
      await page.waitForTimeout(300);
      await expect(island("visible")).not.toHaveAttribute("ready");
      await expect(island("media")).not.toHaveAttribute("ready");
      await page.getByTestId("visible").scrollIntoViewIfNeeded();
      await expect(island("visible")).toHaveAttribute("ready");
      await page.setViewportSize({ width: 400, height: 700 });
      await expect(island("media")).toHaveAttribute("ready");
    });

    test("server content inside an island: hidden, shown, and islands within it", async ({ page }) => {
      const problems = watch(page);
      await page.goto(`${app.base}/islands`);
      await expect(page.locator("ferro-island:has([data-testid=toggle])")).toHaveAttribute("ready");
      await expect(page.getByTestId("panel")).toHaveCount(0);
      await page.getByTestId("toggle").click();
      await expect(page.getByTestId("panel").locator("em")).toHaveText("server text <b>");
      await page.getByTestId("nested").click();
      await expect(page.getByTestId("nested")).toHaveText("nested 1");
      const inside = page.getByTestId("inside");
      await expect(page.locator("ferro-island:has(> [data-testid=inside])")).toHaveAttribute("ready");
      await inside.click();
      await page.getByTestId("frame-button").click();
      await expect(page.getByTestId("frame-button")).toHaveText("frame 1");
      await expect(inside, "updating the outside must keep the inside's state").toHaveText("inside 1");
      expect(problems).toEqual([]);
    });

    test("page to page navigation and the back button", async ({ page }) => {
      await page.goto(app.base);
      await expect(page.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
      await page.getByRole("link", { name: "Styled" }).click();
      await expect(page).toHaveURL(`${app.base}/styled`);
      await expect(page.getByTestId("box")).toHaveCSS("padding-top", "11px");
      await expect(page.locator(".plain")).toHaveCSS("color", "rgb(1, 2, 3)");
      await page.goBack();
      await expect(page.locator("h1")).toHaveText("Home");
    });

    if (mode === "production") {
      test("an error while streaming replaces the loading text", async ({ page }) => {
        await page.goto(`${app.base}/late-error`);
        await expect(page.getByTestId("error")).toContainText("custom error");
        await expect(page.getByText("waiting")).toHaveCount(0);
        await expect(page.locator("h1")).toHaveText("shell");
      });
    } else {
      test("editing a component updates the page and keeps its state", async ({ page }) => {
        await page.goto(`${app.base}/islands`);
        await expect(page.locator("ferro-island").first()).toHaveAttribute("ready");
        await page.getByTestId("load").click();
        const file = path.join(dir, "components/Island.tsx");
        await writeFile(file, (await readFile(file, "utf8")).replace("{name} {count}", "{name} now {count}"));
        await expect(page.getByTestId("load")).toHaveText("load now 6");
      });

      test("editing a server page reloads it; CSS changes without a reload", async ({ page }) => {
        await page.goto(`${app.base}/styled`);
        await page.waitForLoadState("networkidle");
        await page.evaluate(() => (window.same = true));
        const css = path.join(dir, "app/styled/styled.css");
        await writeFile(css, ".plain { color: rgb(9, 9, 9); }");
        await expect(page.locator(".plain")).toHaveCSS("color", "rgb(9, 9, 9)");
        expect(await page.evaluate(() => window.same)).toBe(true);
        const file = path.join(dir, "app/styled/page.tsx");
        await writeFile(file, (await readFile(file, "utf8")).replace(">Styled<", ">Updated<"));
        await expect(page.locator(".plain")).toHaveText("Updated");
      });
    }
  });
}

test("the starter app: every page without JavaScript at phone width", async ({ browser }) => {
  const dir = await copyApp("starter", "packages/create-ferrojs/template");
  const { code, output } = await ferro(dir, "build");
  expect(code, output).toBe(0);
  const app = await start(dir, { runtime: { workers: 1 } });
  try {
    const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 360, height: 700 } });
    const page = await context.newPage();
    await page.goto(app.base);
    for (const name of ["About", "Blog"]) {
      await page.getByRole("navigation").getByRole("link", { name }).click();
      await expect(page.locator("h1")).toHaveText(name);
      const wide = await page.locator("html").evaluate((e) => e.scrollWidth > e.clientWidth);
      expect(wide, `${name} must fit a phone`).toBe(false);
    }
    await context.close();
  } finally {
    await app.stop();
  }
});

test("the starter app in development: Tailwind classes appear as you type them", async ({ page }) => {
  const dir = await copyApp("starter-dev", "packages/create-ferrojs/template");
  const app = await dev(dir, 4950);
  try {
    await page.goto(app.base);
    await page.waitForLoadState("networkidle");
    const edit = async (name, from, to) => {
      const file = path.join(dir, name);
      const text = await readFile(file, "utf8");
      expect(text).toContain(from);
      await writeFile(file, text.replace(from, to));
    };
    await edit("app/page.tsx", "text-5xl font-bold", "text-[41px] font-bold");
    await expect(page.locator("h1")).toHaveCSS("font-size", "41px");
    await expect(page.locator("ferro-island")).toHaveAttribute("ready");
    await page.getByRole("button").click();
    await edit("components/Counter.tsx", "mt-4", "mt-[43px]");
    await expect(page.locator("ferro-island > div")).toHaveCSS("margin-top", "43px");
    await expect(page.getByRole("button")).toHaveText("Clicked 1 times");
  } finally {
    await app.stop();
  }
});
