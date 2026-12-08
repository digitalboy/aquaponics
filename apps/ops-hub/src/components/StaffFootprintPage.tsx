import {
  defaultSiteSpatial,
  Spatial2DViewer,
  Spatial3DViewer,
  type SpatialOverlayMarker,
  type SpatialOverlayPath,
} from "@aquaponics/spatial-viewer";
import { Badge, Button, Card, LoadingState, ThemeToggle } from "@aquaponics/ui";
import { ArrowLeft, Calendar, Clock, Footprints, Map as MapIcon, Route, User } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { AuthUser } from "../types";

interface FootprintSegment {
  camId: string;
  startUtc: string;
  endUtc: string;
  hitCount: number;
}

interface EmployeeDailyFootprint {
  personId: string | null;
  personName: string;
  role: string | null;
  firstSeenUtc: string | null;
  lastSeenUtc: string | null;
  workMinutes: number;
  totalHits: number;
  segments: FootprintSegment[];
}

interface FootprintsResponse {
  date: string;
  employees: EmployeeDailyFootprint[];
}

interface CameraCoord {
  camId: string;
  name: string;
  x_m: number;
  y_m: number;
  z_m: number;
}

const ROUTE_COLORS = ["#f97316", "#0ea5e9", "#10b981", "#ec4899", "#8b5cf6", "#eab308"];

function formatBeijingTime(isoUtc: string | null): string {
  if (!isoUtc) return "--:--";
  const d = new Date(isoUtc);
  if (Number.isNaN(d.getTime())) return "--:--";
  return d.toLocaleTimeString("zh-CN", {
    timeZone: "Asia/Shanghai",
    hour: "2-digit",
    minute: "2-digit",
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
  const [viewMode, setViewMode] = useState<"2d" | "3d">("2d");
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");
  const [employees, setEmployees] = useState<EmployeeDailyFootprint[]>([]);
  const [selectedPersonName, setSelectedPersonName] = useState<string | null>(null);

  // 从公共空间数据中提取所有摄像头的平面坐标和中文区域名称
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
    setLoading(true);
    setErrorMsg("");

    fetch(`/api/footprints?date=${encodeURIComponent(selectedDate)}`)
      .then(async (res) => {
        const data = (await res.json()) as FootprintsResponse & { error?: string };
        if (!res.ok) throw new Error(data.error || "加载员工足迹失败");
        if (cancelled) return;
        const list = data.employees ?? [];
        setEmployees(list);
        // 自动选中当日第一位有行动记录的员工
        const firstActive = list.find((e) => e.segments.length > 0) ?? list[0] ?? null;
        setSelectedPersonName((prev) => {
          if (prev && list.some((e) => e.personName === prev)) return prev;
          return firstActive ? firstActive.personName : null;
        });
      })
      .catch((err) => {
        if (!cancelled) setErrorMsg(err instanceof Error ? err.message : "加载员工足迹失败");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedDate]);

  // 为每位员工估算当日行走距离（大棚内按直角走廊曼哈顿距离估算，更贴近实际步行路线）
  const employeeStats = useMemo(() => {
    return employees.map((emp, idx) => {
      let distanceMeters = 0;
      const validPoints: CameraCoord[] = [];
      for (const seg of emp.segments) {
        const coord = cameraMap.get(seg.camId);
        if (coord) validPoints.push(coord);
      }
      for (let i = 1; i < validPoints.length; i += 1) {
        const prev = validPoints[i - 1];
        const curr = validPoints[i];
        distanceMeters += Math.abs(curr.x_m - prev.x_m) + Math.abs(curr.z_m - prev.z_m);
      }
      return {
        ...emp,
        distanceMeters: Math.round(distanceMeters),
        color: ROUTE_COLORS[idx % ROUTE_COLORS.length],
      };
    });
  }, [employees, cameraMap]);

  const selectedEmployee = useMemo(
    () => employeeStats.find((e) => e.personName === selectedPersonName) ?? null,
    [employeeStats, selectedPersonName],
  );

  // 生成平面图轨迹与标注点
  const { overlayPaths, overlayMarkers } = useMemo<{
    overlayPaths: SpatialOverlayPath[];
    overlayMarkers: SpatialOverlayMarker[];
  }>(() => {
    if (!selectedEmployee || selectedEmployee.segments.length === 0) {
      return { overlayPaths: [], overlayMarkers: [] };
    }

    const points = selectedEmployee.segments
      .map((seg, idx) => {
        const coord = cameraMap.get(seg.camId);
        if (!coord) return null;
        return {
          x_m: coord.x_m,
          y_m: 0.3,
          z_m: coord.z_m,
          label: `${idx + 1}. ${coord.name}`,
          seg,
          coord,
          order: idx + 1,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const paths: SpatialOverlayPath[] =
      points.length >= 2
        ? [
            {
              id: `route-${selectedEmployee.personName}`,
              points: points.map((p) => ({ x_m: p.x_m, y_m: p.y_m, z_m: p.z_m, label: p.label })),
              color: selectedEmployee.color,
              dashed: true,
              label: `${selectedEmployee.personName} 行动路线`,
            },
          ]
        : [];

    // 同一个摄像头如果多次经过，合并标签序号展示（如 "#1, #4 正门内"）
    const groupedByCam = new Map<
      string,
      { coord: CameraCoord; orders: number[]; firstTime: string; lastTime: string }
    >();
    for (const pt of points) {
      const existing = groupedByCam.get(pt.coord.camId);
      if (existing) {
        existing.orders.push(pt.order);
        existing.lastTime = formatBeijingTime(pt.seg.endUtc);
      } else {
        groupedByCam.set(pt.coord.camId, {
          coord: pt.coord,
          orders: [pt.order],
          firstTime: formatBeijingTime(pt.seg.startUtc),
          lastTime: formatBeijingTime(pt.seg.endUtc),
        });
      }
    }

    const markers: SpatialOverlayMarker[] = Array.from(groupedByCam.values()).map((g) => ({
      id: `marker-${g.coord.camId}`,
      x_m: g.coord.x_m,
      y_m: 1.5,
      z_m: g.coord.z_m,
      label: `#${g.orders.join(",")} ${g.coord.name.replace("B3 · ", "")}`,
      subLabel: `${g.firstTime}~${g.lastTime}`,
      color: selectedEmployee.color,
    }));

    return { overlayPaths: paths, overlayMarkers: markers };
  }, [selectedEmployee, cameraMap]);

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
              <div className="text-sm font-semibold text-foreground">光明基地 · 园区平面图与员工每日足迹</div>
              <div className="text-[11px] text-muted-foreground">
                按日期查看每位员工在各区域的行动路线、估算步行距离与在场工作时间
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* 日期选择与快捷切换 */}
          <div className="flex items-center gap-1 rounded-lg border border-border bg-background px-2 py-1">
            <Calendar className="h-3.5 w-3.5 text-muted-foreground" />
            <input
              type="date"
              value={selectedDate}
              max={today}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="bg-transparent text-xs font-medium outline-none"
            />
          </div>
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

          {/* 2D / 3D 视图切换 */}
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
        {/* 左侧员工列表与当日统计 */}
        <aside className="flex w-full shrink-0 flex-col gap-2.5 lg:w-80">
          <Card className="p-3">
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-sm font-semibold">
                <User className="h-4 w-4 text-sky-600" />
                员工列表 ({selectedDate})
              </div>
              <span className="text-[11px] text-muted-foreground">点击查看路线</span>
            </div>

            {loading ? (
              <LoadingState variant="inline" label="正在读取当日行动记录..." />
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
                  const hasActivity = emp.segments.length > 0;
                  return (
                    <button
                      key={emp.personName}
                      type="button"
                      onClick={() => setSelectedPersonName(emp.personName)}
                      className={`w-full rounded-lg border p-2.5 text-left transition ${
                        isSelected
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
                        <Badge variant={hasActivity ? "default" : "secondary"} className="text-[10px]">
                          {hasActivity ? `经过 ${emp.segments.length} 次区域` : "暂无记录"}
                        </Badge>
                      </div>

                      {hasActivity ? (
                        <div className="mt-2 grid grid-cols-2 gap-1.5 text-[11px] text-muted-foreground">
                          <div className="flex items-center gap-1">
                            <Clock className="h-3 w-3 text-sky-500" />
                            <span>
                              {formatBeijingTime(emp.firstSeenUtc)} ~ {formatBeijingTime(emp.lastSeenUtc)}
                            </span>
                          </div>
                          <div className="flex items-center justify-end gap-1 font-medium text-foreground">
                            <Footprints className="h-3 w-3 text-orange-500" />
                            <span>约 {emp.distanceMeters} 米</span>
                          </div>
                          <div className="col-span-2 text-[11px] text-emerald-600 dark:text-emerald-400">
                            在场跨度：{formatDuration(emp.workMinutes)}
                          </div>
                        </div>
                      ) : (
                        <div className="mt-1.5 text-[11px] text-muted-foreground">当日尚未识别到出勤记录</div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </Card>

          {/* 选中员工的时间轴行动明细 */}
          {selectedEmployee && (
            <Card className="flex max-h-[340px] flex-1 flex-col p-3">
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

              {selectedEmployee.segments.length === 0 ? (
                <div className="py-6 text-center text-xs text-muted-foreground">
                  {selectedDate} 暂无该员工的摄像头识别轨迹。
                </div>
              ) : (
                <div className="flex-1 space-y-2 overflow-y-auto pr-1">
                  {selectedEmployee.segments.map((seg, idx) => {
                    const coord = cameraMap.get(seg.camId);
                    const stayMins = segmentStayMinutes(seg);
                    return (
                      <div
                        key={`${seg.camId}-${seg.startUtc}-${idx}`}
                        className="flex items-start gap-2 rounded-md border border-border/70 bg-background/60 px-2.5 py-1.5 text-xs"
                      >
                        <span
                          className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white"
                          style={{ backgroundColor: selectedEmployee.color }}
                        >
                          {idx + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="font-medium text-foreground">
                            {coord ? coord.name : seg.camId}
                          </div>
                          <div className="mt-0.5 text-[11px] text-muted-foreground">
                            {formatBeijingTime(seg.startUtc)}
                            {seg.endUtc !== seg.startUtc ? ` ~ ${formatBeijingTime(seg.endUtc)}` : ""}
                            {stayMins > 0 ? `（停留约 ${stayMins} 分钟）` : ""}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="mt-2 border-t border-border pt-2 text-[10px] leading-relaxed text-muted-foreground">
                说明：行动距离基于各区域摄像头位置之间的通行路径估算，仅用于日常巡检与工作量参考。
              </div>
            </Card>
          )}
        </aside>

        {/* 右侧 2D / 3D 公共空间平面图（默认隐藏强电/弱电/水路工程图层） */}
        <main className="min-w-0 flex-1">
          {viewMode === "2d" ? (
            <Spatial2DViewer
              showEngineeringLayers={false}
              overlayPaths={overlayPaths}
              overlayMarkers={overlayMarkers}
            />
          ) : (
            <Spatial3DViewer
              showEngineeringLayers={false}
              overlayPaths={overlayPaths}
              overlayMarkers={overlayMarkers}
            />
          )}
        </main>
      </div>
    </div>
  );
}
