import {
  Button,
  LoadingState,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@aquaponics/ui";
import { ArrowLeft, CheckCircle2, RefreshCw, Sprout } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { VegBatchesTab } from "./veg/VegBatchesTab";
import { VegContainersTab } from "./veg/VegContainersTab";
import { VegEventsTab } from "./veg/VegEventsTab";
import type { VegOverviewResponse, VegVisionReportItem } from "./veg/vegLabels";
import { VegProcurementsTab } from "./veg/VegProcurementsTab";
import { VegVisionTab } from "./veg/VegVisionTab";

export function VegManagementPage({
  today,
  onBackHome,
}: {
  today: string;
  onBackHome: () => void;
}) {
  const [data, setData] = useState<VegOverviewResponse | null>(null);
  const [visionReports, setVisionReports] = useState<VegVisionReportItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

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
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleSuccess = async (msg: string) => {
    setSuccessMsg(msg);
    setErrorMsg("");
    setTimeout(() => setSuccessMsg(""), 4000);
    await loadOverview();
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
      await handleSuccess("已作废该条记录");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "作废失败");
    } finally {
      setSaving(false);
    }
  };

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
            <TabsTrigger value="procurements">
              采购进货 ({data?.procurements.length ?? 0})
            </TabsTrigger>
            <TabsTrigger value="containers">
              花盆与菜池 ({(data?.containers.length ?? 0) + (data?.raceways.length ?? 0)})
            </TabsTrigger>
            <TabsTrigger value="vision">视觉简报 ({visionReports.length})</TabsTrigger>
          </TabsList>

          <TabsContent value="batches">
            <VegBatchesTab
              today={today}
              data={data}
              saving={saving}
              setSaving={setSaving}
              setErrorMsg={setErrorMsg}
              onSuccess={handleSuccess}
              onSoftDelete={(kind, id, label) => handleSoftDelete(kind, id, label)}
            />
          </TabsContent>

          <TabsContent value="events">
            <VegEventsTab
              data={data}
              saving={saving}
              setSaving={setSaving}
              setErrorMsg={setErrorMsg}
              onSuccess={handleSuccess}
              onSoftDelete={(kind, id, label) => handleSoftDelete(kind, id, label)}
            />
          </TabsContent>

          <TabsContent value="procurements">
            <VegProcurementsTab
              today={today}
              data={data}
              saving={saving}
              setSaving={setSaving}
              setErrorMsg={setErrorMsg}
              onSuccess={handleSuccess}
              onSoftDelete={(kind, id, label) => handleSoftDelete(kind, id, label)}
            />
          </TabsContent>

          <TabsContent value="containers">
            <VegContainersTab
              data={data}
              saving={saving}
              setSaving={setSaving}
              setErrorMsg={setErrorMsg}
              onSuccess={handleSuccess}
            />
          </TabsContent>

          <TabsContent value="vision">
            <VegVisionTab
              reports={visionReports}
              setErrorMsg={setErrorMsg}
              onSuccess={handleSuccess}
            />
          </TabsContent>
        </Tabs>
      </main>
    </div>
  );
}
