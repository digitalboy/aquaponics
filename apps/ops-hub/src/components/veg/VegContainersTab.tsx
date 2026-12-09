import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
} from "@aquaponics/ui";
import { useState } from "react";
import type { VegOverviewResponse } from "./vegLabels";

interface VegContainersTabProps {
  data: VegOverviewResponse | null;
  saving: boolean;
  setSaving: (v: boolean) => void;
  setErrorMsg: (msg: string) => void;
  onSuccess: (msg: string) => Promise<void>;
}

export function VegContainersTab({
  data,
  saving,
  setSaving,
  setErrorMsg,
  onSuccess,
}: VegContainersTabProps) {
  const [potStart, setPotStart] = useState("1");
  const [potEnd, setPotEnd] = useState("20");
  const [potZone, setPotZone] = useState("育苗区");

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
      await onSuccess(
        `已生成 ${json.createdCount ?? 0} 个花盆编号（跳过已存在 ${json.skippedCount ?? 0} 个）`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "生成失败");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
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
            <CardTitle className="text-sm">
              育苗花盆 / 容器 ({data?.containers.length ?? 0})
            </CardTitle>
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
    </div>
  );
}
