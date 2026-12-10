import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  LoadingSpinner,
  MarkdownView,
} from "@aquaponics/ui";
import { useState } from "react";
import type { VegVisionReportItem } from "./vegLabels";

interface VegVisionTabProps {
  reports: VegVisionReportItem[];
  setErrorMsg: (msg: string) => void;
  onSuccess: (msg: string) => Promise<void>;
}

export function VegVisionTab({ reports, setErrorMsg, onSuccess }: VegVisionTabProps) {
  const [runningVision, setRunningVision] = useState(false);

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
      await onSuccess(
        json.report?.feishuStatus === "sent"
          ? "已完成 4 路画面对比，并已推送至飞书群！"
          : `已完成对比（飞书推送状态：${json.report?.feishuStatus ?? "未知"}）`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "视觉巡检生成失败");
    } finally {
      setRunningVision(false);
    }
  };

  return (
    <div className="space-y-4">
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
        {reports.length === 0 ? (
          <Card>
            <CardContent className="p-4 text-sm text-muted-foreground">
              暂无历史视觉简报记录，可点击上方按钮立即生成一次对比。
            </CardContent>
          </Card>
        ) : (
          reports.map((vr) => (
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
              <CardContent>
                <MarkdownView content={vr.summaryMd} className="text-xs" />
              </CardContent>
            </Card>
          ))
        )}
      </div>
    </div>
  );
}
