import { bindings, defineConfig, triggers } from "cf/config";

export default defineConfig({
  worker: {
    name: "aquaponics-auth-hub",
    compatibilityDate: "2026-11-17",
    entrypoint: "src/index.ts",
    domains: ["auth.guoshu.dev"],
    triggers: [
      triggers.scheduled({
        schedule: "*/30 * * * *",
      }),
    ],
    env: {
      CLOUDFLARE_ACCOUNT_ID: bindings.text("d06c9445a2675bdbf52fe47eab4f0278"),
      FEISHU_APP_ID: bindings.text("cli_aa0c554c23b8dcb0"),
      FEISHU_TENANT_KEY: bindings.text("19e3490dde591c9e"),
      COMPANY_NAME: bindings.text("国数（深圳）数字化科技有限公司"),
      ALLOWED_COOKIE_DOMAIN: bindings.text(".guoshu.dev"),
      CORE_DB: bindings.d1({
        name: "guoshu-core-db",
        id: "e16dddc5-ad63-4dd6-8f79-82af5bac37ff",
      }),
      FEISHU_APP_SECRET: bindings.secretsStoreSecret({
        storeId: "72dfa4dadd3848fd93c53f7bc359c8f6",
        secretName: "FEISHU_APP_SECRET",
      }),
      AUTH_SIGNING_SECRET: bindings.secretsStoreSecret({
        storeId: "72dfa4dadd3848fd93c53f7bc359c8f6",
        secretName: "AUTH_SIGNING_SECRET",
      }),
    },
  },
});
