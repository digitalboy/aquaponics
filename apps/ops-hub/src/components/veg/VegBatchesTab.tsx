import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
  LoadingSpinner,
} from "@aquaponics/ui";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import type { VegCultivationMode, VegDatePrecision } from "../../veg-types";
import {
  COMPLETENESS_META,
  CULTIVATION_LABELS,
  type VegOverviewResponse,
} from "./vegLabels";

interface VegBatchesTabProps {
  today: string;
  data: VegOverviewResponse | null;
  saving: boolean;
  setSaving: (v: boolean) => void;
  setErrorMsg: (msg: string) => void;
  onSuccess: (msg: string) => Promise<void>;
  onSoftDelete: (kind: "batches", id: string, label: string) => Promise<void>;
}

export function VegBatchesTab({
  today,
  data,
  saving,
  setSaving,
  setErrorMsg,
  onSuccess,
  onSoftDelete,
}: VegBatchesTabProps) {
  const [cropName, setCropName] = useState("");
  const [cultivationMode, setCultivationMode] = useState<VegCultivationMode>("brush_bed");
  const [sourceProcurementId, setSourceProcurementId] = useState("");
  const [parentBatchId, setParentBatchId] = useState("");
  const [startedDateApprox, setStartedDateApprox] = useState(today || "");
  const [datePrecision, setDatePrecision] = useState<VegDatePrecision>("exact");
  const [targetType, setTargetType] = useState<"asset_raceway" | "veg_container">("asset_raceway");
  const [targetAssetId, setTargetAssetId] = useState(() => data?.raceways[0]?.id ?? "");
  const [targetContainerId, setTargetContainerId] = useState(() => data?.containers[0]?.id ?? "");
  const [rangeStartM, setRangeStartM] = useState("");
  const [rangeEndM, setRangeEndM] = useState("");
  const [slotLabel, setSlotLabel] = useState("");
  const [boardCount, setBoardCount] = useState("");
  const [batchNote, setBatchNote] = useState("");

  const [enrichingBatchId, setEnrichingBatchId] = useState<string | null>(null);
  const [enrichProcId, setEnrichProcId] = useState("");
  const [enrichParentId, setEnrichParentId] = useState("");
  const [enrichDate, setEnrichDate] = useState("");
  const [enrichPrecision, setEnrichPrecision] = useState<VegDatePrecision>("approx");

  const effectiveAssetId = targetAssetId || data?.raceways[0]?.id || "";
  const effectiveContainerId = targetContainerId || data?.containers[0]?.id || "";
  const selectedRaceway = (data?.raceways ?? []).find((r) => r.id === effectiveAssetId);

  const handleCreateBatch = async () => {
    setSaving(true);
    setErrorMsg("");
    try {
      const res = await fetch("/api/veg/batches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cropName,
          cultivationMode,
          sourceProcurementId: sourceProcurementId || null,
          parentBatchId: parentBatchId || null,
          startedDateApprox: datePrecision === "unknown" ? null : startedDateApprox || null,
          datePrecision,
          note: batchNote,
          allocation:
            targetType === "asset_raceway" && effectiveAssetId
              ? {
                  targetType: "asset_raceway",
                  assetId: effectiveAssetId,
                  rangeStartM: rangeStartM !== "" ? Number(rangeStartM) : null,
                  rangeEndM: rangeEndM !== "" ? Number(rangeEndM) : null,
                  slotLabel,
                  boardCount: boardCount !== "" ? Number(boardCount) : null,
                }
              : targetType === "veg_container" && effectiveContainerId
                ? {
                    targetType: "veg_container",
                    containerId: effectiveContainerId,
                    slotLabel,
                  }
                : null,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "登记种植批次失败");
      setCropName("");
      setRangeStartM("");
      setRangeEndM("");
      setSlotLabel("");
      setBoardCount("");
      setBatchNote("");
      await onSuccess("已登记在长批次");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "登记失败");
    } finally {
      setSaving(false);
    }
  };

  const handleEnrichBatch = async (batchId: string) => {
    setSaving(true);
    setErrorMsg("");
    try {
      const res = await fetch(`/api/veg/batches/${encodeURIComponent(batchId)}/enrich`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceProcurementId: enrichProcId || null,
          parentBatchId: enrichParentId || null,
          startedDateApprox: enrichDate || null,
          datePrecision: enrichDate ? enrichPrecision : "unknown",
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "补全失败");
      setEnrichingBatchId(null);
      await onSuccess("已补全批次来源与日期");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "补全失败");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">登记一批菜 / 现场盘点补录</CardTitle>
          <CardDescription>
            不知道哪家买的或哪天种的，可以先留空保存，以后问清楚了再点“补充来源”
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="space-y-1">
            <Label>蔬菜名称 *</Label>
            <Input
              placeholder="如：西洋菜、奶油生菜"
              value={cropName}
              onChange={(e) => setCropName(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label>种植方式</Label>
            <select
              className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={cultivationMode}
              onChange={(e) => setCultivationMode(e.target.value as VegCultivationMode)}
            >
              <option value="brush_bed">水培毛刷压根（西洋菜等）</option>
              <option value="floating_board">水培浮板</option>
              <option value="nursery_pot">育苗花盆</option>
              <option value="substrate">基质栽培</option>
              <option value="unknown">暂不确定</option>
            </select>
          </div>
          <div className="space-y-1">
            <Label>放在哪里</Label>
            <select
              className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={targetType}
              onChange={(e) => setTargetType(e.target.value as "asset_raceway" | "veg_container")}
            >
              <option value="asset_raceway">水培菜池</option>
              <option value="veg_container">育苗花盆 / 基质槽</option>
            </select>
          </div>

          {targetType === "asset_raceway" ? (
            <>
              <div className="space-y-1">
                <Label>
                  选择菜池
                  {selectedRaceway ? `（总长 ${selectedRaceway.maxLengthM} 米）` : ""}
                </Label>
                <select
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                  value={effectiveAssetId}
                  onChange={(e) => setTargetAssetId(e.target.value)}
                >
                  {(data?.raceways ?? []).map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label>起始米数</Label>
                  <Input
                    type="number"
                    min={0}
                    max={selectedRaceway?.maxLengthM ?? 36}
                    step="0.5"
                    placeholder="0"
                    value={rangeStartM}
                    onChange={(e) => setRangeStartM(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label>结束米数</Label>
                  <Input
                    type="number"
                    min={0}
                    max={selectedRaceway?.maxLengthM ?? 36}
                    step="0.5"
                    placeholder={String(selectedRaceway?.maxLengthM ?? 10)}
                    value={rangeEndM}
                    onChange={(e) => setRangeEndM(e.target.value)}
                  />
                </div>
              </div>
              <div className="space-y-1">
                <Label>浮板数 / 口语位置</Label>
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    type="number"
                    placeholder="板数(选填)"
                    value={boardCount}
                    onChange={(e) => setBoardCount(e.target.value)}
                  />
                  <Input
                    placeholder="如 东头"
                    value={slotLabel}
                    onChange={(e) => setSlotLabel(e.target.value)}
                  />
                </div>
              </div>
            </>
          ) : (
            <div className="space-y-1 sm:col-span-2">
              <Label>选择育苗花盆 / 容器</Label>
              <select
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={effectiveContainerId}
                onChange={(e) => setTargetContainerId(e.target.value)}
              >
                {(data?.containers ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code}（{c.name}）
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="space-y-1">
            <Label>来源进货单（选填）</Label>
            <select
              className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={sourceProcurementId}
              onChange={(e) => setSourceProcurementId(e.target.value)}
            >
              <option value="">暂不清楚 / 稍后补全</option>
              {(data?.procurements ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.supplierName} - {p.itemName} ({p.arrivedDateApprox || "未知日期"})
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <Label>上游育苗批次（选填）</Label>
            <select
              className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={parentBatchId}
              onChange={(e) => setParentBatchId(e.target.value)}
            >
              <option value="">无 / 直接定植或稍后补</option>
              {(data?.batches ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.batchCode} ({b.cropName})
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <Label>种植时间精度</Label>
            <div className="grid grid-cols-2 gap-2">
              <select
                className="flex h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                value={datePrecision}
                onChange={(e) => setDatePrecision(e.target.value as VegDatePrecision)}
              >
                <option value="exact">精确日期</option>
                <option value="approx">大概时间</option>
                <option value="unknown">暂不清楚</option>
              </select>
              {datePrecision !== "unknown" && (
                <Input
                  type="date"
                  value={startedDateApprox}
                  onChange={(e) => setStartedDateApprox(e.target.value)}
                />
              )}
            </div>
          </div>

          <div className="space-y-1 sm:col-span-2">
            <Label>备注</Label>
            <Input
              placeholder="如：从1~3号育苗盆混移过来"
              value={batchNote}
              onChange={(e) => setBatchNote(e.target.value)}
            />
          </div>
          <div className="flex items-end">
            <Button
              type="button"
              disabled={saving || !cropName.trim()}
              onClick={() => void handleCreateBatch()}
              className="w-full"
            >
              {saving ? (
                <LoadingSpinner size="sm" className="mr-1.5" />
              ) : (
                <Plus className="mr-1.5 h-4 w-4" />
              )}
              保存批次
            </Button>
          </div>
        </CardContent>
      </Card>

      <div className="space-y-2">
        {(data?.batches ?? []).map((b) => {
          const meta = COMPLETENESS_META[b.completenessStatus];
          const isEnriching = enrichingBatchId === b.id;
          return (
            <Card key={b.id}>
              <CardContent className="space-y-2 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{b.cropName}</span>
                    <span className="text-xs text-muted-foreground">{b.batchCode}</span>
                    <Badge variant="outline">{CULTIVATION_LABELS[b.cultivationMode]}</Badge>
                    <Badge variant={meta.variant}>{meta.label}</Badge>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {b.completenessStatus !== "complete" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setEnrichingBatchId(isEnriching ? null : b.id);
                          setEnrichProcId(b.sourceProcurementId ?? "");
                          setEnrichParentId(b.parentBatchId ?? "");
                          setEnrichDate(b.startedDateApprox ?? "");
                        }}
                      >
                        {isEnriching ? "收起" : "补充来源 / 日期"}
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="text-muted-foreground hover:text-destructive"
                      disabled={saving}
                      onClick={() =>
                        void onSoftDelete("batches", b.id, `${b.cropName} (${b.batchCode})`)
                      }
                      title="作废该条批次"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
                <div className="text-xs text-muted-foreground">
                  位置：
                  {(b.allocations ?? []).length === 0
                    ? "未分配具体位置"
                    : (b.allocations ?? [])
                        .map((a) => {
                          const loc = a.assetId || a.containerId || "未知";
                          const range =
                            a.rangeStartM !== null || a.rangeEndM !== null
                              ? ` (${a.rangeStartM ?? 0}~${a.rangeEndM ?? "?"}米)`
                              : "";
                          const slot = a.slotLabel ? ` ${a.slotLabel}` : "";
                          const boards = a.boardCount ? ` · ${a.boardCount}块浮板` : "";
                          return `${loc}${range}${slot}${boards}`;
                        })
                        .join("；")}
                  {" · "}种植日期：
                  {b.datePrecision === "unknown"
                    ? "暂不清楚"
                    : `${b.startedDateApprox ?? "未填"}${b.datePrecision === "approx" ? " (大概)" : ""}`}
                </div>
                {b.note && <div className="text-xs text-foreground/80">备注：{b.note}</div>}

                {isEnriching && (
                  <div className="mt-2 grid gap-2 rounded-md border border-border bg-muted/40 p-3 sm:grid-cols-3">
                    <div className="space-y-1">
                      <Label className="text-xs">关联采购进货</Label>
                      <select
                        className="flex h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
                        value={enrichProcId}
                        onChange={(e) => setEnrichProcId(e.target.value)}
                      >
                        <option value="">不关联</option>
                        {(data?.procurements ?? []).map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.supplierName} - {p.itemName}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">关联上游育苗批次</Label>
                      <select
                        className="flex h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
                        value={enrichParentId}
                        onChange={(e) => setEnrichParentId(e.target.value)}
                      >
                        <option value="">无</option>
                        {(data?.batches ?? [])
                          .filter((other) => other.id !== b.id)
                          .map((other) => (
                            <option key={other.id} value={other.id}>
                              {other.batchCode} ({other.cropName})
                            </option>
                          ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">大概种植日期</Label>
                      <div className="flex gap-1.5">
                        <Input
                          type="date"
                          className="h-8 text-xs"
                          value={enrichDate}
                          onChange={(e) => setEnrichDate(e.target.value)}
                        />
                        <select
                          className="h-8 rounded-md border border-input bg-background px-1.5 text-xs"
                          value={enrichPrecision}
                          onChange={(e) =>
                            setEnrichPrecision(e.target.value as VegDatePrecision)
                          }
                        >
                          <option value="approx">大概</option>
                          <option value="exact">精确</option>
                        </select>
                        <Button
                          type="button"
                          size="sm"
                          className="h-8"
                          disabled={saving}
                          onClick={() => void handleEnrichBatch(b.id)}
                        >
                          保存
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
