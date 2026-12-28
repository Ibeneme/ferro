import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "ferrojs";

export default defineConfig({
  // Your real address. Used for the sitemap, canonical links and sharing previews.
  site: "https://example.com",
  // Change pages without a full reload, and fade between them in browsers that support it.
  navigation: { client: true, viewTransitions: true },
  // Much less JavaScript. Most React libraries work with it. Try your app with "npm run build" and "npm start".
  // browser: "preact",
  // Fail the build if a page sends more JavaScript than this.
  performance: { maxClientJS: "120KB" },
  vite: { plugins: [tailwindcss()] },
});
