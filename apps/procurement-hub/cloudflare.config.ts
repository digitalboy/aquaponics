import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "aquaponics-procurement-hub",
    compatibilityDate: "2026-11-17",
    entrypoint: "src/index.ts",
    assets: {
      notFoundHandling: "single-page-application",
    },
    domains: [
      "buy.guoshu.dev",
    ],
    env: {
      CLOUDFLARE_ACCOUNT_ID: bindings.text("d06c9445a2675bdbf52fe47eab4f0278"),
      AI_GATEWAY_NAME: bindings.text("beike"),
      VIDEO_GATEWAY_URL: bindings.text("https://video-gw.guoshu.dev"),
      PROCUREMENT_DB: bindings.d1({
        name: "aquaponics-procurement-db",
        id: "ea3bfc66-4526-4f31-bd19-f97f49e44f48",
      }),
    },
  },
});
