import {
  defaultSiteSpatial,
  Spatial2DViewer,
  Spatial3DViewer,
  type SpatialOverlayMarker,
  type SpatialOverlayPath,
} from "@aquaponics/spatial-viewer";
import {
  Badge,
  Button,
  Calendar,
  CalendarDayButton,
  Card,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Input,
  LoadingState,
  Popover,
  PopoverContent,
  PopoverTrigger,
  ThemeToggle,
} from "@aquaponics/ui";
import {
  ArrowLeft,
  Calendar as CalendarIcon,
  Camera,
  Clock,
  Download,
  Map as MapIcon,
  Pause,
  Play,
  Route,
  User,
  Users,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AuthUser } from "../types";
import { downloadMonthlyAttendanceCsv } from "./ReportDownloadPage";

interface FootprintEvent {
  sightingId: string;
  camId: string;
  detectedAtUtc: string;
  r2Key: string | null;
}

interface FootprintSegment {
  camId: string;
  startUtc: string;
  endUtc: string;
  hitCount: number;
  sampleR2Key: string | null;
}

interface EmployeeDailyFootprint {
  personId: string | null;
  personName: string;
  role: string | null;
  firstSeenUtc: string | null;
  lastSeenUtc: string | null;
  workMinutes: number;
  totalHits: number;
  amIn: string | null;
  amOut: string | null;
  pmIn: string | null;
  pmOut: string | null;
  latestTime: string | null;
  overtimeRanges: string[];
  estimatedOvertimeHours: number;
  segments: FootprintSegment[];
  events: FootprintEvent[];
}

interface FootprintsResponse {
  date: string;
  employees: EmployeeDailyFootprint[];
}

interface EmployeeCalendarDayMark {
  date: string;
  kind: "overtime" | "late_early" | "leave" | "mixed";
  badges: string[];
  lateDetails: string[];
  earlyDetails: string[];
  overtimeHours: number;
  overtimeRanges: string[];
  overtimeNotes: string[];
  leaveDetails: string[];
}

interface CameraCoord {
  camId: string;
  name: string;
  x_m: number;
  y_m: number;
  z_m: number;
}

const ROUTE_COLORS = ["#f97316", "#0ea5e9", "#10b981", "#ec4899", "#8b5cf6", "#eab308"];

function formatBeijingTime(isoUtc: string | null, withSeconds = false): string {
  if (!isoUtc) return withSeconds ? "--:--:--" : "--:--";
  const d = new Date(isoUtc);
  if (Number.isNaN(d.getTime())) return withSeconds ? "--:--:--" : "--:--";
  return d.toLocaleTimeString("zh-CN", {
    timeZone: "Asia/Shanghai",
    hour: "2-digit",
    minute: "2-digit",
    second: withSeconds ? "2-digit" : undefined,
    hour12: false,
  });
}

function formatDuration(minutes: number): string {
  if (minutes <= 0) return "不足 1 分钟";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} 分钟`;
  if (m === 0) return `${h} 小时`;
  return `${h} 小时 ${m} 分钟`;
}

function segmentStayMinutes(seg: FootprintSegment): number {
  const diff = Date.parse(seg.endUtc) - Date.parse(seg.startUtc);
  if (Number.isNaN(diff) || diff <= 0) return 0;
  return Math.round(diff / 60000);
}

function isOlderThan14Days(dateStr: string): boolean {
  const targetMs = Date.parse(`${dateStr}T00:00:00.000+08:00`);
  if (Number.isNaN(targetMs)) return false;
  return Date.now() - targetMs > 14 * 86_400_000;
}

function parseYmdLocal(ymd: string): Date | undefined {
  const parts = ymd.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return undefined;
  return new Date(parts[0], parts[1] - 1, parts[2]);
}

function formatYmdLocal(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function StaffFootprintPage({
  user,
  today,
  yesterday,
  onBackHome,
}: {
  user: AuthUser;
  today: string;
  yesterday: string;
  onBackHome: () => void;
}) {
  const [selectedDate, setSelectedDate] = useState(today);
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState<Date>(() => parseYmdLocal(today) ?? new Date());
  const [calendarMarks, setCalendarMarks] = useState<Record<string, EmployeeCalendarDayMark>>({});
  const [calendarLoading, setCalendarLoading] = useState(false);
  const [hoveredCalendarDate, setHoveredCalendarDate] = useState<string | null>(null);
  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const [adminTab, setAdminTab] = useState<"leave" | "overtime" | "normal">("leave");
  const [adminPeriod, setAdminPeriod] = useState<"full_day" | "am" | "pm" | "hours">("full_day");
  const [adminHourlySlot, setAdminHourlySlot] = useState<"am_late" | "am_early" | "pm_late" | "pm_early">("am_late");
  const [adminHourlyHours, setAdminHourlyHours] = useState<number>(1);
  const [adminLeaveType, setAdminLeaveType] = useState<"auto" | "other" | "comp_off" | "personal" | "sick">("auto");
  const [adminStartTime, setAdminStartTime] = useState("17:30");
  const [adminEndTime, setAdminEndTime] = useState("20:30");
  const [adminNote, setAdminNote] = useState("");
  const [adminSubmitting, setAdminSubmitting] = useState(false);
  const [adminMsg, setAdminMsg] = useState("");
  const [adminDayLeaves, setAdminDayLeaves] = useState<
    Array<{ leaveId: string; period: string; hours: number; leaveType: string; reason: string | null }>
  >([]);
  const [viewMode, setViewMode] = useState<"2d" | "3d">("2d");
  const [locateMode, setLocateMode] = useState<"person" | "all_latest">("person");
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");
  const [employees, setEmployees] = useState<EmployeeDailyFootprint[]>([]);
  const [selectedPersonName, setSelectedPersonName] = useState<string | null>(null);

  // 精确到单次识别事件索引的游标（彻底避免同一分钟内跨摄像头碰撞导致时间/地点/图片不一致）
  const [activeEventIdx, setActiveEventIdx] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [lastSyncTimeLabel, setLastSyncTimeLabel] = useState<string>("");
  const lastEventCountRef = useRef<number>(0);
  const selectedPersonRef = useRef<string | null>(null);
  selectedPersonRef.current = selectedPersonName;

  const [previewPhoto, setPreviewPhoto] = useState<{
    url: string;
    title: string;
    timeLabel: string;
  } | null>(null);

  const cameraMap = useMemo(() => {
    const map = new Map<string, CameraCoord>();
    for (const obj of defaultSiteSpatial.objects) {
      if (obj.kind === "camera_mount" && obj.pose.x_m !== null && obj.pose.z_m !== null) {
        map.set(obj.cam_id, {
          camId: obj.cam_id,
          name: obj.name,
          x_m: obj.pose.x_m,
          y_m: obj.pose.y_m ?? 2.5,
          z_m: obj.pose.z_m,
        });
      }
    }
    return map;
  }, []);

  useEffect(() => {
    if (!selectedDate) return;
    let cancelled = false;

    const loadFootprints = async (silent: boolean) => {
      if (!silent) {
        setLoading(true);
        setErrorMsg("");
        setIsPlaying(false);
      }
      try {
        const res = await fetch(`/api/footprints?date=${encodeURIComponent(selectedDate)}`);
        const data = (await res.json()) as FootprintsResponse & { error?: string };
        if (!res.ok) throw new Error(data.error || "加载员工足迹失败");
        if (cancelled) return;
        const list = data.employees ?? [];
        setEmployees(list);
        setLastSyncTimeLabel(
          new Date().toLocaleTimeString("zh-CN", {
            timeZone: "Asia/Shanghai",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hour12: false,
          }),
        );
        const firstActive = list.find((e) => e.events.length > 0) ?? list[0] ?? null;
        setSelectedPersonName((prev) => {
          if (prev && list.some((e) => e.personName === prev)) return prev;
          return firstActive ? firstActive.personName : null;
        });

        // 后台无感刷新时：若用户正停留在最新一条记录上，自动跟进到新到达的记录
        if (silent) {
          const targetName = selectedPersonRef.current;
          const targetEmp = list.find((e) => e.personName === targetName);
          const newLen = targetEmp?.events.length ?? 0;
          const oldLen = lastEventCountRef.current;
          if (newLen > oldLen) {
            setActiveEventIdx((prevIdx) => (prevIdx >= oldLen - 1 ? newLen - 1 : prevIdx));
            lastEventCountRef.current = newLen;
          }
        }
      } catch (err) {
        if (!cancelled && !silent) {
          setErrorMsg(err instanceof Error ? err.message : "加载员工足迹失败");
        }
      } finally {
        if (!cancelled && !silent) setLoading(false);
      }
    };

    void loadFootprints(false);

    // 仅针对“今天”开启 20 秒无感静默轮询，窗口切回前台时立即同步一次
    if (selectedDate !== today) {
      return () => {
        cancelled = true;
      };
    }

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadFootprints(true);
      }
    }, 20000);

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void loadFootprints(true);
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [selectedDate, today]);

  const employeeStats = useMemo(() => {
    return employees.map((emp, idx) => ({
      ...emp,
      color: ROUTE_COLORS[idx % ROUTE_COLORS.length],
    }));
  }, [employees]);

  const selectedEmployee = useMemo(
    () => employeeStats.find((e) => e.personName === selectedPersonName) ?? null,
    [employeeStats, selectedPersonName],
  );

  // 选中日期切换时同步日历展示月份
  useEffect(() => {
    const parsed = parseYmdLocal(selectedDate);
    if (parsed) setCalendarMonth(parsed);
  }, [selectedDate]);

  // 根据当前选中的员工与日历月份拉取月度特殊考勤标记（加班/迟到/早退/休息请假，正常出勤不标）
  const calendarMonthKey = `${calendarMonth.getFullYear()}-${String(calendarMonth.getMonth() + 1).padStart(2, "0")}`;
  const reloadCalendarMarks = useCallback(async () => {
    const personId = selectedEmployee?.personId;
    if (!personId) {
      setCalendarMarks({});
      return;
    }
    setCalendarLoading(true);
    try {
      const res = await fetch(
        `/api/footprints/calendar?personId=${encodeURIComponent(personId)}&month=${encodeURIComponent(calendarMonthKey)}`,
      );
      const data = res.ok
        ? ((await res.json()) as { marks?: Record<string, EmployeeCalendarDayMark> })
        : null;
      setCalendarMarks(data?.marks ?? {});
    } catch {
      setCalendarMarks({});
    } finally {
      setCalendarLoading(false);
    }
  }, [selectedEmployee?.personId, calendarMonthKey]);

  useEffect(() => {
    void reloadCalendarMarks();
  }, [reloadCalendarMarks]);

  const loadAdminDayDetail = useCallback(async (personId: string, dStr: string) => {
    try {
      const res = await fetch(
        `/api/attendance/quick-status?personId=${encodeURIComponent(personId)}&date=${encodeURIComponent(dStr)}`,
      );
      if (!res.ok) return;
      const data = (await res.json()) as {
        dayLeaves?: Array<{ leaveId: string; period: string; hours: number; leaveType: string; reason: string | null }>;
      };
      setAdminDayLeaves(data.dayLeaves ?? []);
    } catch {
      setAdminDayLeaves([]);
    }
  }, []);

  const openAdminModalForDate = useCallback(
    (dStr: string) => {
      if (user.role !== "admin" || !selectedEmployee?.personId) return;
      setSelectedDate(dStr);
      setDatePickerOpen(false);
      setAdminMsg("");
      setAdminNote("");
      setAdminModalOpen(true);
      void loadAdminDayDetail(selectedEmployee.personId, dStr);
    },
    [user.role, selectedEmployee?.personId, loadAdminDayDetail],
  );

  const activeHoverMark = useMemo(() => {
    const key = hoveredCalendarDate ?? selectedDate;
    return calendarMarks[key] ?? null;
  }, [hoveredCalendarDate, selectedDate, calendarMarks]);

  // 切换员工或日期时，游标默认定位到当天的最后一次识别记录
  useEffect(() => {
    setIsPlaying(false);
    const total = selectedEmployee?.events.length ?? 0;
    lastEventCountRef.current = total;
    setActiveEventIdx(total > 0 ? total - 1 : 0);
  }, [selectedEmployee?.personName, selectedDate]);

  // 自动回放定时器（按精确抓拍节点逐条推进）
  useEffect(() => {
    if (!isPlaying || !selectedEmployee) return;
    const maxIdx = selectedEmployee.events.length - 1;
    if (maxIdx <= 0) {
      setIsPlaying(false);
      return;
    }
    const timer = window.setInterval(() => {
      setActiveEventIdx((prev) => {
        if (prev >= maxIdx) {
          setIsPlaying(false);
          return maxIdx;
        }
        return prev + 1;
      });
    }, 900);
    return () => window.clearInterval(timer);
  }, [isPlaying, selectedEmployee]);

  // 当前唯一锁定的事件对象
  const activeEvent = useMemo<FootprintEvent | null>(() => {
    if (!selectedEmployee || selectedEmployee.events.length === 0) return null;
    const clamped = Math.max(0, Math.min(selectedEmployee.events.length - 1, activeEventIdx));
    return selectedEmployee.events[clamped] ?? null;
  }, [selectedEmployee, activeEventIdx]);

  // 与 activeEvent 唯一匹配的停留片段（精确到毫秒 + 同一摄像头）
  const activeSegment = useMemo<FootprintSegment | null>(() => {
    if (!selectedEmployee || !activeEvent) return null;
    const activeMs = Date.parse(activeEvent.detectedAtUtc);
    return (
      selectedEmployee.segments.find(
        (seg) =>
          seg.camId === activeEvent.camId &&
          activeMs >= Date.parse(seg.startUtc) &&
          activeMs <= Date.parse(seg.endUtc),
      ) ?? null
    );
  }, [selectedEmployee, activeEvent]);

  // 当前定位应展示的图片（优先用当前事件的 r2Key；若当前帧节流未传图，则回退到同一次停留段里的抓拍图）
  const activePhotoKey = activeEvent?.r2Key ?? activeSegment?.sampleR2Key ?? null;
  const activeCoord = activeEvent ? cameraMap.get(activeEvent.camId) ?? null : null;

  // 生成平面图轨迹与地图定位点
  const { overlayPaths, overlayMarkers } = useMemo<{
    overlayPaths: SpatialOverlayPath[];
    overlayMarkers: SpatialOverlayMarker[];
  }>(() => {
    if (locateMode === "all_latest") {
      const markers: SpatialOverlayMarker[] = [];
      for (const emp of employeeStats) {
        const lastEv = emp.events[emp.events.length - 1];
        if (!lastEv) continue;
        const coord = cameraMap.get(lastEv.camId);
        if (!coord) continue;
        markers.push({
          id: `latest-${emp.personName}`,
          x_m: coord.x_m,
          y_m: 1.5,
          z_m: coord.z_m,
          label: `${emp.personName} (${formatBeijingTime(lastEv.detectedAtUtc, true)})`,
          subLabel: coord.name.replace("B3 · ", ""),
          color: emp.color,
          active: true,
          onClick: () => {
            setSelectedPersonName(emp.personName);
            setLocateMode("person");
            if (lastEv.r2Key) {
              setPreviewPhoto({
                url: `/api/footprints/image?key=${encodeURIComponent(lastEv.r2Key)}`,
                title: `${emp.personName} · ${coord.name}`,
                timeLabel: `${selectedDate} ${formatBeijingTime(lastEv.detectedAtUtc, true)}`,
              });
            }
          },
        });
      }
      return { overlayPaths: [], overlayMarkers: markers };
    }

    if (!selectedEmployee || selectedEmployee.segments.length === 0) {
      return { overlayPaths: [], overlayMarkers: [] };
    }

    const routePts = selectedEmployee.segments
      .map((seg) => {
        const coord = cameraMap.get(seg.camId);
        if (!coord) return null;
        return { x_m: coord.x_m, y_m: 0.3, z_m: coord.z_m };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const paths: SpatialOverlayPath[] =
      routePts.length >= 2
        ? [
            {
              id: `route-${selectedEmployee.personName}`,
              points: routePts,
              color: selectedEmployee.color,
              dashed: true,
              label: `${selectedEmployee.personName} 行动路线`,
            },
          ]
        : [];

    const activeCamId = activeEvent?.camId ?? null;
    const markers: SpatialOverlayMarker[] = [];
    const seenCams = new Set<string>();

    for (const seg of selectedEmployee.segments) {
      if (seenCams.has(seg.camId)) continue;
      seenCams.add(seg.camId);
      const coord = cameraMap.get(seg.camId);
      if (!coord) continue;
      const isActiveCam = seg.camId === activeCamId;

      if (isActiveCam && activeEvent) {
        markers.push({
          id: `active-${coord.camId}`,
          x_m: coord.x_m,
          y_m: 1.5,
          z_m: coord.z_m,
          label: `${selectedEmployee.personName} · ${formatBeijingTime(activeEvent.detectedAtUtc, true)}`,
          subLabel: coord.name.replace("B3 · ", ""),
          color: selectedEmployee.color,
          active: true,
          onClick: activePhotoKey
            ? () =>
                setPreviewPhoto({
                  url: `/api/footprints/image?key=${encodeURIComponent(activePhotoKey)}`,
                  title: `${selectedEmployee.personName} · ${coord.name}`,
                  timeLabel: `${selectedDate} ${formatBeijingTime(activeEvent.detectedAtUtc, true)}`,
                })
            : undefined,
        });
      } else {
        markers.push({
          id: `visited-${coord.camId}`,
          x_m: coord.x_m,
          y_m: 1.2,
          z_m: coord.z_m,
          label: coord.name.replace("B3 · ", ""),
          color: "#64748b",
          active: false,
          onClick: seg.sampleR2Key
            ? () =>
                setPreviewPhoto({
                  url: `/api/footprints/image?key=${encodeURIComponent(seg.sampleR2Key!)}`,
                  title: `${selectedEmployee.personName} · ${coord.name}`,
                  timeLabel: `${selectedDate} ${formatBeijingTime(seg.endUtc, true)}`,
                })
            : undefined,
        });
      }
    }

    return { overlayPaths: paths, overlayMarkers: markers };
  }, [locateMode, employeeStats, selectedEmployee, activeEvent, activePhotoKey, cameraMap, selectedDate]);

  // 点击某一段停留明细时，跳到该段内（优先有图的、否则最后一条）精确事件索引
  const jumpToSegment = (seg: FootprintSegment) => {
    if (!selectedEmployee) return;
    setLocateMode("person");
    setIsPlaying(false);
    const startMs = Date.parse(seg.startUtc);
    const endMs = Date.parse(seg.endUtc);

    let fallbackIdx = -1;
    let photoIdx = -1;
    selectedEmployee.events.forEach((ev, idx) => {
      const ms = Date.parse(ev.detectedAtUtc);
      if (ev.camId === seg.camId && ms >= startMs && ms <= endMs) {
        fallbackIdx = idx;
        if (ev.r2Key) photoIdx = idx;
      }
    });
    if (photoIdx >= 0) {
      setActiveEventIdx(photoIdx);
    } else if (fallbackIdx >= 0) {
      setActiveEventIdx(fallbackIdx);
    }
  };

  const expired14d = isOlderThan14Days(selectedDate);

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      {/* 顶部栏 */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-4 py-2.5">
        <div className="flex items-center gap-2.5">
          <Button type="button" variant="outline" size="sm" onClick={onBackHome} className="h-8 text-xs">
            <ArrowLeft className="mr-1 h-3.5 w-3.5" />
            返回运营助手
          </Button>
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-600 text-white">
              <MapIcon className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-semibold text-foreground">光明基地 · 厂区地图定位与在厂足迹</div>
              <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                <span>按日期查看人员在厂轨迹、最后现身时间与现场抓拍照片</span>
                {selectedDate === today && lastSyncTimeLabel && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-600 dark:text-emerald-400">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
                    实时更新 ({lastSyncTimeLabel})
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Popover
            open={datePickerOpen}
            onOpenChange={(open) => {
              setDatePickerOpen(open);
              if (!open) setHoveredCalendarDate(null);
            }}
          >
            <PopoverTrigger asChild>
              <Button type="button" variant="outline" size="sm" className="h-8 gap-1.5 font-mono text-xs">
                <CalendarIcon data-icon="inline-start" />
                {selectedDate}
                {calendarMarks[selectedDate] && (
                  <span
                    className={`ml-0.5 inline-block h-1.5 w-1.5 rounded-full ${
                      calendarMarks[selectedDate].kind === "overtime"
                        ? "bg-amber-500"
                        : calendarMarks[selectedDate].kind === "late_early"
                          ? "bg-rose-500"
                          : calendarMarks[selectedDate].kind === "leave"
                            ? "bg-sky-500"
                            : "bg-amber-400"
                    }`}
                  />
                )}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-[300px] p-0" align="end">
              <div className="flex items-center justify-between border-b border-border/70 px-3 py-2 text-xs">
                <span className="font-medium text-foreground">
                  {selectedEmployee ? `${selectedEmployee.personName} · 月度考勤标记` : "选择日期"}
                </span>
                {calendarLoading && <span className="text-[11px] text-muted-foreground">加载中...</span>}
              </div>
              <Calendar
                mode="single"
                selected={parseYmdLocal(selectedDate)}
                month={calendarMonth}
                onMonthChange={(m) => {
                  setCalendarMonth(m);
                  setHoveredCalendarDate(null);
                }}
                disabled={today ? { after: parseYmdLocal(today) ?? new Date() } : undefined}
                onSelect={(day) => {
                  if (!day) return;
                  setSelectedDate(formatYmdLocal(day));
                  setDatePickerOpen(false);
                }}
                components={{
                  DayButton: ({ day, modifiers, children, className, onMouseEnter, onMouseLeave, ...btnProps }) => {
                    const dStr = formatYmdLocal(day.date);
                    const mark = !modifiers.outside ? calendarMarks[dStr] : undefined;
                    // 根据加班时长动态计算进度条宽度 (1h~4h 对应 35%~100%)，正常出勤无进度条
                    const otRatio = mark?.overtimeHours
                      ? Math.min(100, Math.max(35, Math.round((mark.overtimeHours / 4) * 100)))
                      : 100;
                    const barColor =
                      mark?.kind === "overtime"
                        ? "bg-amber-500"
                        : mark?.kind === "late_early"
                          ? "bg-rose-500"
                          : mark?.kind === "leave"
                            ? "bg-sky-500"
                            : "bg-gradient-to-r from-rose-500 via-amber-500 to-sky-500";
                    return (
                      <CalendarDayButton
                        day={day}
                        modifiers={modifiers}
                        className={`relative pb-1.5 ${className ?? ""}`}
                        onMouseEnter={(e) => {
                          if (mark) setHoveredCalendarDate(dStr);
                          onMouseEnter?.(e);
                        }}
                        onMouseLeave={(e) => {
                          setHoveredCalendarDate((prev) => (prev === dStr ? null : prev));
                          onMouseLeave?.(e);
                        }}
                        {...btnProps}
                      >
                        {children}
                        {mark && (
                          <span className="pointer-events-none absolute inset-x-1.5 bottom-1 h-1 overflow-hidden rounded-full bg-muted/60">
                            <span
                              className={`block h-full rounded-full ${barColor}`}
                              style={{ width: `${mark.kind === "overtime" ? otRatio : 100}%` }}
                            />
                          </span>
                        )}
                      </CalendarDayButton>
                    );
                  },
                }}
              />
              <div className="border-t border-border/70 bg-muted/30 px-3 py-2 text-[11px]">
                <div className="mb-1.5 flex items-center gap-3 text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <span className="inline-block h-1.5 w-3 rounded-full bg-amber-500" />
                    加班
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="inline-block h-1.5 w-3 rounded-full bg-rose-500" />
                    迟到/早退
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="inline-block h-1.5 w-3 rounded-full bg-sky-500" />
                    休息/请假
                  </span>
                </div>
                {activeHoverMark ? (
                  <div className="space-y-1 rounded-md border border-border/70 bg-background/90 p-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-foreground">{activeHoverMark.date}</span>
                      <div className="flex flex-wrap gap-1">
                        {activeHoverMark.badges.map((b) => (
                          <Badge key={b} variant="secondary" className="h-4 px-1.5 text-[10px]">
                            {b}
                          </Badge>
                        ))}
                      </div>
                    </div>
                    {activeHoverMark.lateDetails.map((txt, idx) => (
                      <div key={`late-${idx}`} className="text-rose-500 dark:text-rose-400">
                        • {txt}
                      </div>
                    ))}
                    {activeHoverMark.earlyDetails.map((txt, idx) => (
                      <div key={`early-${idx}`} className="text-rose-500 dark:text-rose-400">
                        • {txt}
                      </div>
                    ))}
                    {activeHoverMark.overtimeHours > 0 && (
                      <div className="text-amber-600 dark:text-amber-400">
                        • 晚间加班 {activeHoverMark.overtimeHours}h
                        {activeHoverMark.overtimeRanges.length > 0
                          ? `（${activeHoverMark.overtimeRanges.join("、")}）`
                          : ""}
                      </div>
                    )}
                    {activeHoverMark.overtimeNotes.map((note, idx) => (
                      <div key={`note-${idx}`} className="leading-snug text-muted-foreground">
                        备注：{note}
                      </div>
                    ))}
                    {activeHoverMark.leaveDetails.map((txt, idx) => (
                      <div key={`lv-${idx}`} className="text-sky-600 dark:text-sky-400">
                        • {txt}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-muted-foreground">
                    正常上班日不显示标记；鼠标悬停带色条的日期可查看详情。
                  </div>
                )}
                {user.role === "admin" && selectedEmployee?.personId && (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => openAdminModalForDate(hoveredCalendarDate ?? selectedDate)}
                    className="mt-2 h-9 w-full text-xs font-semibold"
                  >
                    主管登记休息 / 请假 / 补卡（{hoveredCalendarDate ?? selectedDate}）
                  </Button>
                )}
              </div>
            </PopoverContent>
          </Popover>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              const ym = selectedDate.slice(0, 7);
              void downloadMonthlyAttendanceCsv(ym, true).catch((err) => {
                setErrorMsg(err instanceof Error ? err.message : "导出月报失败");
              });
            }}
            className="h-8 gap-1 text-xs"
            title="导出当月全员考勤汇总与明细 (Excel CSV)"
          >
            <Download className="h-3.5 w-3.5" />
            导出月报
          </Button>
          <Button
            type="button"
            variant={selectedDate === today ? "default" : "outline"}
            size="sm"
            onClick={() => setSelectedDate(today)}
            className="h-8 text-xs"
          >
            今天
          </Button>
          <Button
            type="button"
            variant={selectedDate === yesterday ? "default" : "outline"}
            size="sm"
            onClick={() => setSelectedDate(yesterday)}
            className="h-8 text-xs"
          >
            昨天
          </Button>

          <div className="flex items-center rounded-lg border border-border bg-muted p-0.5">
            <button
              type="button"
              onClick={() => setLocateMode("person")}
              className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                locateMode === "person" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"
              }`}
            >
              <User className="h-3 w-3" />
              个人回放
            </button>
            <button
              type="button"
              onClick={() => setLocateMode("all_latest")}
              className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                locateMode === "all_latest" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"
              }`}
            >
              <Users className="h-3 w-3" />
              全员最新位置
            </button>
          </div>

          <div className="flex items-center rounded-lg border border-border bg-muted p-0.5">
            <button
              type="button"
              onClick={() => setViewMode("2d")}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                viewMode === "2d" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"
              }`}
            >
              二维平面图
            </button>
            <button
              type="button"
              onClick={() => setViewMode("3d")}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                viewMode === "3d" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"
              }`}
            >
              三维视角
            </button>
          </div>

          <Badge variant="outline" className="hidden sm:inline-flex">
            {user.name}
          </Badge>
          <ThemeToggle defaultTheme="light" />
        </div>
      </header>

      {/* 主内容区域 */}
      <div className="flex flex-1 flex-col gap-3 p-3 lg:flex-row">
        {/* 左侧员工考勤列表与行动明细 */}
        <aside className="flex w-full shrink-0 flex-col gap-2.5 lg:w-84">
          <Card className="p-3">
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-sm font-semibold">
                <User className="h-4 w-4 text-sky-600" />
                员工列表 ({selectedDate})
              </div>
              <span className="text-[11px] text-muted-foreground">点击定位回放</span>
            </div>

            {loading ? (
              <LoadingState variant="inline" label="正在读取当日识别与考勤..." />
            ) : errorMsg ? (
              <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">
                {errorMsg}
              </div>
            ) : employeeStats.length === 0 ? (
              <div className="py-6 text-center text-xs text-muted-foreground">暂无在职员工名单</div>
            ) : (
              <div className="space-y-2">
                {employeeStats.map((emp) => {
                  const isSelected = emp.personName === selectedPersonName;
                  const hasActivity = emp.events.length > 0 || emp.estimatedOvertimeHours > 0;
                  const startClock = emp.amIn ?? emp.pmIn ?? formatBeijingTime(emp.firstSeenUtc);
                  const endClock = emp.latestTime ?? emp.pmOut ?? formatBeijingTime(emp.lastSeenUtc);
                  return (
                    <button
                      key={emp.personName}
                      type="button"
                      onClick={() => {
                        setSelectedPersonName(emp.personName);
                        setLocateMode("person");
                      }}
                      className={`w-full rounded-lg border p-2.5 text-left transition ${
                        isSelected && locateMode === "person"
                          ? "border-sky-500 bg-sky-500/10 ring-1 ring-sky-500/30"
                          : "border-border bg-background hover:border-slate-400"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: hasActivity ? emp.color : "#94a3b8" }}
                          />
                          <span className="text-sm font-semibold">{emp.personName}</span>
                        </div>
                        {emp.estimatedOvertimeHours > 0 ? (
                          <Badge className="bg-amber-600 text-[10px] text-white hover:bg-amber-700">
                            17:30后在厂 {emp.estimatedOvertimeHours}h
                          </Badge>
                        ) : hasActivity ? (
                          <Badge variant="secondary" className="text-[10px]">
                            日间在厂
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="text-[10px] text-muted-foreground">
                            暂无记录
                          </Badge>
                        )}
                      </div>

                      {hasActivity ? (
                        <div className="mt-2 space-y-1 text-[11px] text-muted-foreground">
                          <div className="flex items-center justify-between">
                            <span className="flex items-center gap-1">
                              <Clock className="h-3 w-3 text-sky-500" />
                              首见 {startClock} · 末见 {endClock}
                            </span>
                            <span className="text-emerald-600 dark:text-emerald-400">
                              跨度 {formatDuration(emp.workMinutes)}
                            </span>
                          </div>
                          {emp.overtimeRanges.length > 0 && (
                            <div className="text-[10px] text-amber-600 dark:text-amber-400">
                              晚间在厂时段：{emp.overtimeRanges.join("、")}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="mt-1.5 text-[11px] text-muted-foreground">当日尚未识别到进厂记录</div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
            <div className="mt-2 border-t border-border pt-2 text-[10px] leading-relaxed text-muted-foreground">
              注：仅展示摄像头识别到的在厂轨迹与最后现身时间，仅供管理参考，不作为考勤或加班核定依据。
            </div>
          </Card>

          {/* 当前定位时刻抓拍 + 行动明细 */}
          {selectedEmployee && (
            <Card className="flex max-h-[430px] flex-1 flex-col p-3">
              <div className="mb-2 flex items-center justify-between border-b border-border pb-2">
                <div className="flex items-center gap-1.5 text-sm font-semibold">
                  <Route className="h-4 w-4 text-orange-500" />
                  {selectedEmployee.personName} · 行动明细
                </div>
                {selectedEmployee.segments.length > 0 && (
                  <span className="text-[11px] text-muted-foreground">
                    共 {selectedEmployee.totalHits} 次抓拍
                  </span>
                )}
              </div>

              {activeEvent && (
                <div className="mb-2.5 rounded-lg border border-border bg-muted/40 p-2">
                  <div className="mb-1.5 flex items-center justify-between text-[11px]">
                    <span className="font-medium text-foreground">
                      {formatBeijingTime(activeEvent.detectedAtUtc, true)} ·{" "}
                      {activeCoord ? activeCoord.name : activeEvent.camId}
                    </span>
                    <span className="text-muted-foreground">当前定位抓拍</span>
                  </div>
                  {activePhotoKey ? (
                    <button
                      type="button"
                      onClick={() =>
                        setPreviewPhoto({
                          url: `/api/footprints/image?key=${encodeURIComponent(activePhotoKey)}`,
                          title: `${selectedEmployee.personName} · ${activeCoord ? activeCoord.name : activeEvent.camId}`,
                          timeLabel: `${selectedDate} ${formatBeijingTime(activeEvent.detectedAtUtc, true)}`,
                        })
                      }
                      className="group relative block w-full overflow-hidden rounded-md border border-border"
                    >
                      <img
                        src={`/api/footprints/image?key=${encodeURIComponent(activePhotoKey)}`}
                        alt="现场抓拍"
                        className="h-32 w-full object-cover transition group-hover:scale-[1.02]"
                      />
                      <span className="absolute bottom-1.5 right-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-white">
                        点击查看大图
                      </span>
                    </button>
                  ) : (
                    <div className="flex h-16 items-center justify-center rounded-md border border-dashed border-border px-2 text-center text-[11px] text-muted-foreground">
                      {expired14d
                        ? "该记录已超过 14 天图片保存期，仅保留文字轨迹"
                        : "该时段仅记录了人脸识别，未额外留存现场图片"}
                    </div>
                  )}
                </div>
              )}

              {selectedEmployee.segments.length === 0 ? (
                <div className="py-6 text-center text-xs text-muted-foreground">
                  {selectedDate} 暂无该员工的摄像头识别轨迹。
                </div>
              ) : (
                <div className="flex-1 space-y-1.5 overflow-y-auto pr-1">
                  {selectedEmployee.segments.map((seg, idx) => {
                    const coord = cameraMap.get(seg.camId);
                    const stayMins = segmentStayMinutes(seg);
                    const isCurrentSeg = activeSegment === seg;

                    return (
                      <div
                        key={`${seg.camId}-${seg.startUtc}-${idx}`}
                        onClick={() => jumpToSegment(seg)}
                        className={`flex cursor-pointer items-start gap-2 rounded-md border px-2.5 py-1.5 text-xs transition ${
                          isCurrentSeg
                            ? "border-sky-500 bg-sky-500/10"
                            : "border-border/70 bg-background/60 hover:border-slate-400"
                        }`}
                      >
                        <span
                          className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white"
                          style={{ backgroundColor: selectedEmployee.color }}
                        >
                          {idx + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1">
                            <span className="truncate font-medium text-foreground">
                              {coord ? coord.name : seg.camId}
                            </span>
                            {seg.sampleR2Key && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  jumpToSegment(seg);
                                  setPreviewPhoto({
                                    url: `/api/footprints/image?key=${encodeURIComponent(seg.sampleR2Key!)}`,
                                    title: `${selectedEmployee.personName} · ${coord ? coord.name : seg.camId}`,
                                    timeLabel: `${selectedDate} ${formatBeijingTime(seg.endUtc, true)}`,
                                  });
                                }}
                                className="inline-flex shrink-0 items-center gap-0.5 rounded border border-border bg-card px-1.5 py-0.5 text-[10px] text-sky-600 hover:bg-accent"
                              >
                                <Camera className="h-2.5 w-2.5" />
                                看图
                              </button>
                            )}
                          </div>
                          <div className="mt-0.5 text-[11px] text-muted-foreground">
                            {formatBeijingTime(seg.startUtc, true)}
                            {seg.endUtc !== seg.startUtc ? ` ~ ${formatBeijingTime(seg.endUtc, true)}` : ""}
                            {stayMins > 0 ? `（停留约 ${stayMins} 分钟）` : ""}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          )}
        </aside>

        {/* 右侧 2D / 3D 平面图 + 底部精确时间进度条 */}
        <main className="flex min-w-0 flex-1 flex-col gap-2.5">
          <div className="min-h-0 flex-1">
            {viewMode === "2d" ? (
              <Spatial2DViewer
                showEngineeringLayers={false}
                showSidebar={false}
                overlayPaths={overlayPaths}
                overlayMarkers={overlayMarkers}
              />
            ) : (
              <Spatial3DViewer
                showEngineeringLayers={false}
                showSidebar={false}
                overlayPaths={overlayPaths}
                overlayMarkers={overlayMarkers}
              />
            )}
          </div>

          {locateMode === "person" && selectedEmployee && selectedEmployee.events.length > 0 && (
            <Card className="flex flex-wrap items-center gap-3 px-4 py-2.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  if (!isPlaying && activeEventIdx >= selectedEmployee.events.length - 1) {
                    setActiveEventIdx(0);
                  }
                  setIsPlaying((p) => !p);
                }}
                className="h-8 text-xs"
              >
                {isPlaying ? (
                  <>
                    <Pause className="mr-1 h-3.5 w-3.5" />
                    暂停
                  </>
                ) : (
                  <>
                    <Play className="mr-1 h-3.5 w-3.5" />
                    轨迹回放
                  </>
                )}
              </Button>

              <div className="flex min-w-[200px] flex-1 items-center gap-2.5">
                <span className="font-mono text-xs text-muted-foreground">
                  {formatBeijingTime(selectedEmployee.events[0].detectedAtUtc, true)}
                </span>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0, selectedEmployee.events.length - 1)}
                  value={Math.max(0, Math.min(selectedEmployee.events.length - 1, activeEventIdx))}
                  onChange={(e) => {
                    setIsPlaying(false);
                    setActiveEventIdx(Number(e.target.value));
                  }}
                  className="flex-1 accent-sky-600"
                />
                <span className="font-mono text-xs text-muted-foreground">
                  {formatBeijingTime(
                    selectedEmployee.events[selectedEmployee.events.length - 1].detectedAtUtc,
                    true,
                  )}
                </span>
              </div>

              <div className="flex items-center gap-2 text-xs">
                {activeEvent && (
                  <Badge variant="outline" className="font-mono text-sky-600 dark:text-sky-400">
                    {formatBeijingTime(activeEvent.detectedAtUtc, true)}（第 {activeEventIdx + 1}/
                    {selectedEmployee.events.length} 次）
                  </Badge>
                )}
                {activeCoord && (
                  <span className="text-muted-foreground">
                    所在位置：<strong className="text-foreground">{activeCoord.name}</strong>
                  </span>
                )}
              </div>
            </Card>
          )}
        </main>
      </div>

      {/* 主管日历考勤/休息/补卡弹窗 */}
      <Dialog open={adminModalOpen} onOpenChange={setAdminModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-lg">
              {selectedEmployee?.personName} · {selectedDate} 考勤处理
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2">
              {[
                { key: "leave", label: "登记休息/请假" },
                { key: "overtime", label: "补录加班" },
                { key: "normal", label: "补正常打卡" },
              ].map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => {
                    setAdminTab(t.key as typeof adminTab);
                    setAdminMsg("");
                  }}
                  className={`h-11 rounded-lg border text-sm font-semibold ${
                    adminTab === t.key
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-background text-foreground"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {adminDayLeaves.length > 0 && (
              <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-3">
                <div className="text-xs font-semibold text-muted-foreground">当天已登记记录</div>
                {adminDayLeaves.map((lv) => (
                  <div key={lv.leaveId} className="flex items-center justify-between gap-2 text-sm">
                    <span>
                      {lv.period === "full_day" ? "全天" : lv.period === "am" ? "上午" : lv.period === "pm" ? "下午" : "按小时"} · {lv.hours}h
                      {lv.reason ? `（${lv.reason}）` : ""}
                    </span>
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      disabled={adminSubmitting}
                      onClick={async () => {
                        if (!selectedEmployee?.personId) return;
                        setAdminSubmitting(true);
                        setAdminMsg("");
                        try {
                          const res = await fetch(`/api/attendance/leave/${encodeURIComponent(lv.leaveId)}`, {
                            method: "DELETE",
                          });
                          if (!res.ok) throw new Error("撤销失败");
                          setAdminMsg("已撤销记录");
                          await Promise.all([
                            loadAdminDayDetail(selectedEmployee.personId, selectedDate),
                            reloadCalendarMarks(),
                          ]);
                        } catch (err) {
                          setAdminMsg(err instanceof Error ? err.message : "撤销失败");
                        } finally {
                          setAdminSubmitting(false);
                        }
                      }}
                    >
                      撤销
                    </Button>
                  </div>
                ))}
              </div>
            )}

            {adminTab === "leave" && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { value: "full_day", label: "全天 (8h)" },
                    { value: "am", label: "上午 (4.5h)" },
                    { value: "pm", label: "下午 (3.5h)" },
                    { value: "hours", label: "按小时 (晚来/早走)" },
                  ].map((p) => (
                    <button
                      key={p.value}
                      type="button"
                      onClick={() => setAdminPeriod(p.value as typeof adminPeriod)}
                      className={`h-11 rounded-lg border text-sm font-semibold ${
                        adminPeriod === p.value
                          ? "border-primary bg-primary/15 text-primary"
                          : "border-border bg-background"
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                {adminPeriod === "hours" && (
                  <div className="space-y-2 rounded-lg border border-primary/30 bg-primary/5 p-2.5">
                    <div className="grid grid-cols-4 gap-1.5">
                      {[
                        { value: "am_late", label: "上午晚来" },
                        { value: "am_early", label: "上午早走" },
                        { value: "pm_late", label: "下午晚来" },
                        { value: "pm_early", label: "下午早走" },
                      ].map((s) => (
                        <button
                          key={s.value}
                          type="button"
                          onClick={() => setAdminHourlySlot(s.value as typeof adminHourlySlot)}
                          className={`h-9 rounded border text-xs font-semibold ${
                            adminHourlySlot === s.value
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border bg-background"
                          }`}
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>
                    <div className="grid grid-cols-5 gap-1.5">
                      {[0.5, 1, 1.5, 2, 3].map((h) => (
                        <button
                          key={h}
                          type="button"
                          onClick={() => setAdminHourlyHours(h)}
                          className={`h-9 rounded border text-xs font-bold ${
                            adminHourlyHours === h
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border bg-background"
                          }`}
                        >
                          {h}h
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { value: "auto", label: "自动优先扣月休" },
                    { value: "other", label: "记为本月休息" },
                    { value: "comp_off", label: "扣可调休余额" },
                    { value: "personal", label: "记为事假/急事" },
                  ].map((lt) => (
                    <button
                      key={lt.value}
                      type="button"
                      onClick={() => setAdminLeaveType(lt.value as typeof adminLeaveType)}
                      className={`h-11 rounded-lg border text-sm font-medium ${
                        adminLeaveType === lt.value
                          ? "border-primary bg-primary/15 text-primary"
                          : "border-border bg-background"
                      }`}
                    >
                      {lt.label}
                    </button>
                  ))}
                </div>
                <Input
                  value={adminNote}
                  onChange={(e) => setAdminNote(e.target.value)}
                  placeholder="填写原因（例如：家里有事临时请假）"
                  className="h-11 text-base"
                />
                <Button
                  type="button"
                  disabled={adminSubmitting}
                  className="h-12 w-full text-base font-bold"
                  onClick={async () => {
                    if (!selectedEmployee?.personId) return;
                    setAdminSubmitting(true);
                    setAdminMsg("");
                    try {
                      const res = await fetch("/api/attendance/leave", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          personId: selectedEmployee.personId,
                          date: selectedDate,
                          period: adminPeriod,
                          hours: adminPeriod === "hours" ? adminHourlyHours : undefined,
                          hourlySlot: adminPeriod === "hours" ? adminHourlySlot : undefined,
                          leaveType: adminLeaveType,
                          reason: adminNote.trim() || (adminPeriod === "hours" ? "" : "主管日历登记"),
                        }),
                      });
                      const data = (await res.json()) as { error?: string };
                      if (!res.ok) throw new Error(data.error || "保存失败");
                      setAdminMsg("已登记成功！");
                      await Promise.all([
                        loadAdminDayDetail(selectedEmployee.personId, selectedDate),
                        reloadCalendarMarks(),
                      ]);
                    } catch (err) {
                      setAdminMsg(err instanceof Error ? err.message : "保存失败");
                    } finally {
                      setAdminSubmitting(false);
                    }
                  }}
                >
                  {adminSubmitting ? "正在保存..." : "确认登记"}
                </Button>
              </div>
            )}

            {adminTab === "overtime" && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <div className="mb-1 text-xs text-muted-foreground">开始时间</div>
                    <Input type="time" value={adminStartTime} onChange={(e) => setAdminStartTime(e.target.value)} className="h-11 text-base" />
                  </div>
                  <div>
                    <div className="mb-1 text-xs text-muted-foreground">结束时间</div>
                    <Input type="time" value={adminEndTime} onChange={(e) => setAdminEndTime(e.target.value)} className="h-11 text-base" />
                  </div>
                </div>
                <Input
                  value={adminNote}
                  onChange={(e) => setAdminNote(e.target.value)}
                  placeholder="工作内容备注（例如：种西洋菜）"
                  className="h-11 text-base"
                />
                <Button
                  type="button"
                  disabled={adminSubmitting}
                  className="h-12 w-full text-base font-bold"
                  onClick={async () => {
                    if (!selectedEmployee?.personId) return;
                    setAdminSubmitting(true);
                    setAdminMsg("");
                    try {
                      const res = await fetch("/api/attendance/makeup", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          personId: selectedEmployee.personId,
                          date: selectedDate,
                          mode: "overtime",
                          startTime: adminStartTime,
                          endTime: adminEndTime,
                          note: adminNote.trim(),
                        }),
                      });
                      const data = (await res.json()) as { error?: string };
                      if (!res.ok) throw new Error(data.error || "补录失败");
                      setAdminMsg("已补录加班记录！");
                      await reloadCalendarMarks();
                    } catch (err) {
                      setAdminMsg(err instanceof Error ? err.message : "补录失败");
                    } finally {
                      setAdminSubmitting(false);
                    }
                  }}
                >
                  {adminSubmitting ? "正在保存..." : "确认补录加班"}
                </Button>
              </div>
            )}

            {adminTab === "normal" && (
              <div className="space-y-3">
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { value: "full_day", label: "全天出勤" },
                    { value: "am", label: "上午出勤" },
                    { value: "pm", label: "下午出勤" },
                  ].map((p) => (
                    <button
                      key={p.value}
                      type="button"
                      onClick={() => setAdminPeriod(p.value as typeof adminPeriod)}
                      className={`h-12 rounded-lg border text-sm font-semibold ${
                        adminPeriod === p.value
                          ? "border-primary bg-primary/15 text-primary"
                          : "border-border bg-background"
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <Input
                  value={adminNote}
                  onChange={(e) => setAdminNote(e.target.value)}
                  placeholder="补卡备注（选填）"
                  className="h-11 text-base"
                />
                <Button
                  type="button"
                  disabled={adminSubmitting}
                  className="h-12 w-full text-base font-bold"
                  onClick={async () => {
                    if (!selectedEmployee?.personId) return;
                    setAdminSubmitting(true);
                    setAdminMsg("");
                    try {
                      const res = await fetch("/api/attendance/makeup", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          personId: selectedEmployee.personId,
                          date: selectedDate,
                          mode: "normal_day",
                          period: adminPeriod === "hours" ? "full_day" : adminPeriod,
                          note: adminNote.trim(),
                        }),
                      });
                      const data = (await res.json()) as { error?: string };
                      if (!res.ok) throw new Error(data.error || "补卡失败");
                      setAdminMsg("已补录正常出勤！");
                      await reloadCalendarMarks();
                    } catch (err) {
                      setAdminMsg(err instanceof Error ? err.message : "补卡失败");
                    } finally {
                      setAdminSubmitting(false);
                    }
                  }}
                >
                  {adminSubmitting ? "正在保存..." : "确认补录出勤"}
                </Button>
              </div>
            )}

            {adminMsg && (
              <div className="rounded-lg bg-muted px-3 py-2 text-sm font-medium text-foreground">
                {adminMsg}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* 抓拍大图预览弹窗 */}
      {previewPhoto && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => setPreviewPhoto(null)}
        >
          <div
            className="w-full max-w-3xl overflow-hidden rounded-xl border border-border bg-card shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
              <div>
                <div className="text-sm font-semibold text-foreground">{previewPhoto.title}</div>
                <div className="text-xs text-muted-foreground">抓拍时间：{previewPhoto.timeLabel}</div>
              </div>
              <Button type="button" variant="ghost" size="sm" onClick={() => setPreviewPhoto(null)}>
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="bg-black">
              <img src={previewPhoto.url} alt={previewPhoto.title} className="max-h-[75vh] w-full object-contain" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
