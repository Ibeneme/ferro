import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests",
  testMatch: "*.spec.mjs",
  workers: 2,
  forbidOnly: !!process.env.CI,
  reporter: "list",
  // Set BROWSER_CHANNEL=chrome to use the Chrome that is already installed.
  use: { channel: process.env.BROWSER_CHANNEL },
});
