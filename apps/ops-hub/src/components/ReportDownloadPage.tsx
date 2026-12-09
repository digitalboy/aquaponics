import { Button, Card, LoadingState } from "@aquaponics/ui";
import { ArrowLeft, CheckCircle2, Download } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

/**
 * 经验教训：
 * Cloudflare Assets 在 notFoundHandling = "single-page-application" 模式下，
 * 浏览器地址栏直接导航（Accept: text/html）到 /api/... 会被优先路由到 index.html（SPA）。
 * 因此必须由前端发起带 Accept: text/csv 的 fetch 请求获取 Blob，再通过 <a download> 触发下载。
 */
export async function downloadMonthlyAttendanceCsv(month: string, refresh = false): Promise<void> {
  const url = `/api/attendance/report/download?month=${encodeURIComponent(month)}${refresh ? "&refresh=1" : ""}`;
  const res = await fetch(url, {
    headers: { Accept: "text/csv" },
  });
  if (!res.ok) {
    const errData = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(errData?.error || "下载考勤月报失败");
  }
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objectUrl;
  a.download = `光明基地考勤月报_${month}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objectUrl);
}

export function ReportDownloadPage({
  defaultMonth,
  onBackHome,
}: {
  defaultMonth: string;
  onBackHome: () => void;
}) {
  const searchParams = new URLSearchParams(window.location.search);
  const month = (searchParams.get("month") || defaultMonth).trim();

  const [downloading, setDownloading] = useState(true);
  const [done, setDone] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const triggerDownload = useCallback(async () => {
    setDownloading(true);
    setErrorMsg("");
    try {
      await downloadMonthlyAttendanceCsv(month, false);
      setDone(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "下载失败");
    } finally {
      setDownloading(false);
    }
  }, [month]);

  useEffect(() => {
    void triggerDownload();
  }, [triggerDownload]);

  return (
    <div className="min-h-screen bg-background px-4 py-8 text-foreground">
      <div className="mx-auto max-w-md space-y-4">
        <Button type="button" variant="outline" onClick={onBackHome} className="h-10 gap-1.5">
          <ArrowLeft className="h-4 w-4" />
          返回工作台
        </Button>

        <Card className="space-y-4 p-6">
          <div>
            <div className="text-xs text-muted-foreground">光明基地 · 财务考勤核算</div>
            <h1 className="mt-1 text-xl font-bold">{month} 月度考勤明细表 (CSV)</h1>
          </div>

          {downloading && <LoadingState label="正在准备报表文件并开始下载..." />}

          {errorMsg && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-sm text-rose-600 dark:text-rose-400">
              {errorMsg}
            </div>
          )}

          {done && !downloading && (
            <div className="flex items-start gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
              <span>已开始下载 `光明基地考勤月报_{month}.csv`，请用 Excel 直接打开查看。</span>
            </div>
          )}

          <Button
            type="button"
            disabled={downloading}
            onClick={() => void triggerDownload()}
            className="h-12 w-full gap-2 text-base font-semibold"
          >
            <Download className="h-5 w-5" />
            {downloading ? "正在生成..." : "手动下载 CSV 表格"}
          </Button>
        </Card>
      </div>
    </div>
  );
}
