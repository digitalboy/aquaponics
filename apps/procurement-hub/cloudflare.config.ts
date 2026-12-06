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
        name: "guoshu-core-db",
        id: "e16dddc5-ad63-4dd6-8f79-82af5bac37ff",
      }),
      GEMINI_API_KEY_SECRET: bindings.secretsStoreSecret({
        storeId: "72dfa4dadd3848fd93c53f7bc359c8f6",
        secretName: "GOOGLE_AI_STUDIO_API_KEY",
      }),
    },
  },
});
