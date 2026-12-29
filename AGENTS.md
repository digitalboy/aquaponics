# AGENTS.md — 仓库工程与文档协作规范

本文件面向所有在此仓库工作的 AI 编程助手与自动化代理。修改代码或文档时，必须严格遵守以下纪律：

## 1. 文档高频演进与关联同步纪律 (Living Docs & SSOT)
* **代码、数据契约与文档双向同步（长期铁律）**：
  * **代码/数据 → 文档**：修改数据库迁移/表结构（如 Cloudflare D1）、API 路由、边缘服务配置（如 `apps/video-agent`、`apps/video-gateway`）、`packages/schema/` 或前端核心组件后，必须检查并同步更新 `docs/` 下对应的设计规范与运维 SOP。
  * **文档/选型 → 代码/JSON/线上**：一旦在 `BOM_*.md`、`03_engineering_specs/` 或 `docs/adr/` 中变更了设备选型、箱体尺寸、端口映射或空间坐标，**必须立即同步更新** `packages/schema/data/*.json`、`packages/schema/fixtures/panels/*.json` 及 `apps/blueprint-hub` 等前端展示，并重新部署上线；严禁出现“文档已更新但代码/JSON 仍停留在旧版本”的脱节情况。
* **采购审批与文档强制即时同步（铁律）**：每次通过 `lark-approval` 提交或撤回采购申请、或变更硬件选型/实核单价后，**必须立即主动同步更新**对应的 `BOM_*.md`、总台账 `00_第一期总工程预算与采购总台账.md` 与 `03_engineering_specs/` 规范并运行 `pnpm docs:check`，**绝不等待用户再次提醒或确认**。
* **采购金额 SSOT 红线**：商业价格与预算**仅允许**在 `docs/02_requirements_and_plans/02_procurement_and_boms/` 维护。严禁在 `03_engineering_specs/`、`README.md` 或其他子系统文档中硬编码具体金额。
* **时间戳归一化**：所有活跃文档头部与数据协议必须使用严格 **ISO 8601 UTC 毫秒格式**（如 `2026-11-20T14:08:00.000Z`），每次实质性修订文档时同步更新其头部校准时间。
* **归档与决策留痕**：被取代的旧方案必须移入 `docs/99_archive/`（禁止留在活跃目录误导检索）；重大技术选型变更必须在 `docs/adr/` 补充简短 ADR。
* **命名规范**：`docs/` 下新建活跃 Markdown 文件**禁止**在文件名中使用半角括号 `(` `)` 或空格；**禁止**向 `docs/` 提交手工导出的 `.pdf` 文件。

## 2. Cloudflare CLI 工具纪律
* **优先使用 `cf` CLI**：对已迁移至 `cloudflare.config.ts` 的项目（如 `apps/video-gateway`、`apps/video-console`、`apps/blueprint-hub`）以及 DNS/D1/R2/Zones 资源操作，统一使用 `cf` CLI（`cf dev`、`cf build`、`cf deploy`、`cf d1`）；仅在 `cf` 尚不支持的少数操作（如 `npx wrangler tail` 或单条 `npx wrangler secret put`）上使用 `wrangler`。

## 3. 安全红线
* **严禁明文凭据入库**：绝不可将 Cloudflare Tunnel Token（`eyJ...`）、N100 密码、路由器或海康摄像头密码写入任何 Git 跟踪文件。
* **本地环境变量文件 (`.env.local`)**：用于本地运维与自动化脚本的敏感环境变量（如 `N100_SUDO_PASS` 等）统一存放在仓库根目录的 `.env.local` 中。该文件已被 `.gitignore` 忽略，**仅限本地使用，严禁同步到 GitHub 或云端**。

## 4. 校验与自动提交推送纪律 (Verify, Commit & Push)
* 修改任意 `.ts` / `.tsx` 代码后，执行类型检查（`npx tsc --noEmit`）及相关测试。
* 修改、移动或新增任意文档后，执行全库文档门禁检查，确保 **0 Errors, 0 Warnings**：
  ```powershell
  pnpm docs:check
  ```
* **校验通过后直接提交并推送 GitHub**：对于用户明确要求的变更，每次更新代码或文档后，只要上述对应校验全部通过且确认无明文凭据/敏感信息，**无需等待用户额外确认，直接执行 `git commit` 并 `git push` 推送到 GitHub**（`commit message` 须清晰准确描述本次变更）。探索性实验或大型重构则先展示 diff 供确认。

## 5. 代码经验教训留痕纪律
* **踩坑经验必须写入代码注释**：在编写或调试代码时，凡是遇到并解决了问题（尤其是反复调整才成功的逻辑、隐蔽 Bug 或平台/环境边界限制），**必须在对应代码位置补充清晰注释**，说明“为什么这样写”以及踩坑经验教训，防止日后重构或他人修改时重复犯错。

## 6. 终端用户界面文案纪律（说人话原则）
* **面向非 IT 同事设计界面文案**：基地系统的使用者多为采购、水产、种植、电工等一线同事，**严禁**在 Web 界面、按钮、提示语或加载文案中暴露内部技术术语（如内部 AI 模型代号、数据库名 `guoshu-core-db`/`D1`、架构词 `SSOT`/`SSO`/`OAuth`/`API`、内部服务域名或机器代号 `N100` 等）。
* **只写通俗人话**：界面引导应简明直观地告诉用户“怎么用、当前卡在哪里、需要注意什么、下一步点哪里”。
* **农业工厂统一术语规范**：我们是现代化「农业工厂」，所有界面文案、通知卡片与统计口径**统一使用「厂 / 厂区 / 在厂 / 进厂 / 离厂」**，禁止使用「园 / 园区 / 在园 / 入园 / 离园」。

## 7. 公共包优先复用纪律 (`packages/` 禁止重复造轮子)
* **先查 `packages/` 再写代码**：仓库根目录 `packages/` 已沉淀全栈公共能力，任何新功能或重构**必须优先复用**，严禁在各 `apps/*` 中重复手写同类逻辑：
  * **`@aquaponics/ai`**：统一封装 Cloudflare AI Gateway (`beike`)、Decisions API (`runDecision`)、Interactions API (`runInteraction`) 及全量 Token/费用审计 (`recordAiUsage` → `ai_usage_logs`)，禁止在子应用中直接手写 `fetch(.../v1beta/decisions)` 或裸调 `new GoogleGenAI(...)`。
  * **`@aquaponics/auth`**：统一接入 `auth.guoshu.dev` (`verifyAuthHubSession`) 校验 `gs_session` 与在职状态/角色权限。
  * **`@aquaponics/ui`（所有 shadcn/ui 基础组件唯一存放处）**：**所有的 shadcn/ui 组件（如 `Calendar`、`Popover`、`Button`、`Card`、`Dialog`、`Select`、`Input` 等）必须统一放在 `packages/ui/src/components/ui/` 中并通过 `@aquaponics/ui` 导出**，严禁在各 `apps/*` 子应用中单独安装或复制 shadcn 组件；各微服务仅在自身业务逻辑中引用并组合。凡涉及身份校验、数据库读写或 AI 推理的交互，**必须**使用其中的加载状态组件（`LoadingState`、`LoadingOverlay`、`LoadingSpinner`、`SkeletonBlock`）。
  * **`@aquaponics/spatial-viewer` / `@aquaponics/schema` / `@aquaponics/video-player` / `@aquaponics/tsconfig`**：厂区 2D/3D 空间平面图组件（普通运营视图默认隐藏工程图层与侧栏）、空间/资产/电气契约、监控播放器与 TS 基线配置统一从此引用。

