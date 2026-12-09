import { Badge, Button, Card, Input, LoadingState } from "@aquaponics/ui";
import { ArrowLeft, Calendar, CheckCircle2, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { AuthUser } from "../types";

interface QuickStatusData {
  personId: string;
  personName: string;
  date: string;
  monthlyRestDays: number;
  usedBaseRestHours: number;
  remainingBaseRestHours: number;
  remainingCompHours: number;
  dayLeaves: Array<{
    leaveId: string;
    period: string;
    hours: number;
    leaveType: string;
    reason: string | null;
    createdByName: string | null;
  }>;
}

const PERIOD_OPTIONS: Array<{ value: "full_day" | "am" | "pm" | "hours"; label: string; sub: string }> = [
  { value: "full_day", label: "全天休息", sub: "8 小时" },
  { value: "am", label: "上午休息", sub: "4.5 小时" },
  { value: "pm", label: "下午休息", sub: "3.5 小时" },
  { value: "hours", label: "按小时请假", sub: "晚来 / 早走" },
];

type HourlySlot = "am_late" | "am_early" | "pm_late" | "pm_early";

const HOURLY_SLOTS: Array<{ value: HourlySlot; label: string }> = [
  { value: "am_late", label: "上午晚来" },
  { value: "am_early", label: "上午早走" },
  { value: "pm_late", label: "下午晚来" },
  { value: "pm_early", label: "下午早走" },
];

const HOURLY_HOURS = [0.5, 1, 1.5, 2, 3];

function describeHourlyTime(slot: HourlySlot, hours: number): string {
  const mins = Math.round(hours * 60);
  const toHhmm = (baseMins: number) => {
    const h = Math.floor(baseMins / 60);
    const m = baseMins % 60;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  };
  if (slot === "am_late") return `上午 ${toHhmm(7 * 60 + mins)} 前到岗即可（请假 ${hours} 小时）`;
  if (slot === "am_early") return `上午 ${toHhmm(11 * 60 + 30 - mins)} 可提前离开（请假 ${hours} 小时）`;
  if (slot === "pm_late") return `下午 ${toHhmm(14 * 60 + mins)} 前到岗即可（请假 ${hours} 小时）`;
  return `下午 ${toHhmm(17 * 60 + 30 - mins)} 可提前离开（请假 ${hours} 小时）`;
}

const LEAVE_TYPE_TEXT: Record<string, string> = {
  other: "本月基础休息",
  comp_off: "往期调休抵扣",
  personal: "事假",
  sick: "病假",
  annual: "年假",
};

function formatDaysHours(hours: number): string {
  const r = Math.round(hours * 10) / 10;
  if (r <= 0) return "0 小时";
  const d = Math.floor(r / 8);
  const rem = Math.round((r - d * 8) * 10) / 10;
  if (d > 0 && rem > 0) return `${d} 天 ${rem} 小时`;
  if (d > 0) return `${d} 天`;
  return `${rem} 小时`;
}

export function RestQuickConfirmPage({
  user,
  today,
  onBackHome,
}: {
  user: AuthUser;
  today: string;
  onBackHome: () => void;
}) {
  const searchParams = new URLSearchParams(window.location.search);
  const targetPersonId = (searchParams.get("personId") || user.openId).trim();
  const initialDate = (searchParams.get("date") || today).trim();
  const rawPeriod = (searchParams.get("period") || "full_day").trim();
  const initialPeriod: "full_day" | "am" | "pm" =
    rawPeriod === "am" || rawPeriod === "pm" ? rawPeriod : "full_day";

  const [date, setDate] = useState(initialDate);
  const [period, setPeriod] = useState<"full_day" | "am" | "pm" | "hours">(initialPeriod);
  const [hourlySlot, setHourlySlot] = useState<HourlySlot>("am_late");
  const [hourlyHours, setHourlyHours] = useState<number>(1);
  const [leaveType, setLeaveType] = useState<"auto" | "other" | "comp_off" | "personal" | "sick">("auto");
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [status, setStatus] = useState<QuickStatusData | null>(null);

  const canOperate = user.role === "admin" || user.openId === targetPersonId;

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setErrorMsg("");
    try {
      const res = await fetch(
        `/api/attendance/quick-status?personId=${encodeURIComponent(targetPersonId)}&date=${encodeURIComponent(date)}`,
      );
      const data = (await res.json()) as QuickStatusData & { error?: string };
      if (!res.ok) throw new Error(data.error || "加载信息失败");
      setStatus(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "加载信息失败");
    } finally {
      setLoading(false);
    }
  }, [targetPersonId, date]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleConfirm = async () => {
    setSubmitting(true);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const res = await fetch("/api/attendance/leave", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          personId: targetPersonId,
          date,
          period,
          hours: period === "hours" ? hourlyHours : undefined,
          hourlySlot: period === "hours" ? hourlySlot : undefined,
          leaveType,
          reason: reason.trim() || (period === "hours" ? "" : "手机快捷登记休息"),
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string; resolvedLeaveType?: string; hours?: number };
      if (!res.ok) throw new Error(data.error || "提交失败");
      const typeLabel = LEAVE_TYPE_TEXT[data.resolvedLeaveType || "other"] || "休息";
      setSuccessMsg(`已登记成功！${date} 已记为「${typeLabel} (${data.hours} 小时)」。`);
      await loadStatus();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "提交失败");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelLeave = async (leaveId: string) => {
    setSubmitting(true);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const res = await fetch(`/api/attendance/leave/${encodeURIComponent(leaveId)}`, {
        method: "DELETE",
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) throw new Error(data.error || "撤销失败");
      setSuccessMsg("已撤销该条休息记录。");
      await loadStatus();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "撤销失败");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-background px-4 py-6 text-foreground">
      <div className="mx-auto max-w-md space-y-5">
        <div className="flex items-center justify-between">
          <Button type="button" variant="outline" size="default" onClick={onBackHome} className="h-11 px-4 text-base">
            <ArrowLeft className="mr-1.5 h-5 w-5" />
            返回
          </Button>
          <span className="text-sm text-muted-foreground">当前账号：{user.name}</span>
        </div>

        <Card className="space-y-4 p-5">
          <div className="space-y-1">
            <div className="text-sm text-muted-foreground">休息 / 调休快捷登记</div>
            <h1 className="text-2xl font-bold tracking-tight">
              {status ? `${status.personName}` : "加载中..."}
            </h1>
          </div>

          <div className="flex items-center gap-3 rounded-xl border border-border bg-muted/40 p-3.5">
            <Calendar className="h-6 w-6 shrink-0 text-primary" />
            <div className="flex-1">
              <div className="text-xs text-muted-foreground">休息日期</div>
              <Input
                type="date"
                value={date}
                onChange={(e) => {
                  if (e.target.value) {
                    setDate(e.target.value);
                    setSuccessMsg("");
                  }
                }}
                className="mt-1 h-11 text-lg font-semibold"
              />
            </div>
          </div>

          {loading ? (
            <LoadingState label="正在查询剩余可休时间..." />
          ) : status ? (
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5">
                <div className="text-xs text-muted-foreground">可调休余额</div>
                <div className="mt-1 text-xl font-bold text-emerald-600 dark:text-emerald-400">
                  {formatDaysHours(status.remainingCompHours)}
                </div>
                <div className="text-xs text-muted-foreground">共 {status.remainingCompHours} 小时</div>
              </div>
              <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-3.5">
                <div className="text-xs text-muted-foreground">本月基础休息</div>
                <div className="mt-1 text-xl font-bold text-sky-600 dark:text-sky-400">
                  剩 {formatDaysHours(status.remainingBaseRestHours)}
                </div>
                <div className="text-xs text-muted-foreground">本月共 {status.monthlyRestDays} 天额度</div>
              </div>
            </div>
          ) : null}

          {!canOperate && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-base font-medium text-rose-600 dark:text-rose-400">
              为防止误操作，仅限本人或主管账号确认提交。
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-base font-medium text-rose-600 dark:text-rose-400">
              {errorMsg}
            </div>
          )}

          {successMsg && (
            <div className="flex items-start gap-2.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 text-base font-medium text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {status && status.dayLeaves.length > 0 && (
            <div className="space-y-2.5 rounded-xl border border-border bg-muted/30 p-4">
              <div className="text-sm font-semibold text-foreground">当天已登记的休息记录</div>
              {status.dayLeaves.map((lv) => (
                <div key={lv.leaveId} className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background p-3">
                  <div>
                    <div className="text-base font-bold">
                      {lv.period === "full_day" ? "全天" : lv.period === "am" ? "上午" : lv.period === "pm" ? "下午" : "按小时"} · {lv.hours} 小时
                    </div>
                    <div className="text-sm text-muted-foreground">
                      <Badge variant="secondary" className="mr-1.5 text-xs">
                        {LEAVE_TYPE_TEXT[lv.leaveType] || "休息"}
                      </Badge>
                      {lv.reason || ""}
                    </div>
                  </div>
                  {canOperate && (
                    <Button
                      type="button"
                      variant="destructive"
                      size="default"
                      disabled={submitting}
                      onClick={() => void handleCancelLeave(lv.leaveId)}
                      className="h-11 shrink-0 px-3 text-sm font-semibold"
                    >
                      <Trash2 className="mr-1 h-4 w-4" />
                      撤销
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}

          {canOperate && (
            <div className="space-y-4 pt-1">
              <div>
                <div className="mb-2 text-sm font-semibold">选择休息 / 请假时段</div>
                <div className="grid grid-cols-2 gap-2.5">
                  {PERIOD_OPTIONS.map((opt) => {
                    const active = period === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setPeriod(opt.value)}
                        className={`flex h-16 flex-col items-center justify-center rounded-xl border-2 text-center transition ${
                          active
                            ? "border-primary bg-primary text-primary-foreground shadow-sm"
                            : "border-border bg-background text-foreground hover:bg-muted/60"
                        }`}
                      >
                        <span className="text-base font-bold">{opt.label}</span>
                        <span className={`text-xs ${active ? "opacity-90" : "text-muted-foreground"}`}>{opt.sub}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {period === "hours" && (
                <div className="space-y-3 rounded-xl border border-primary/30 bg-primary/5 p-3.5">
                  <div>
                    <div className="mb-1.5 text-sm font-semibold">1. 哪种情况？</div>
                    <div className="grid grid-cols-2 gap-2">
                      {HOURLY_SLOTS.map((s) => (
                        <button
                          key={s.value}
                          type="button"
                          onClick={() => setHourlySlot(s.value)}
                          className={`h-12 rounded-lg border text-base font-semibold ${
                            hourlySlot === s.value
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border bg-background text-foreground"
                          }`}
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div className="mb-1.5 text-sm font-semibold">2. 几小时？</div>
                    <div className="grid grid-cols-5 gap-1.5">
                      {HOURLY_HOURS.map((h) => (
                        <button
                          key={h}
                          type="button"
                          onClick={() => setHourlyHours(h)}
                          className={`h-11 rounded-lg border text-sm font-bold ${
                            hourlyHours === h
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border bg-background text-foreground"
                          }`}
                        >
                          {h}h
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="rounded-lg bg-background p-2.5 text-center text-sm font-bold text-primary">
                    {describeHourlyTime(hourlySlot, hourlyHours)}
                  </div>
                </div>
              )}

              {user.role === "admin" && (
                <div>
                  <div className="mb-2 text-sm font-semibold">扣减方式（主管可选）</div>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { value: "auto", label: "自动优先扣月休" },
                      { value: "other", label: "记为本月休息" },
                      { value: "comp_off", label: "扣可调休余额" },
                      { value: "personal", label: "记为事假/急事" },
                    ].map((t) => (
                      <button
                        key={t.value}
                        type="button"
                        onClick={() => setLeaveType(t.value as typeof leaveType)}
                        className={`h-11 rounded-lg border text-sm font-medium ${
                          leaveType === t.value
                            ? "border-primary bg-primary/15 text-primary"
                            : "border-border bg-background text-foreground"
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <div className="mb-1.5 text-sm font-semibold">备注原因（选填）</div>
                <Input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="例如：家里有事 / 正常调休"
                  className="h-12 text-base"
                />
              </div>

              <Button
                type="button"
                size="default"
                disabled={submitting || loading}
                onClick={() => void handleConfirm()}
                className="h-14 w-full text-lg font-bold"
              >
                {submitting ? "正在保存..." : "确认申请休息"}
              </Button>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
