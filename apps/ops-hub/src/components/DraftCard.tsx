import { Badge, Button, Card, Input, LoadingSpinner } from "@aquaponics/ui";
import { CheckCircle2, Plus, Trash2, AlertCircle } from "lucide-react";
import type { DraftLaborEntry, DraftLaborPayload, DurationMode } from "../types";

interface DraftCardProps {
  draft: DraftLaborPayload;
  today: string;
  yesterday: string;
  submitting: boolean;
  submitted: boolean;
  onChange: (next: DraftLaborPayload) => void;
  onSubmit: () => void;
}

function computeUnits(mode: DurationMode, hours: number): { hours: number; workUnits: number } {
  if (mode === "full_day") return { hours: 8, workUnits: 1 };
  if (mode === "half_day") return { hours: 4, workUnits: 0.5 };
  const h = Number.isFinite(hours) && hours > 0 ? Math.min(24, Math.max(0.5, hours)) : 8;
  return { hours: Math.round(h * 10) / 10, workUnits: Math.round((h / 8) * 1000) / 1000 };
}

export function DraftCard({
  draft,
  today,
  yesterday,
  submitting,
  submitted,
  onChange,
  onSubmit,
}: DraftCardProps) {
  const totalUnits = draft.entries.reduce((sum, e) => sum + e.workUnits, 0);

  const dateTag =
    draft.workDate === today
      ? "今天"
      : draft.workDate === yesterday
        ? "昨天补录"
        : "历史补录";

  const updateEntry = (idx: number, patch: Partial<DraftLaborEntry>) => {
    const nextEntries = draft.entries.map((entry, i) => {
      if (i !== idx) return entry;
      const merged = { ...entry, ...patch };
      const calc = computeUnits(merged.durationMode, merged.hours);
      return { ...merged, hours: calc.hours, workUnits: calc.workUnits };
    });
    onChange({ ...draft, entries: nextEntries, missingItems: [] });
  };

  const removeEntry = (idx: number) => {
    const nextEntries = draft.entries.filter((_, i) => i !== idx);
    onChange({ ...draft, entries: nextEntries });
  };

  const addEmptyEntry = () => {
    const nextEntries: DraftLaborEntry[] = [
      ...draft.entries,
      {
        tempId: `tmp_${Date.now()}`,
        workerName: "",
        matchedWorkerId: null,
        isNewWorker: true,
        zone: draft.entries[0]?.zone || "B2大棚",
        taskDesc: draft.entries[0]?.taskDesc || "",
        durationMode: "full_day",
        hours: 8,
        workUnits: 1,
      },
    ];
    onChange({ ...draft, entries: nextEntries });
  };

  const canSubmit =
    !submitted &&
    !submitting &&
    draft.entries.length > 0 &&
    draft.entries.every(
      (e) =>
        e.workerName.trim() &&
        e.zone.trim() &&
        e.taskDesc.trim() &&
        (!e.isNewWorker || Boolean(e.newWorkerPhone?.trim() || e.newWorkerIdCard?.trim())),
    ) &&
    draft.missingItems.length === 0;

  return (
    <Card className="border-primary/30 bg-accent/40 p-4 shadow-sm">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-foreground">待确认用工清单</span>
          <Badge variant="outline" className="border-primary/40 bg-card text-primary">
            {draft.workDate} · {dateTag}
          </Badge>
          <Badge variant="secondary">
            {draft.entries.length} 人次 / {Math.round(totalUnits * 100) / 100} 人天
          </Badge>
        </div>
        {submitted && (
          <Badge className="bg-emerald-600 text-white">
            <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
            已记入台账
          </Badge>
        )}
      </div>

      {draft.missingItems.length > 0 && (
        <div className="mb-3 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <div>
            <span className="font-medium">还需补充：</span>
            {draft.missingItems.join("；")}
          </div>
        </div>
      )}

      <div className="space-y-2">
        {draft.entries.map((entry, idx) => (
          <div
            key={entry.tempId}
            className="grid grid-cols-1 gap-2 rounded-lg border border-border bg-card p-2.5 sm:grid-cols-12 sm:items-center"
          >
            <div className="sm:col-span-2">
              <Input
                value={entry.workerName}
                disabled={submitted}
                placeholder="工人姓名"
                onChange={(e) => updateEntry(idx, { workerName: e.target.value })}
                className="h-8 text-xs"
              />
            </div>
            <div className="sm:col-span-2">
              <Input
                value={entry.zone}
                disabled={submitted}
                placeholder="工作区域"
                onChange={(e) => updateEntry(idx, { zone: e.target.value })}
                className="h-8 text-xs"
              />
            </div>
            <div className="sm:col-span-4">
              <Input
                value={entry.taskDesc}
                disabled={submitted}
                placeholder="具体工作内容"
                onChange={(e) => updateEntry(idx, { taskDesc: e.target.value })}
                className="h-8 text-xs"
              />
            </div>
            <div className="flex items-center gap-1.5 sm:col-span-3">
              <select
                disabled={submitted}
                value={entry.durationMode}
                onChange={(e) =>
                  updateEntry(idx, { durationMode: e.target.value as DurationMode })
                }
                className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
              >
                <option value="full_day">全天 (1工)</option>
                <option value="half_day">半天 (0.5工)</option>
                <option value="hourly">按小时</option>
              </select>
              {entry.durationMode === "hourly" && (
                <Input
                  type="number"
                  step="0.5"
                  min="0.5"
                  max="24"
                  disabled={submitted}
                  value={entry.hours}
                  onChange={(e) =>
                    updateEntry(idx, { hours: Number.parseFloat(e.target.value) || 1 })
                  }
                  className="h-8 w-16 text-xs"
                />
              )}
              <span className="shrink-0 text-xs text-muted-foreground">{entry.workUnits}工</span>
            </div>
            <div className="flex justify-end sm:col-span-1">
              {!submitted && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => removeEntry(idx)}
                  className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              )}
            </div>
            {entry.isNewWorker && (
              <div className="flex flex-wrap items-center gap-2 border-t border-amber-500/20 pt-2 sm:col-span-12">
                <Badge variant="outline" className="border-amber-500/30 bg-amber-500/15 text-[10px] text-amber-700 dark:text-amber-300">
                  新人建档必填（至少填一项）
                </Badge>
                <Input
                  value={entry.newWorkerPhone ?? ""}
                  disabled={submitted}
                  placeholder="手机号（11位）"
                  onChange={(e) => updateEntry(idx, { newWorkerPhone: e.target.value })}
                  className="h-7 w-40 text-xs"
                />
                <Input
                  value={entry.newWorkerIdCard ?? ""}
                  disabled={submitted}
                  placeholder="身份证号（18位）"
                  onChange={(e) => updateEntry(idx, { newWorkerIdCard: e.target.value })}
                  className="h-7 w-48 text-xs"
                />
              </div>
            )}
          </div>
        ))}
      </div>

      {draft.tomorrowPlan && (
        <div className="mt-2.5 rounded-lg border border-border bg-card px-3 py-2 text-xs text-foreground">
          <div>
            <span className="font-medium text-primary">
              明日用工计划（{draft.tomorrowPlan.planDate}）：
            </span>
            {draft.tomorrowPlan.plannedHeadcount === 0
              ? "明日暂不安排临时工（0 人）"
              : `预计 ${draft.tomorrowPlan.plannedHeadcount} 人${draft.tomorrowPlan.planNote ? ` — ${draft.tomorrowPlan.planNote}` : ""}`}
          </div>
          {draft.tomorrowPlan.plannedWorkers && draft.tomorrowPlan.plannedWorkers.length > 0 && (
            <div className="mt-1 text-muted-foreground">
              <span className="font-medium">拟派人员：</span>
              {draft.tomorrowPlan.plannedWorkers.join("、")}
            </div>
          )}
        </div>
      )}

      {!submitted && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={addEmptyEntry}
            className="h-8 text-xs"
          >
            <Plus className="mr-1 h-3.5 w-3.5" />
            添加一行
          </Button>
          <div className="flex items-center gap-3">
            <span className="text-xs text-muted-foreground">也可直接回复“确认提交”</span>
            <Button
              type="button"
              size="sm"
              disabled={!canSubmit}
              onClick={onSubmit}
              className="h-8 bg-emerald-600 text-xs text-white hover:bg-emerald-700"
            >
              {submitting && <LoadingSpinner size="sm" className="mr-1.5 text-white" />}
              {submitting ? "正在记入..." : "确认提交入账"}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
