import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "aquaponics-blueprint-hub",
    compatibilityDate: "2026-11-17",
    assets: {
      notFoundHandling: "single-page-application",
    },
    domains: [
      "blueprints.guoshu.dev",
    ],
  },
});
