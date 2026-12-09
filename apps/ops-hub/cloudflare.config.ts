import { bindings, defineConfig, triggers } from "cf/config";

export default defineConfig({
  worker: {
    name: "aquaponics-ops-hub",
    compatibilityDate: "2026-11-17",
    entrypoint: "src/index.ts",
    domains: ["ops.guoshu.dev"],
    triggers: [
      triggers.scheduled({
        schedule: "* * * * *",
      }),
    ],
    assets: {
      notFoundHandling: "single-page-application",
    },
    env: {
      CLOUDFLARE_ACCOUNT_ID: bindings.text("d06c9445a2675bdbf52fe47eab4f0278"),
      AI_GATEWAY_NAME: bindings.text("beike"),
      DEFAULT_SITE_CODE: bindings.text("GM01"),
      CORE_DB: bindings.d1({
        name: "guoshu-core-db",
        id: "e16dddc5-ad63-4dd6-8f79-82af5bac37ff",
      }),
      VIDEO_R2: bindings.r2({
        name: "aquaponics-video-media",
      }),
      GEMINI_API_KEY_SECRET: bindings.secretsStoreSecret({
        storeId: "72dfa4dadd3848fd93c53f7bc359c8f6",
        secretName: "GOOGLE_AI_STUDIO_API_KEY",
      }),
      VEG_FEISHU_WEBHOOK_SECRET: bindings.secretsStoreSecret({
        storeId: "72dfa4dadd3848fd93c53f7bc359c8f6",
        secretName: "VEG_FEISHU_WEBHOOK_URL",
      }),
    },
  },
});
