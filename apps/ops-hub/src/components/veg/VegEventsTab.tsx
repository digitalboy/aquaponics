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
} from "@aquaponics/ui";
import { AlertTriangle, Trash2 } from "lucide-react";
import { useState } from "react";
import type { VegEventType } from "../../veg-types";
import { EVENT_TYPE_LABELS, type VegOverviewResponse } from "./vegLabels";

interface VegEventsTabProps {
  data: VegOverviewResponse | null;
  saving: boolean;
  setSaving: (v: boolean) => void;
  setErrorMsg: (msg: string) => void;
  onSuccess: (msg: string) => Promise<void>;
  onSoftDelete: (kind: "events", id: string, label: string) => Promise<void>;
}

export function VegEventsTab({
  data,
  saving,
  setSaving,
  setErrorMsg,
  onSuccess,
  onSoftDelete,
}: VegEventsTabProps) {
  const [eventType, setEventType] = useState<VegEventType>("pest");
  const [eventTargetMode, setEventTargetMode] = useState<"raceway" | "container">("raceway");
  const [eventAssetId, setEventAssetId] = useState(() => data?.raceways[0]?.id ?? "");
  const [eventContainerId, setEventContainerId] = useState(() => data?.containers[0]?.id ?? "");
  const [eventBatchId, setEventBatchId] = useState("");
  const [eventRangeStart, setEventRangeStart] = useState("");
  const [eventRangeEnd, setEventRangeEnd] = useState("");
  const [eventSlotLabel, setEventSlotLabel] = useState("");
  const [eventNote, setEventNote] = useState("");
  const [autoPlaceholder, setAutoPlaceholder] = useState(true);
  const [placeholderCrop, setPlaceholderCrop] = useState("");
  const [partialClearOnly, setPartialClearOnly] = useState(false);

  const effectiveAssetId = eventAssetId || data?.raceways[0]?.id || "";
  const effectiveContainerId = eventContainerId || data?.containers[0]?.id || "";
  const selectedRaceway = (data?.raceways ?? []).find((r) => r.id === effectiveAssetId);

  const candidateBatchesAtTarget = (data?.batches ?? []).filter((b) =>
    (b.allocations ?? []).some((a) =>
      eventTargetMode === "raceway"
        ? a.assetId === effectiveAssetId
        : a.containerId === effectiveContainerId,
    ),
  );

  const handleCreateEvent = async () => {
    setSaving(true);
    setErrorMsg("");
    try {
      const res = await fetch("/api/veg/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventType,
          batchId: eventBatchId || null,
          assetId: eventTargetMode === "raceway" ? effectiveAssetId || null : null,
          containerId: eventTargetMode === "container" ? effectiveContainerId || null : null,
          rangeStartM: eventRangeStart !== "" ? Number(eventRangeStart) : null,
          rangeEndM: eventRangeEnd !== "" ? Number(eventRangeEnd) : null,
          slotLabel: eventSlotLabel,
          rawNote: eventNote,
          autoCreatePlaceholderBatch: autoPlaceholder,
          placeholderCropName: placeholderCrop,
          clearMode: eventType === "clear" && partialClearOnly ? "partial_only" : "full_batch",
        }),
      });
      const json = (await res.json()) as { autoCreatedBatchId?: string | null; error?: string };
      if (!res.ok) throw new Error(json.error || "记录提交失败");
      setEventNote("");
      setEventBatchId("");
      setEventRangeStart("");
      setEventRangeEnd("");
      setEventSlotLabel("");
      setPartialClearOnly(false);
      await onSuccess(
        json.autoCreatedBatchId ? "已记录情况，并自动建了一条待补全占位批次" : "已记录现场情况",
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "提交失败");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <AlertTriangle className="h-4 w-4 text-amber-500" />
            记一条异常或现场情况（虫害 / 枯萎 / 死苗 / 盘点）
          </CardTitle>
          <CardDescription>
            不管这批菜以后收不收，发现问题直接按花盆或菜池编号记下来
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="space-y-1">
            <Label>情况类型</Label>
            <select
              className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={eventType}
              onChange={(e) => setEventType(e.target.value as VegEventType)}
            >
              <option value="pest">发现虫害</option>
              <option value="disease_wilt">枯萎 / 病害</option>
              <option value="dead">死苗损耗</option>
              <option value="count_check">现场盘点</option>
              <option value="clear">清池 / 清盆</option>
              <option value="note">普通备注</option>
            </select>
          </div>

          <div className="space-y-1">
            <Label>位置类型</Label>
            <select
              className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={eventTargetMode}
              onChange={(e) => setEventTargetMode(e.target.value as "raceway" | "container")}
            >
              <option value="raceway">水培菜池</option>
              <option value="container">育苗花盆 / 基质槽</option>
            </select>
          </div>

          {eventTargetMode === "raceway" ? (
            <div className="space-y-1">
              <Label>
                选择菜池
                {selectedRaceway ? `（总长 ${selectedRaceway.maxLengthM} 米）` : ""}
              </Label>
              <select
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={effectiveAssetId}
                onChange={(e) => {
                  setEventAssetId(e.target.value);
                  setEventBatchId("");
                }}
              >
                {(data?.raceways ?? []).map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="space-y-1">
              <Label>选择花盆 / 容器</Label>
              <select
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={effectiveContainerId}
                onChange={(e) => {
                  setEventContainerId(e.target.value);
                  setEventBatchId("");
                }}
              >
                {(data?.containers ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code}（{c.name}）
                  </option>
                ))}
              </select>
            </div>
          )}

          {candidateBatchesAtTarget.length > 0 && (
            <div className="space-y-1">
              <Label>对应哪批菜（该位置当前有 {candidateBatchesAtTarget.length} 批）</Label>
              <select
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={eventBatchId}
                onChange={(e) => setEventBatchId(e.target.value)}
              >
                <option value="">自动按米数范围匹配</option>
                {candidateBatchesAtTarget.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.cropName} ({b.batchCode})
                  </option>
                ))}
              </select>
            </div>
          )}

          {eventTargetMode === "raceway" && (
            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1">
                <Label>起始米</Label>
                <Input
                  type="number"
                  placeholder="0"
                  value={eventRangeStart}
                  onChange={(e) => setEventRangeStart(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label>结束米</Label>
                <Input
                  type="number"
                  placeholder="4"
                  value={eventRangeEnd}
                  onChange={(e) => setEventRangeEnd(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label>位置描述</Label>
                <Input
                  placeholder="东头"
                  value={eventSlotLabel}
                  onChange={(e) => setEventSlotLabel(e.target.value)}
                />
              </div>
            </div>
          )}

          <div className="space-y-1 sm:col-span-2">
            <Label>具体情况说明 *</Label>
            <Input
              placeholder="如：东头 2~6 米西洋菜叶片发黄枯萎，根部有点发黑"
              value={eventNote}
              onChange={(e) => setEventNote(e.target.value)}
            />
          </div>

          <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
            {eventType === "clear" ? (
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={partialClearOnly}
                  onChange={(e) => setPartialClearOnly(e.target.checked)}
                />
                仅记录局部清理（不关闭整批，剩余菜继续长）
              </label>
            ) : (
              <>
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={autoPlaceholder}
                    onChange={(e) => setAutoPlaceholder(e.target.checked)}
                  />
                  如果该位置还没建档，自动生成“待补全来源”占位批次
                </label>
                {autoPlaceholder && (
                  <Input
                    className="h-8 w-44 text-xs"
                    placeholder="蔬菜名(选填，如西洋菜)"
                    value={placeholderCrop}
                    onChange={(e) => setPlaceholderCrop(e.target.value)}
                  />
                )}
              </>
            )}
          </div>

          <div className="flex items-end">
            <Button
              type="button"
              disabled={saving || !eventNote.trim()}
              onClick={() => void handleCreateEvent()}
              className="w-full"
            >
              提交记录
            </Button>
          </div>
        </CardContent>
      </Card>

      <div className="space-y-2">
        {(data?.events ?? []).map((ev) => (
          <Card key={ev.id}>
            <CardContent className="flex flex-col gap-1 p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Badge
                    variant={
                      ev.severity === "critical" || ev.severity === "warn"
                        ? "destructive"
                        : "secondary"
                    }
                  >
                    {EVENT_TYPE_LABELS[ev.eventType]}
                  </Badge>
                  <span className="font-medium">
                    {ev.assetId || ev.containerId || "未指定位置"}
                    {ev.rangeStartM !== null || ev.rangeEndM !== null
                      ? ` (${ev.rangeStartM ?? 0}~${ev.rangeEndM ?? "?"}米)`
                      : ""}
                    {ev.slotLabel ? ` · ${ev.slotLabel}` : ""}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">
                    {ev.recorderName} · {ev.occurredAtUtc.slice(0, 10)}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 px-1.5 text-muted-foreground hover:text-destructive"
                    disabled={saving}
                    onClick={() =>
                      void onSoftDelete(
                        "events",
                        ev.id,
                        `${EVENT_TYPE_LABELS[ev.eventType]} - ${ev.rawNote.slice(0, 12)}`,
                      )
                    }
                    title="作废该条记录"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
              <div className="text-xs text-foreground/90">{ev.rawNote}</div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
