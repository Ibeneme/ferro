import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "ferrojs";

export default defineConfig({
  // Your real address. Used for the sitemap, canonical links and sharing previews.
  site: "https://example.com",
  // Fade between pages in browsers that support it.
  navigation: { viewTransitions: true },
  // Fail the build if a page sends more JavaScript than this.
  performance: { maxClientJS: "120KB" },
  vite: { plugins: [tailwindcss()] },
});
