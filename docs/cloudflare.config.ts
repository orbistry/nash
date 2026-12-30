import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "nash",
    compatibilityDate: "2026-12-29",
    compatibilityFlags: ["nodejs_compat"],
    assets: {
      notFoundHandling: "none",
    },
  },
});
