import { LoadingOverlay, LoadingSpinner } from "@aquaponics/ui";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Lock,
  Ruler,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { useState } from "react";
import type { ProcurementSessionSummary } from "../types";

const CATEGORY_LABELS: Record<string, string> = {
  electrical_plc: "电气 / PLC 控制柜",
  hydraulic_pump_pipe: "水动力 / 泵阀管件",
  sensor_iot: "传感器 / 物联网",
  greenhouse_structure: "大棚结构 / 农资",
  consumable_general: "通用五金 / 耗材",
  unclear: "待明确品类",
};

const INVOICE_LABELS: Record<string, string> = {
  vat_special: "增值税专用发票",
  vat_normal: "增值税普通发票",
  no_requirement: "无开票要求",
  unspecified: "待明确",
};

interface SpecPanelProps {
  session: ProcurementSessionSummary | null;
  loading?: boolean;
  readOnly?: boolean;
  confirming: boolean;
  onConfirm: (overrideConflict: boolean, overrideReason: string) => Promise<void>;
}

export function SpecPanel({
  session,
  loading = false,
  readOnly = false,
  confirming,
  onConfirm,
}: SpecPanelProps) {
  const [overrideChecked, setOverrideChecked] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");

  if (!session) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-6 text-center text-muted-foreground">
        <ClipboardCheck className="mb-3 h-10 w-10 opacity-40" />
        <p className="text-sm font-medium text-foreground">结构化《采购规格书》</p>
        <p className="mt-1 text-xs">发起采购需求后，此处将实时展示判别评分、工程冲突与规格书。</p>
      </div>
    );
  }

  const decision = session.latestDecision;
  const spec = session.draftSpec;
  const isConfirmed = session.status === "confirmed_for_inquiry";
  const isConflict = session.status === "conflict_warning";
  const isReady = session.status === "ready";
  const canConfirm =
    !isConfirmed &&
    Boolean(spec) &&
    (isReady || (isConflict && overrideChecked && overrideReason.trim().length >= 2));

  return (
    <div className="relative flex h-full flex-col overflow-y-auto p-5">
      <LoadingOverlay
        visible={confirming}
        scene="db-write"
        label="正在保存并提交采购需求..."
        description="请稍候，正在为您生成正式采购单据"
      />
      <LoadingOverlay
        visible={loading && !confirming}
        scene="db-read"
        label="正在加载规格明细..."
      />
      <div className="mb-4 flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Sparkles className="h-4 w-4 text-primary" />
          采购规格确认单
        </h2>
        <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium text-secondary-foreground">
          {CATEGORY_LABELS[session.category] ?? session.category}
        </span>
      </div>

      {/* 需求完整度指示条 */}
      {decision && (
        <div className="mb-4 rounded-xl border border-border bg-muted/50 p-3.5">
          <div className="mb-2 flex items-center justify-between text-xs">
            <span className="font-medium text-foreground">需求清晰度</span>
            <span className="font-mono font-semibold text-foreground">
              {decision.clarityScore.toFixed(1)} / 5.0
            </span>
          </div>
          <div className="mb-2.5 h-2 w-full overflow-hidden rounded-full bg-secondary">
            <div
              className={`h-full transition-all ${
                decision.clarityScore >= 4
                  ? "bg-emerald-500"
                  : decision.clarityScore >= 2.5
                    ? "bg-amber-500"
                    : "bg-red-500"
              }`}
              style={{ width: `${Math.min(100, Math.max(8, (decision.clarityScore / 5) * 100))}%` }}
            />
          </div>
          <div className="flex flex-wrap gap-1.5 text-[11px]">
            <span
              className={`rounded-md px-2 py-0.5 font-medium ${
                decision.isSpecClear
                  ? "bg-accent text-accent-foreground"
                  : "bg-amber-500/15 text-amber-700 dark:text-amber-300"
              }`}
            >
              规格可询价：{decision.isSpecClear ? "是" : "否"} ({Math.round(decision.isSpecClearConfidence * 100)}%)
            </span>
            <span
              className={`rounded-md px-2 py-0.5 font-medium ${
                decision.hasEngineeringConflict
                  ? "bg-destructive/15 text-destructive"
                  : "bg-accent text-accent-foreground"
              }`}
            >
              工程冲突：{decision.hasEngineeringConflict ? "有冲突" : "无冲突"}
            </span>
            <span
              className={`rounded-md px-2 py-0.5 font-medium ${
                decision.isRationalRequest
                  ? "bg-secondary text-secondary-foreground"
                  : "bg-destructive/15 text-destructive"
              }`}
            >
              合理性：{decision.isRationalRequest ? "合理" : "存疑"}
            </span>
          </div>
        </div>
      )}

      {/* 工程冲突红色警示 */}
      {(isConflict || (spec && spec.conflictWarnings.length > 0)) && (
        <div className="mb-4 rounded-xl border border-destructive/30 bg-destructive/10 p-3.5 text-xs text-destructive">
          <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-destructive">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            检测到基地工程规范冲突 / 合理性警示
          </div>
          <ul className="list-disc space-y-1 pl-4">
            {spec && spec.conflictWarnings.length > 0 ? (
              spec.conflictWarnings.map((w, i) => <li key={i}>{w}</li>)
            ) : (
              <li>当前需求与光明基地电气/水路/生物安全规范存在冲突，请结合左侧顾问建议调整。</li>
            )}
          </ul>
        </div>
      )}

      {/* 现场实测数据缺失提醒 */}
      {spec && spec.measurementNotices.length > 0 && (
        <div className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-700 dark:text-amber-300">
          <div className="mb-1 flex items-center gap-1.5 font-semibold">
            <Ruler className="h-4 w-4 shrink-0" />
            现场实测数据待复核提醒
          </div>
          <ul className="list-disc space-y-1 pl-4">
            {spec.measurementNotices.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        </div>
      )}

      {/* 结构化采购规格书详情 */}
      {spec && (
        <div className="mb-4 space-y-2.5 rounded-xl border border-border bg-card p-4 text-xs">
          <div className="border-b border-border pb-2">
            <div className="text-[11px] text-muted-foreground">标准化品名</div>
            <div className="mt-0.5 text-sm font-semibold text-foreground">{spec.itemName}</div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <span className="text-muted-foreground">淘宝搜索词：</span>
              <div className="mt-0.5 font-mono font-medium text-primary">{spec.searchKeyword}</div>
            </div>
            <div>
              <span className="text-muted-foreground">品牌 / 型号：</span>
              <div className="mt-0.5 font-medium text-foreground">
                {[spec.brand, spec.modelOrSku].filter(Boolean).join(" ") || "待补充"}
              </div>
            </div>
            <div>
              <span className="text-muted-foreground">供电 / 功率：</span>
              <div className="mt-0.5 font-medium text-foreground">{spec.voltageOrPower || "待补充 / 不适用"}</div>
            </div>
            <div>
              <span className="text-muted-foreground">接口 / 口径 / 尺寸：</span>
              <div className="mt-0.5 font-medium text-foreground">{spec.interfaceOrSize || "待补充"}</div>
            </div>
            <div>
              <span className="text-muted-foreground">采购数量：</span>
              <div className="mt-0.5 font-medium text-foreground">
                {spec.quantity ? `${spec.quantity} ${spec.unit ?? ""}` : "待补充"}
              </div>
            </div>
            <div>
              <span className="text-muted-foreground">开票要求：</span>
              <div className="mt-0.5 font-medium text-foreground">
                {INVOICE_LABELS[spec.needInvoice] ?? spec.needInvoice}
              </div>
            </div>
          </div>

          <div>
            <span className="text-muted-foreground">淘宝自动排雷词：</span>
            <div className="mt-1 flex flex-wrap gap-1">
              {spec.excludeKeywords.map((kw, idx) => (
                <span
                  key={idx}
                  className="rounded bg-secondary px-1.5 py-0.5 text-[11px] text-secondary-foreground"
                >
                  -{kw}
                </span>
              ))}
            </div>
          </div>

          {spec.missingItems.length > 0 && (
            <div className="rounded-lg border border-amber-500/20 bg-amber-500/10 p-2.5">
              <div className="mb-1 flex items-center gap-1 font-medium text-amber-700 dark:text-amber-300">
                <AlertTriangle className="h-3.5 w-3.5" />
                仍待澄清项
              </div>
              <div className="flex flex-wrap gap-1">
                {spec.missingItems.map((m, i) => (
                  <span key={i} className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[11px] text-amber-700 dark:text-amber-300">
                    {m}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 门禁确认操作区 */}
      <div className="mt-auto border-t border-border pt-4">
        {isConfirmed ? (
          <div className="flex items-center gap-2 rounded-xl border border-primary/30 bg-accent p-3 text-xs font-medium text-accent-foreground">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            已确认规格！本单据已提交等待后续询价。
          </div>
        ) : readOnly ? (
          <div className="flex items-center gap-2 rounded-xl border border-border bg-muted p-3 text-xs text-muted-foreground">
            <Lock className="h-4 w-4 shrink-0 text-muted-foreground" />
            只读参考视图：仅会话发起人可确认提交入队。
          </div>
        ) : (
          <>
            {isConflict && (
              <div className="mb-3 space-y-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs">
                <label className="flex cursor-pointer items-start gap-2 text-destructive">
                  <input
                    type="checkbox"
                    checked={overrideChecked}
                    onChange={(e) => setOverrideChecked(e.target.checked)}
                    className="mt-0.5 rounded border-destructive"
                  />
                  <span>我已知晓上述工程规范冲突，因现场特殊需求仍强制按此规格确认</span>
                </label>
                {overrideChecked && (
                  <input
                    type="text"
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                    placeholder="请简述例外原因（必填，如：用于独立临时测试台）"
                    className="w-full rounded-lg border border-destructive/40 bg-background px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-destructive"
                  />
                )}
              </div>
            )}

            <button
              type="button"
              disabled={!canConfirm || confirming}
              onClick={() => onConfirm(overrideChecked, overrideReason)}
              className={`flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition ${
                canConfirm
                  ? "bg-primary text-primary-foreground hover:bg-primary/90"
                  : "cursor-not-allowed bg-muted text-muted-foreground"
              }`}
            >
              {confirming ? (
                <LoadingSpinner size="sm" className="text-white" />
              ) : canConfirm ? (
                <CheckCircle2 className="h-4 w-4" />
              ) : (
                <Lock className="h-4 w-4" />
              )}
              {confirming
                ? "正在写入待询价队列..."
                : isReady
                  ? "确认《采购规格书》，进入待询价队列"
                  : isConflict
                    ? "勾选忽略冲突后可强制确认"
                    : "需求清晰度未达标，请先在左侧继续澄清"}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
