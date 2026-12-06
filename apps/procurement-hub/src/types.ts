export type ProcurementCategory =
  | "electrical_plc"
  | "hydraulic_pump_pipe"
  | "sensor_iot"
  | "greenhouse_structure"
  | "consumable_general"
  | "unclear";

export type SessionGateStatus =
  | "clarifying"
  | "conflict_warning"
  | "ready"
  | "confirmed_for_inquiry";

export interface Env {
  PROCUREMENT_DB: D1Database;
  CLOUDFLARE_ACCOUNT_ID: string;
  AI_GATEWAY_NAME: string;
  VIDEO_GATEWAY_URL: string;
  GEMINI_API_KEY_SECRET?: SecretsStoreSecret;
  GOOGLE_AI_STUDIO_API_KEY?: string;
}

export interface AuthUser {
  openId: string;
  name: string;
  departmentNames?: string[];
}

export interface DecisionEvaluation {
  engine: "decisions" | "fallback";
  modelUsed: string;
  fallbackReason?: string;
  category: ProcurementCategory;
  clarityScore: number;
  clarityConfidence: number;
  isSpecClear: boolean;
  isSpecClearConfidence: number;
  hasEngineeringConflict: boolean;
  conflictConfidence: number;
  isRationalRequest: boolean;
  rationalConfidence: number;
  mentionsExistingAsset: boolean;
  missingFlags: {
    needsModelOrSpec: boolean;
    needsVoltageOrPower: boolean;
    needsQuantity: boolean;
    needsInvoicePref: boolean;
  };
  gateStatus: Exclude<SessionGateStatus, "confirmed_for_inquiry">;
}

export interface DraftProcurementSpec {
  itemName: string;
  searchKeyword: string;
  category: ProcurementCategory;
  brand: string | null;
  modelOrSku: string | null;
  voltageOrPower: string | null;
  interfaceOrSize: string | null;
  quantity: number | null;
  unit: string | null;
  needInvoice: "vat_special" | "vat_normal" | "no_requirement" | "unspecified";
  preferTmallOrOfficial: boolean;
  excludeKeywords: string[];
  budgetNote: string | null;
  targetZoneOrAsset: string | null;
  missingItems: string[];
  conflictWarnings: string[];
  measurementNotices: string[];
}

export type AssetLifecycleStatus =
  | "in_use"
  | "idle"
  | "repairing"
  | "lost"
  | "retired"
  | "returned";

export type AssetCategoryCode =
  | "power_ctrl"
  | "lab_instrument"
  | "hand_tool"
  | "consumable"
  | "office_facility";

export const ASSET_CATEGORY_META: Record<
  AssetCategoryCode,
  { idPrefix: string; label: string }
> = {
  power_ctrl: { idPrefix: "ELEC", label: "动力电气" },
  lab_instrument: { idPrefix: "LAB", label: "化验仪器" },
  hand_tool: { idPrefix: "TOOL", label: "工具工器具" },
  consumable: { idPrefix: "CONS", label: "耗材配件" },
  office_facility: { idPrefix: "FAC", label: "行政设施" },
};

export interface ExistingAssetSummary {
  id: string;
  name: string;
  category: string;
  categoryLabel: string;
  quantity: number;
  completenessStatus: string;
  lifecycleStatus: AssetLifecycleStatus;
  statusNote: string | null;
  sourceNote: string | null;
}

export interface DiscoveredAssetAction {
  action: "create_if_absent" | "update_quantity";
  matchAssetId: string | null;
  name: string;
  category: AssetCategoryCode;
  quantity: number;
  note: string;
}

export interface AssetEventNotice {
  type: "created" | "updated";
  name: string;
  quantity: number;
}

export interface ClarificationTurnResult {
  replyMarkdown: string;
  draftSpec: DraftProcurementSpec;
  quickReplies: string[];
  discoveredAssets: DiscoveredAssetAction[];
  interactionEngine: "interactions" | "generate_content_fallback";
  interactionModel: string;
  interactionId: string | null;
  interactionFallbackReason?: string;
}

export interface ProcurementSessionSummary {
  id: string;
  requesterOpenId: string;
  requesterName: string;
  title: string;
  category: ProcurementCategory;
  status: SessionGateStatus;
  lastInteractionId: string | null;
  latestDecision: DecisionEvaluation | null;
  draftSpec: DraftProcurementSpec | null;
  overrideConflict: boolean;
  overrideReason: string | null;
  createdAtUtc: string;
  updatedAtUtc: string;
}

export interface ProcurementMessageRecord {
  id: string;
  sessionId: string;
  role: "user" | "assistant";
  content: string;
  decisionSnapshot: DecisionEvaluation | null;
  interactionId: string | null;
  createdAtUtc: string;
}

export function nowIsoUtc(): string {
  return new Date().toISOString();
}

export function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
