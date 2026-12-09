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
  LoadingState,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@aquaponics/ui";
import { AlertTriangle, ArrowLeft, CheckCircle2, Plus, RefreshCw, Sprout, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type {
  HydroRacewayAsset,
  VegBatchRow,
  VegContainerRow,
  VegCultivationMode,
  VegDatePrecision,
  VegEventRow,
  VegEventType,
  VegItemType,
  VegProcurementRow,
} from "../veg-types";

interface VegVisionReportItem {
  id: string;
  reportDate: string;
  prevDate: string;
  summaryMd: string;
  feishuStatus: string;
  feishuDetail: string;
  updatedAtUtc: string;
}

interface VegOverviewResponse {
  raceways: HydroRacewayAsset[];
  containers: VegContainerRow[];
  procurements: VegProcurementRow[];
  batches: VegBatchRow[];
  events: VegEventRow[];
}

const CULTIVATION_LABELS: Record<VegCultivationMode, string> = {
  nursery_pot: "育苗花盆",
  floating_board: "水培浮板",
  brush_bed: "水培毛刷压根",
  substrate: "基质栽培",
  unknown: "暂不确定",
};

const EVENT_TYPE_LABELS: Record<VegEventType, string> = {
  pest: "发现虫害",
  disease_wilt: "枯萎 / 病害",
  dead: "死苗损耗",
  count_check: "现场盘点",
  sow: "播种育苗",
  transplant: "移栽上床",
  harvest: "采收出货",
  clear: "清池 / 清盆",
  note: "普通备注",
};

const COMPLETENESS_META: Record<
  VegBatchRow["completenessStatus"],
  { label: string; variant: "default" | "secondary" | "destructive" | "outline" }
> = {
  complete: { label: "信息完整", variant: "default" },
  partial: { label: "部分缺失", variant: "secondary" },
  unlinked: { label: "待补全来源", variant: "destructive" },
};

export function VegManagementPage({
  today,
  onBackHome,
}: {
  today: string;
  onBackHome: () => void;
}) {
  const [data, setData] = useState<VegOverviewResponse | null>(null);
  const [visionReports, setVisionReports] = useState<VegVisionReportItem[]>([]);
  const [runningVision, setRunningVision] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  // 采购表单
  const [supplierName, setSupplierName] = useState("");
  const [itemName, setItemName] = useState("");
  const [itemType, setItemType] = useState<VegItemType>("seed");
  const [procCropName, setProcCropName] = useState("");
  const [procQty, setProcQty] = useState("");
  const [procUnit, setProcUnit] = useState("袋");
  const [procDate, setProcDate] = useState(today || "");

  // 花盆批量生成
  const [potStart, setPotStart] = useState("1");
  const [potEnd, setPotEnd] = useState("20");
  const [potZone, setPotZone] = useState("育苗区");

  // 批次建档/盘点表单
  const [cropName, setCropName] = useState("");
  const [cultivationMode, setCultivationMode] = useState<VegCultivationMode>("brush_bed");
  const [sourceProcurementId, setSourceProcurementId] = useState("");
  const [parentBatchId, setParentBatchId] = useState("");
  const [startedDateApprox, setStartedDateApprox] = useState(today || "");
  const [datePrecision, setDatePrecision] = useState<VegDatePrecision>("exact");
  const [targetType, setTargetType] = useState<"asset_raceway" | "veg_container">("asset_raceway");
  const [targetAssetId, setTargetAssetId] = useState("");
  const [targetContainerId, setTargetContainerId] = useState("");
  const [rangeStartM, setRangeStartM] = useState("");
  const [rangeEndM, setRangeEndM] = useState("");
  const [slotLabel, setSlotLabel] = useState("");
  const [boardCount, setBoardCount] = useState("");
  const [batchNote, setBatchNote] = useState("");

  // 事后补全状态
  const [enrichingBatchId, setEnrichingBatchId] = useState<string | null>(null);
  const [enrichProcId, setEnrichProcId] = useState("");
  const [enrichParentId, setEnrichParentId] = useState("");
  const [enrichDate, setEnrichDate] = useState("");
  const [enrichPrecision, setEnrichPrecision] = useState<VegDatePrecision>("approx");

  // 异常与过程记录表单
  const [eventType, setEventType] = useState<VegEventType>("pest");
  const [eventTargetMode, setEventTargetMode] = useState<"raceway" | "container">("raceway");
  const [eventAssetId, setEventAssetId] = useState("");
  const [eventContainerId, setEventContainerId] = useState("");
  const [eventBatchId, setEventBatchId] = useState("");
  const [eventRangeStart, setEventRangeStart] = useState("");
  const [eventRangeEnd, setEventRangeEnd] = useState("");
  const [eventSlotLabel, setEventSlotLabel] = useState("");
  const [eventNote, setEventNote] = useState("");
  const [autoPlaceholder, setAutoPlaceholder] = useState(true);
  const [placeholderCrop, setPlaceholderCrop] = useState("");
  const [partialClearOnly, setPartialClearOnly] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setErrorMsg("");
    try {
      const [res, vrRes] = await Promise.all([
        fetch("/api/veg/overview"),
        fetch("/api/veg/vision-reports"),
      ]);
      const json = (await res.json()) as VegOverviewResponse & { error?: string };
      if (!res.ok) throw new Error(json.error || "加载种植台账失败");
      setData(json);
      if (vrRes.ok) {
        const vrJson = (await vrRes.json()) as { reports?: VegVisionReportItem[] };
        setVisionReports(vrJson.reports ?? []);
      }
      if (!targetAssetId && json.raceways.length > 0) {
        setTargetAssetId(json.raceways[0].id);
        setEventAssetId(json.raceways[0].id);
      }
      if (!targetContainerId && json.containers.length > 0) {
        setTargetContainerId(json.containers[0].id);
        setEventContainerId(json.containers[0].id);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }, [targetAssetId, targetContainerId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const showSuccess = (msg: string) => {
    setSuccessMsg(msg);
    setErrorMsg("");
    setTimeout(() => setSuccessMsg(""), 4000);
  };

  const handleRunVisionDigest = async (reportDate?: string, prevDate?: string) => {
    setRunningVision(true);
    setErrorMsg("");
    try {
      const res = await fetch("/api/veg/vision-digest/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reportDate, prevDate, sendFeishu: true }),
      });
      const json = (await res.json()) as { report?: VegVisionReportItem; error?: string };
      if (!res.ok) throw new Error(json.error || "视觉巡检生成失败");
      showSuccess(
        json.report?.feishuStatus === "sent"
          ? "已完成 4 路画面对比，并已推送至飞书群！"
          : `已完成对比（飞书推送状态：${json.report?.feishuStatus ?? "未知"}）`,
      );
      await loadOverview();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "视觉巡检生成失败");
    } finally {
      setRunningVision(false);
    }
  };

  const handleCreateProcurement = async () => {
    setSaving(true);
    setErrorMsg("");
    try {
      const res = await fetch("/api/veg/procurements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          supplierName,
          itemName,
          itemType,
          cropName: procCropName || itemName,
          quantity: procQty ? Number(procQty) : null,
          unit: procUnit,
          arrivedDateApprox: procDate || null,
          datePrecision: procDate ? "exact" : "unknown",
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "保存进货记录失败");
      setSupplierName("");
      setItemName("");
      setProcCropName("");
      setProcQty("");
      showSuccess("已记下一笔进货账");
      await loadOverview();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const handleBatchContainers = async () => {
    setSaving(true);
    setErrorMsg("");
    try {
      const res = await fetch("/api/veg/containers/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          buildingId: "B3",
          zoneName: potZone,
          containerType: "nursery_pot",
          prefix: "B3-POT",
          startNo: Number(potStart),
          endNo: Number(potEnd),
        }),
      });
      const json = (await res.json()) as {
        createdCount?: number;
        skippedCount?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || "生成花盆编号失败");
      showSuccess(`已生成 ${json.createdCount ?? 0} 个花盆编号（跳过已存在 ${json.skippedCount ?? 0} 个）`);
      await loadOverview();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "生成失败");
    } finally {
      setSaving(false);
    }
  };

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
            targetType === "asset_raceway" && targetAssetId
              ? {
                  targetType: "asset_raceway",
                  assetId: targetAssetId,
                  rangeStartM: rangeStartM !== "" ? Number(rangeStartM) : null,
                  rangeEndM: rangeEndM !== "" ? Number(rangeEndM) : null,
                  slotLabel,
                  boardCount: boardCount !== "" ? Number(boardCount) : null,
                }
              : targetType === "veg_container" && targetContainerId
                ? {
                    targetType: "veg_container",
                    containerId: targetContainerId,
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
      showSuccess("已登记在长批次");
      await loadOverview();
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
      showSuccess("已补全批次来源与日期");
      await loadOverview();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "补全失败");
    } finally {
      setSaving(false);
    }
  };

  const handleSoftDelete = async (
    kind: "procurements" | "batches" | "events",
    id: string,
    label: string,
  ) => {
    if (!window.confirm(`确定要作废「${label}」吗？作废后将不再显示在台账中。`)) return;
    setSaving(true);
    setErrorMsg("");
    try {
      const res = await fetch(`/api/veg/${kind}/${encodeURIComponent(id)}`, { method: "DELETE" });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "作废失败");
      showSuccess("已作废该条记录");
      await loadOverview();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "作废失败");
    } finally {
      setSaving(false);
    }
  };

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
          assetId: eventTargetMode === "raceway" ? eventAssetId || null : null,
          containerId: eventTargetMode === "container" ? eventContainerId || null : null,
          rangeStartM: eventRangeStart !== "" ? Number(eventRangeStart) : null,
          rangeEndM: eventRangeEnd !== "" ? Number(eventRangeEnd) : null,
          slotLabel: eventSlotLabel,
          rawNote: eventNote,
          autoCreatePlaceholderBatch: autoPlaceholder,
          placeholderCropName: placeholderCrop,
          clearMode: eventType === "clear" && partialClearOnly ? "partial_only" : "full_batch",
        }),
      });
      const json = (await res.json()) as {
        autoCreatedBatchId?: string | null;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || "记录提交失败");
      setEventNote("");
      setEventBatchId("");
      setEventRangeStart("");
      setEventRangeEnd("");
      setEventSlotLabel("");
      setPartialClearOnly(false);
      showSuccess(
        json.autoCreatedBatchId
          ? "已记录情况，并自动建了一条待补全占位批次"
          : "已记录现场情况",
      );
      await loadOverview();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "提交失败");
    } finally {
      setSaving(false);
    }
  };

  const selectedRacewayForBatch = (data?.raceways ?? []).find((r) => r.id === targetAssetId);
  const selectedRacewayForEvent = (data?.raceways ?? []).find((r) => r.id === eventAssetId);
  const candidateBatchesAtEventTarget = (data?.batches ?? []).filter((b) =>
    (b.allocations ?? []).some((a) =>
      eventTargetMode === "raceway"
        ? a.assetId === eventAssetId
        : a.containerId === eventContainerId,
    ),
  );

  if (loading && !data) {
    return (
      <div className="flex h-screen items-center justify-center bg-background">
        <LoadingState label="正在加载厂区蔬菜种植台账..." />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="flex items-center justify-between border-b border-border bg-card px-4 py-3">
        <div className="flex items-center gap-3">
          <Button type="button" variant="outline" size="sm" onClick={onBackHome}>
            <ArrowLeft className="mr-1.5 h-4 w-4" />
            返回
          </Button>
          <div className="flex items-center gap-2">
            <Sprout className="h-5 w-5 text-emerald-600" />
            <div>
              <div className="text-sm font-semibold">光明厂区 · 蔬菜种植台账（试运行版）</div>
              <div className="text-xs text-muted-foreground">
                先记下现场情况与异常，来源和日期不清楚可以先空着，事后再补
              </div>
            </div>
          </div>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => void loadOverview()}>
          <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
          刷新
        </Button>
      </header>

      <main className="mx-auto max-w-5xl space-y-4 p-4">
        {errorMsg && (
          <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {errorMsg}
          </div>
        )}
        {successMsg && (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            {successMsg}
          </div>
        )}

        <Tabs defaultValue="batches" className="space-y-4">
          <TabsList className="grid w-full grid-cols-5">
            <TabsTrigger value="batches">在长批次 ({data?.batches.length ?? 0})</TabsTrigger>
            <TabsTrigger value="events">异常与流水 ({data?.events.length ?? 0})</TabsTrigger>
            <TabsTrigger value="procurements">采购进货 ({data?.procurements.length ?? 0})</TabsTrigger>
            <TabsTrigger value="containers">
              花盆与菜池 ({(data?.containers.length ?? 0) + (data?.raceways.length ?? 0)})
            </TabsTrigger>
            <TabsTrigger value="vision">视觉简报 ({visionReports.length})</TabsTrigger>
          </TabsList>

          {/* 1. 在长批次与事后补全 */}
          <TabsContent value="batches" className="space-y-4">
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
                    onChange={(e) =>
                      setTargetType(e.target.value as "asset_raceway" | "veg_container")
                    }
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
                        {selectedRacewayForBatch
                          ? `（总长 ${selectedRacewayForBatch.maxLengthM} 米）`
                          : ""}
                      </Label>
                      <select
                        className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                        value={targetAssetId}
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
                          max={selectedRacewayForBatch?.maxLengthM ?? 36}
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
                          max={selectedRacewayForBatch?.maxLengthM ?? 36}
                          step="0.5"
                          placeholder={String(selectedRacewayForBatch?.maxLengthM ?? 10)}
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
                      value={targetContainerId}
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
                    {saving ? <LoadingSpinner size="sm" className="mr-1.5" /> : <Plus className="mr-1.5 h-4 w-4" />}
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
                              void handleSoftDelete("batches", b.id, `${b.cropName} (${b.batchCode})`)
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
          </TabsContent>

          {/* 2. 异常与过程记录 */}
          <TabsContent value="events" className="space-y-4">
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
                    onChange={(e) =>
                      setEventTargetMode(e.target.value as "raceway" | "container")
                    }
                  >
                    <option value="raceway">水培菜池</option>
                    <option value="container">育苗花盆 / 基质槽</option>
                  </select>
                </div>

                {eventTargetMode === "raceway" ? (
                  <div className="space-y-1">
                    <Label>
                      选择菜池
                      {selectedRacewayForEvent
                        ? `（总长 ${selectedRacewayForEvent.maxLengthM} 米）`
                        : ""}
                    </Label>
                    <select
                      className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                      value={eventAssetId}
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
                      value={eventContainerId}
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

                {candidateBatchesAtEventTarget.length > 0 && (
                  <div className="space-y-1">
                    <Label>对应哪批菜（该位置当前有 {candidateBatchesAtEventTarget.length} 批）</Label>
                    <select
                      className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                      value={eventBatchId}
                      onChange={(e) => setEventBatchId(e.target.value)}
                    >
                      <option value="">自动按米数范围匹配</option>
                      {candidateBatchesAtEventTarget.map((b) => (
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
                            void handleSoftDelete(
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
          </TabsContent>

          {/* 3. 采购进货 */}
          <TabsContent value="procurements" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">记一笔种子 / 种苗进货</CardTitle>
                <CardDescription>买了什么先记下来，以后定植时再关联过来即可</CardDescription>
              </CardHeader>
              <CardContent className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label>供应商 *</Label>
                  <Input
                    placeholder="如：老张苗圃 / 某农资店"
                    value={supplierName}
                    onChange={(e) => setSupplierName(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label>买了什么 *</Label>
                  <Input
                    placeholder="如：西洋菜种苗 / 奶油生菜种子"
                    value={itemName}
                    onChange={(e) => setItemName(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label>类型</Label>
                  <select
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                    value={itemType}
                    onChange={(e) => setItemType(e.target.value as VegItemType)}
                  >
                    <option value="seed">种子</option>
                    <option value="seedling">种苗</option>
                    <option value="substrate">育苗基质</option>
                    <option value="other">其他</option>
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label>数量</Label>
                    <Input
                      type="number"
                      placeholder="如 2000"
                      value={procQty}
                      onChange={(e) => setProcQty(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>单位</Label>
                    <Input
                      placeholder="株 / 袋 / 克"
                      value={procUnit}
                      onChange={(e) => setProcUnit(e.target.value)}
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <Label>到货日期</Label>
                  <Input
                    type="date"
                    value={procDate}
                    onChange={(e) => setProcDate(e.target.value)}
                  />
                </div>
                <div className="flex items-end">
                  <Button
                    type="button"
                    disabled={saving || !supplierName.trim() || !itemName.trim()}
                    onClick={() => void handleCreateProcurement()}
                    className="w-full"
                  >
                    记入进货账
                  </Button>
                </div>
              </CardContent>
            </Card>

            <div className="space-y-2">
              {(data?.procurements ?? []).map((p) => (
                <Card key={p.id}>
                  <CardContent className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
                    <div>
                      <span className="font-medium">{p.itemName}</span>
                      <span className="mx-2 text-muted-foreground">·</span>
                      <span className="text-muted-foreground">供应商：{p.supplierName}</span>
                    </div>
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <span>
                        {p.quantity ?? "-"} {p.unit} · {p.arrivedDateApprox || "日期未填"}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-1.5 text-muted-foreground hover:text-destructive"
                        disabled={saving}
                        onClick={() =>
                          void handleSoftDelete("procurements", p.id, `${p.supplierName} ${p.itemName}`)
                        }
                        title="作废该条进货账"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </TabsContent>

          {/* 4. 花盆与菜池编号 */}
          <TabsContent value="containers" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">批量生成育苗花盆编号（B3-POT-001 ~ 999）</CardTitle>
                <CardDescription>
                  给育苗区的长条形花盆统一编三位数字号，方便现场贴标后直接选用
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-3 sm:grid-cols-4">
                <div className="space-y-1">
                  <Label>所在区域</Label>
                  <Input value={potZone} onChange={(e) => setPotZone(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label>起始编号</Label>
                  <Input
                    type="number"
                    min={1}
                    max={999}
                    value={potStart}
                    onChange={(e) => setPotStart(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label>结束编号</Label>
                  <Input
                    type="number"
                    min={1}
                    max={999}
                    value={potEnd}
                    onChange={(e) => setPotEnd(e.target.value)}
                  />
                </div>
                <div className="flex items-end">
                  <Button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleBatchContainers()}
                    className="w-full"
                  >
                    一键生成编号
                  </Button>
                </div>
              </CardContent>
            </Card>

            <div className="grid gap-4 sm:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle className="text-sm">育苗花盆 / 容器 ({data?.containers.length ?? 0})</CardTitle>
                </CardHeader>
                <CardContent className="max-h-72 space-y-1.5 overflow-y-auto text-xs">
                  {(data?.containers ?? []).length === 0 ? (
                    <div className="text-muted-foreground">暂无花盆编号，请先在上方一键生成</div>
                  ) : (
                    (data?.containers ?? []).map((c) => (
                      <div key={c.id} className="flex justify-between border-b border-border/50 py-1">
                        <span className="font-mono font-medium">{c.code}</span>
                        <span className="text-muted-foreground">{c.name}</span>
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <CardTitle className="text-sm">固定水培菜池 ({data?.raceways.length ?? 0})</CardTitle>
                </CardHeader>
                <CardContent className="max-h-72 space-y-1.5 overflow-y-auto text-xs">
                  {(data?.raceways ?? []).map((r) => (
                    <div key={r.id} className="flex justify-between border-b border-border/50 py-1">
                      <span className="font-mono font-medium">{r.id}</span>
                      <span className="text-muted-foreground">{r.name}</span>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          {/* 5. 每日视觉巡检简报 */}
          <TabsContent value="vision" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">每日 12:00 植物视觉对比简报</CardTitle>
                <CardDescription>
                  每天中午 12:05 自动对比 4 路菜区/育苗区画面并推送飞书群；也可手动触发对比
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  disabled={runningVision}
                  onClick={() => void handleRunVisionDigest("2026-12-09", "2026-12-08")}
                >
                  {runningVision ? <LoadingSpinner size="sm" className="mr-1.5" /> : null}
                  {runningVision ? "正在对比分析中..." : "立即对比 12/08 vs 12/09 并推飞书群"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={runningVision}
                  onClick={() => void handleRunVisionDigest()}
                >
                  对比今日最新画面
                </Button>
              </CardContent>
            </Card>

            <div className="space-y-2">
              {visionReports.length === 0 ? (
                <Card>
                  <CardContent className="p-4 text-sm text-muted-foreground">
                    暂无历史视觉简报记录，可点击上方按钮立即生成一次对比。
                  </CardContent>
                </Card>
              ) : (
                visionReports.map((vr) => (
                  <Card key={vr.id}>
                    <CardHeader className="pb-2">
                      <div className="flex items-center justify-between gap-2">
                        <CardTitle className="text-sm">
                          {vr.reportDate} 巡检简报（对比 {vr.prevDate}）
                        </CardTitle>
                        <Badge variant={vr.feishuStatus === "sent" ? "default" : "secondary"}>
                          {vr.feishuStatus === "sent" ? "已推飞书群" : vr.feishuStatus}
                        </Badge>
                      </div>
                    </CardHeader>
                    <CardContent className="whitespace-pre-wrap text-xs text-foreground/90">
                      {vr.summaryMd}
                    </CardContent>
                  </Card>
                ))
              )}
            </div>
          </TabsContent>
        </Tabs>
      </main>
    </div>
  );
}
