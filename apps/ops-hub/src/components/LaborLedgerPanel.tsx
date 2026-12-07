import {
  Badge,
  Button,
  Card,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  LoadingOverlay,
  LoadingSpinner,
  LoadingState,
  SkeletonBlock,
} from "@aquaponics/ui";
import { Calendar, Lock, Pencil, RefreshCw, Trash2, Users } from "lucide-react";
import { useEffect, useState } from "react";
import type { DurationMode, LaborDailyPlanRow, LaborWorkLogRow, UserRole } from "../types";

interface LaborLedgerPanelProps {
  today: string;
  yesterday: string;
  userRole: UserRole;
  refreshSignal: number;
}

interface SummaryData {
  totalEntries: number;
  distinctWorkers: number;
  totalHours: number;
  totalWorkUnits: number;
}

function addDays(dateStr: string, offset: number): string {
  const ms = Date.parse(`${dateStr}T00:00:00.000Z`);
  return new Date(ms + offset * 86400 * 1000).toISOString().slice(0, 10);
}

function getWeekBounds(todayStr: string) {
  const d = new Date(`${todayStr}T00:00:00.000Z`);
  const dow = d.getUTCDay();
  const daysSinceMonday = (dow + 6) % 7;
  const thisWeekStart = addDays(todayStr, -daysSinceMonday);
  return {
    thisWeekStart,
    thisWeekEnd: addDays(thisWeekStart, 6),
    lastWeekStart: addDays(thisWeekStart, -7),
    lastWeekEnd: addDays(thisWeekStart, -1),
  };
}

export function LaborLedgerPanel({
  today,
  yesterday,
  userRole,
  refreshSignal,
}: LaborLedgerPanelProps) {
  const [startDate, setStartDate] = useState(yesterday);
  const [endDate, setEndDate] = useState(today);
  const [workerFilter, setWorkerFilter] = useState("");
  const [logs, setLogs] = useState<LaborWorkLogRow[]>([]);
  const [plans, setPlans] = useState<LaborDailyPlanRow[]>([]);
  const [summary, setSummary] = useState<SummaryData>({
    totalEntries: 0,
    distinctWorkers: 0,
    totalHours: 0,
    totalWorkUnits: 0,
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editZone, setEditZone] = useState("");
  const [editTask, setEditTask] = useState("");
  const [editMode, setEditMode] = useState<DurationMode>("full_day");
  const [editHours, setEditHours] = useState(8);
  const [savingEdit, setSavingEdit] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<LaborWorkLogRow | null>(null);
  const [confirmDeleteName, setConfirmDeleteName] = useState("");
  const [deleting, setDeleting] = useState(false);

  const loadData = async () => {
    setLoading(true);
    setError("");
    try {
      const qs = new URLSearchParams({
        startDate,
        endDate,
        ...(workerFilter.trim() ? { workerName: workerFilter.trim() } : {}),
      });
      const res = await fetch(`/api/labor/logs?${qs.toString()}`);
      const data = (await res.json()) as {
        logs?: LaborWorkLogRow[];
        summary?: SummaryData;
        plans?: LaborDailyPlanRow[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "加载用工台账失败");
      setLogs(data.logs ?? []);
      setPlans(data.plans ?? []);
      if (data.summary) setSummary(data.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载失败");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [startDate, endDate, refreshSignal]);

  const canModifyDate = (workDate: string) =>
    userRole === "admin" || workDate === today || workDate === yesterday;

  const startEdit = (log: LaborWorkLogRow) => {
    setEditingId(log.id);
    setEditZone(log.zone);
    setEditTask(log.taskDesc);
    setEditMode(log.durationMode);
    setEditHours(log.hours);
  };

  const saveEdit = async (logId: string) => {
    setError("");
    setSavingEdit(true);
    try {
      const res = await fetch(`/api/labor/logs/${logId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          zone: editZone,
          taskDesc: editTask,
          durationMode: editMode,
          hours: editHours,
          reason: "台账列表直接修改",
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "修改失败");
      setEditingId(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "修改失败");
    } finally {
      setSavingEdit(false);
    }
  };

  const openDeleteDialog = (log: LaborWorkLogRow) => {
    setDeleteTarget(log);
    setConfirmDeleteName("");
    setError("");
  };

  const confirmDelete = async () => {
    if (!deleteTarget || confirmDeleteName.trim() !== deleteTarget.workerName) return;
    setDeleting(true);
    setError("");
    try {
      const res = await fetch(`/api/labor/logs/${deleteTarget.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmWorkerName: confirmDeleteName.trim() }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "删除失败");
      setDeleteTarget(null);
      setConfirmDeleteName("");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除失败");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="flex h-full flex-col gap-3 overflow-y-auto p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
          <Users className="h-4 w-4 text-primary" />
          <span>临时工用工台账</span>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void loadData()}
          className="h-7 px-2 text-xs"
        >
          <RefreshCw className={`mr-1 h-3 w-3 ${loading ? "animate-spin" : ""}`} />
          刷新
        </Button>
      </div>

      <div className="flex flex-wrap gap-1.5">
        <Button
          type="button"
          variant={startDate === today && endDate === today ? "default" : "outline"}
          size="sm"
          onClick={() => {
            setStartDate(today);
            setEndDate(today);
          }}
          className="h-7 px-2.5 text-xs"
        >
          今天
        </Button>
        <Button
          type="button"
          variant={startDate === yesterday && endDate === yesterday ? "default" : "outline"}
          size="sm"
          onClick={() => {
            setStartDate(yesterday);
            setEndDate(yesterday);
          }}
          className="h-7 px-2.5 text-xs"
        >
          昨天
        </Button>
        {(() => {
          const wb = getWeekBounds(today);
          return (
            <>
              <Button
                type="button"
                variant={startDate === wb.thisWeekStart && endDate === today ? "default" : "outline"}
                size="sm"
                onClick={() => {
                  setStartDate(wb.thisWeekStart);
                  setEndDate(today);
                }}
                className="h-7 px-2.5 text-xs"
              >
                本周
              </Button>
              <Button
                type="button"
                variant={
                  startDate === wb.lastWeekStart && endDate === wb.lastWeekEnd
                    ? "default"
                    : "outline"
                }
                size="sm"
                onClick={() => {
                  setStartDate(wb.lastWeekStart);
                  setEndDate(wb.lastWeekEnd);
                }}
                className="h-7 px-2.5 text-xs"
              >
                上周
              </Button>
            </>
          );
        })()}
        <Button
          type="button"
          variant={startDate === addDays(today, -6) && endDate === today ? "default" : "outline"}
          size="sm"
          onClick={() => {
            setStartDate(addDays(today, -6));
            setEndDate(today);
          }}
          className="h-7 px-2.5 text-xs"
        >
          近7天
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="flex items-center gap-1">
          <Calendar className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <Input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="h-8 text-xs"
          />
        </div>
        <Input
          type="date"
          value={endDate}
          onChange={(e) => setEndDate(e.target.value)}
          className="h-8 text-xs"
        />
      </div>

      <div className="flex gap-2">
        <Input
          value={workerFilter}
          placeholder="按工人姓名筛选..."
          onChange={(e) => setWorkerFilter(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void loadData();
          }}
          className="h-8 text-xs"
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void loadData()}
          className="h-8 shrink-0 text-xs"
        >
          查询
        </Button>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <Card className="p-2.5 text-center">
          <div className="text-[11px] text-muted-foreground">出勤人数</div>
          <div className="text-base font-bold text-foreground">{summary.distinctWorkers}</div>
        </Card>
        <Card className="p-2.5 text-center">
          <div className="text-[11px] text-muted-foreground">总人天</div>
          <div className="text-base font-bold text-primary">{summary.totalWorkUnits}</div>
        </Card>
        <Card className="p-2.5 text-center">
          <div className="text-[11px] text-muted-foreground">总工时</div>
          <div className="text-base font-bold text-foreground">{summary.totalHours}h</div>
        </Card>
      </div>

      {plans.length > 0 && (
        <div className="rounded-lg border border-primary/30 bg-accent/60 px-3 py-2 text-xs text-accent-foreground">
          <div className="font-medium">明日用工计划（{plans[0].planDate}）</div>
          {plans.map((p) => (
            <div key={p.id} className="mt-0.5 text-foreground">
              {p.recorderName}：{p.plannedHeadcount} 人 {p.planNote ? `— ${p.planNote}` : ""}
              {p.plannedWorkers.length > 0 ? `（拟派：${p.plannedWorkers.join("、")}）` : ""}
            </div>
          ))}
        </div>
      )}

      {error && (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {error}
        </div>
      )}

      <div className="relative space-y-2">
        <LoadingOverlay
          visible={loading && logs.length > 0}
          scene="db-read"
          label="正在刷新用工台账..."
        />
        {loading && logs.length === 0 && (
          <div className="space-y-2.5 py-2">
            <LoadingState scene="db-read" label="正在读取用工台账..." />
            <SkeletonBlock lines={4} />
          </div>
        )}
        {logs.length === 0 && !loading && (
          <div className="py-8 text-center text-xs text-muted-foreground">当前时间段暂无用工记录</div>
        )}
        {logs.map((log) => {
          const editable = canModifyDate(log.workDate);
          const isEditing = editingId === log.id;
          return (
            <Card key={log.id} className="p-3 text-xs">
              {isEditing ? (
                <div className="space-y-2">
                  <div className="font-semibold text-foreground">
                    {log.workerName}（{log.workDate}）
                  </div>
                  <Input
                    value={editZone}
                    onChange={(e) => setEditZone(e.target.value)}
                    placeholder="工作区域"
                    className="h-7 text-xs"
                  />
                  <Input
                    value={editTask}
                    onChange={(e) => setEditTask(e.target.value)}
                    placeholder="工作内容"
                    className="h-7 text-xs"
                  />
                  <div className="flex items-center gap-2">
                    <select
                      value={editMode}
                      onChange={(e) => setEditMode(e.target.value as DurationMode)}
                      className="h-7 rounded border border-input bg-background px-2 text-xs text-foreground"
                    >
                      <option value="full_day">全天 (1工)</option>
                      <option value="half_day">半天 (0.5工)</option>
                      <option value="hourly">按小时</option>
                    </select>
                    {editMode === "hourly" && (
                      <Input
                        type="number"
                        step="0.5"
                        value={editHours}
                        onChange={(e) => setEditHours(Number.parseFloat(e.target.value) || 1)}
                        className="h-7 w-16 text-xs"
                      />
                    )}
                    <Button
                      type="button"
                      size="sm"
                      disabled={savingEdit}
                      onClick={() => void saveEdit(log.id)}
                      className="h-7 bg-emerald-600 text-xs text-white"
                    >
                      {savingEdit && <LoadingSpinner size="sm" className="mr-1 text-white" />}
                      {savingEdit ? "保存中..." : "保存"}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setEditingId(null)}
                      className="h-7 text-xs"
                    >
                      取消
                    </Button>
                  </div>
                </div>
              ) : (
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold text-foreground">{log.workerName}</span>
                      <Badge variant="outline" className="text-[10px]">
                        {log.workDate}
                      </Badge>
                      <Badge variant="secondary" className="text-[10px]">
                        {log.zone}
                      </Badge>
                    </div>
                    <span className="font-medium text-primary">
                      {log.workUnits} 工（{log.hours}h）
                    </span>
                  </div>
                  <div className="mt-1 text-muted-foreground">{log.taskDesc}</div>
                  <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>带班记录：{log.recorderName}</span>
                    {editable ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => startEdit(log)}
                          className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                        >
                          <Pencil className="h-3 w-3" />
                          修改
                        </button>
                        <button
                          type="button"
                          onClick={() => openDeleteDialog(log)}
                          className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-destructive hover:bg-destructive/10"
                        >
                          <Trash2 className="h-3 w-3" />
                          删除
                        </button>
                      </div>
                    ) : (
                      <span className="inline-flex items-center gap-0.5 text-muted-foreground">
                        <Lock className="h-3 w-3" />
                        已过昨日补录期
                      </span>
                    )}
                  </div>
                </div>
              )}
            </Card>
          );
        })}
      </div>

      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTarget(null);
            setConfirmDeleteName("");
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-destructive">谨慎删除用工记录</DialogTitle>
            <DialogDescription>
              删除用工记录将直接影响临时工工资核算！请确认以下记录无误，并手工输入员工姓名后方可删除。
            </DialogDescription>
          </DialogHeader>
          {deleteTarget && (
            <div className="space-y-3 text-xs">
              <div className="rounded-lg border border-border bg-muted p-3 space-y-1">
                <div>
                  <span className="text-muted-foreground">员工姓名：</span>
                  <span className="font-semibold text-foreground">{deleteTarget.workerName}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">用工日期：</span>
                  <span>{deleteTarget.workDate}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">区域与内容：</span>
                  <span>
                    {deleteTarget.zone} · {deleteTarget.taskDesc}（{deleteTarget.workUnits}工 /{" "}
                    {deleteTarget.hours}h）
                  </span>
                </div>
              </div>
              <div>
                <div className="mb-1.5 font-medium text-foreground">
                  请手工输入「<span className="text-red-600">{deleteTarget.workerName}</span>
                  」（一字不能错，禁止粘贴）：
                </div>
                <Input
                  value={confirmDeleteName}
                  onPaste={(e) => e.preventDefault()}
                  onChange={(e) => setConfirmDeleteName(e.target.value)}
                  placeholder={`请输入 ${deleteTarget.workerName}`}
                  className="h-9 text-sm"
                />
              </div>
            </div>
          )}
          <div className="mt-4 flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setDeleteTarget(null);
                setConfirmDeleteName("");
              }}
            >
              取消
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={
                deleting ||
                !deleteTarget ||
                confirmDeleteName.trim() !== deleteTarget.workerName
              }
              onClick={() => void confirmDelete()}
            >
              {deleting && <LoadingSpinner size="sm" className="mr-1.5 text-white" />}
              {deleting ? "正在删除..." : "确认删除"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
