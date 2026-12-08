import { ExternalLink, Maximize2, Focus } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type MouseEvent, type WheelEvent } from "react";
import {
  defaultSiteSpatial,
  ENGINEERING_KINDS,
  findAssetBySpatial,
  getEquipmentsByLocation,
  panelsById,
  SURFACE_LABELS,
  type SiteSpatialModel,
  type SpatialBuilding,
  type SpatialObject,
  type SpatialOverlayMarker,
  type SpatialOverlayPath,
  type SpatialOverlayPoint,
} from "./ssot";

export type { SpatialOverlayMarker, SpatialOverlayPath, SpatialOverlayPoint };

interface HoverInfo {
  code: string;
  name?: string;
  status?: "confirmed" | "estimated";
  aliases?: string[];
  panelId?: string;
  d1CamId?: string;
  spatialId?: string;
  x: number;
  y: number;
}

export interface Spatial2DViewerProps {
  initialAssetId?: string | null;
  spatialModel?: SiteSpatialModel;
  /** 是否显示电气控制柜、风机、井与机电点位等工程设施层（默认 false，面向普通员工与运营视图隐藏） */
  showEngineeringLayers?: boolean;
  /** 是否显示右侧图层控制与工程设施速选侧栏（默认 true；面向生产/农艺视图可设为 false） */
  showSidebar?: boolean;
  overlayPaths?: SpatialOverlayPath[];
  overlayMarkers?: SpatialOverlayMarker[];
  onNavigate?: (path: string) => void;
  onSelectCamera?: (camId: string) => void;
}

function statusStyle(status: string, baseColor?: string) {
  if (status === "confirmed") {
    return { stroke: baseColor || "#22c55e", dash: undefined, width: 1.1, tag: "" };
  }
  return { stroke: "#f59e0b", dash: "5 3", width: 2.0, tag: " (待确定)" };
}

function computeFocusViewBox(obj: SpatialObject) {
  const cx = obj.pose.x_m;
  const cz = obj.pose.z_m;
  if (cx === null || cz === null || cx === undefined || cz === undefined) {
    return { x: -6, y: -6, w: 84, h: 48 };
  }
  const len = "length_m" in obj && obj.length_m?.value_m ? obj.length_m.value_m : 0;
  const wid = "width_m" in obj && obj.width_m?.value_m ? obj.width_m.value_m : 0;
  const dia = "diameter_m" in obj && obj.diameter_m?.value_m ? obj.diameter_m.value_m : 0;
  const dep = "depth_m" in obj && obj.depth_m?.value_m ? obj.depth_m.value_m : 0;
  const span = Math.max(len, wid, dia, dep);
  const w = Math.min(36, Math.max(15, span * 2.2));
  const h = Number((w / 1.75).toFixed(3));
  return { x: cx - w / 2, y: cz - h / 2, w, h };
}

export function Spatial2DViewer({
  initialAssetId,
  spatialModel,
  showEngineeringLayers = false,
  showSidebar = true,
  overlayPaths,
  overlayMarkers,
  onNavigate,
  onSelectCamera,
}: Spatial2DViewerProps) {
  const siteSpatial = spatialModel ?? defaultSiteSpatial;
  const svgRef = useRef<SVGSVGElement | null>(null);
  const initialObj = useMemo(
    () => (initialAssetId ? siteSpatial.objects.find((o) => o.object_id === initialAssetId) ?? null : null),
    [initialAssetId],
  );
  const [viewBox, setViewBox] = useState(() =>
    initialObj ? computeFocusViewBox(initialObj) : { x: -6, y: -6, w: 84, h: 48 },
  );
  const [pulseTarget, setPulseTarget] = useState<{ x: number; z: number; key: number } | null>(null);
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef({ x: 0, y: 0, vx: 0, vy: 0 });
  const didPanRef = useRef(false);
  const [mouseCoords, setMouseCoords] = useState({ x: 0, z: 0 });

  const [showGrid, setShowGrid] = useState(true);
  const [showCols, setShowCols] = useState(showEngineeringLayers);
  const [showLabels, setShowLabels] = useState(true);
  const [showCams, setShowCams] = useState(true);
  const [estOnly, setEstOnly] = useState(false);

  const [selected, setSelected] = useState<
    | { kind: "building"; item: SpatialBuilding }
    | { kind: "object"; item: SpatialObject }
    | null
  >(() => (initialObj ? { kind: "object", item: initialObj } : null));

  useEffect(() => {
    if (!initialObj) return;
    setSelected({ kind: "object", item: initialObj });
    setViewBox(computeFocusViewBox(initialObj));
    const cx = initialObj.pose.x_m;
    const cz = initialObj.pose.z_m;
    if (cx === null || cz === null || cx === undefined || cz === undefined) return;
    setPulseTarget({ x: cx, z: cz, key: Date.now() });
    const timer = window.setTimeout(() => setPulseTarget(null), 2400);
    return () => window.clearTimeout(timer);
  }, [initialObj]);

  const selectAndCenter = (
    next: { kind: "building"; item: SpatialBuilding } | { kind: "object"; item: SpatialObject },
  ) => {
    setSelected(next);
    if (next.kind === "building") {
      const b = next.item;
      const len = b.length_x_m.value_m || 40;
      const wid = b.width_z_m.value_m || 36;
      const pad = 6;
      setViewBox({ x: b.origin_m.x_m - pad, y: b.origin_m.z_m - pad, w: len + pad * 2, h: wid + pad * 2 });
      return;
    }
    const cx = next.item.pose.x_m;
    const cz = next.item.pose.z_m;
    if (cx === null || cz === null || cx === undefined || cz === undefined) return;
    setViewBox((prev) => ({
      ...prev,
      x: cx - prev.w / 2,
      y: cz - prev.h / 2,
    }));
  };

  const [hoverInfo, setHoverInfo] = useState<HoverInfo | null>(null);

  const selectedId = selected
    ? selected.kind === "building"
      ? selected.item.building_id
      : selected.item.object_id
    : null;

  const pxPerMeter = useMemo(() => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect?.width || !viewBox.w) return 14;
    return rect.width / viewBox.w;
  }, [viewBox.w]);

  const fontSizeFor = (baseFs: number, isTitle = false) => {
    const minPx = isTitle ? 12 : 9.5;
    const maxPx = isTitle ? 18 : 14;
    const clamped = Math.max(minPx, Math.min(maxPx, baseFs * pxPerMeter));
    return Number((clamped / pxPerMeter).toFixed(4));
  };

  const focusB3 = () => {
    const b3 = siteSpatial.buildings.find((b) => b.building_id === "B3");
    if (!b3) return;
    const w = b3.length_x_m.value_m || 72;
    const h = b3.width_z_m.value_m || 36;
    const pad = 6;
    setViewBox({ x: b3.origin_m.x_m - pad, y: b3.origin_m.z_m - pad, w: w + pad * 2, h: h + pad * 2 });
  };

  const fitAll = () => {
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    for (const b of siteSpatial.buildings) {
      const x0 = b.origin_m.x_m;
      const z0 = b.origin_m.z_m;
      minX = Math.min(minX, x0);
      minZ = Math.min(minZ, z0);
      maxX = Math.max(maxX, x0 + (b.length_x_m.value_m || 40));
      maxZ = Math.max(maxZ, z0 + (b.width_z_m.value_m || 36));
    }
    const pad = 6;
    setViewBox({ x: minX - pad, y: minZ - pad, w: maxX - minX + pad * 2, h: maxZ - minZ + pad * 2 });
  };

  const handleWheel = (e: WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    const factor = e.deltaY > 0 ? 1.12 : 0.89;
    const mx = viewBox.x + ((e.clientX - rect.left) / rect.width) * viewBox.w;
    const mz = viewBox.y + ((e.clientY - rect.top) / rect.height) * viewBox.h;
    const nw = viewBox.w * factor;
    const nh = viewBox.h * factor;
    setViewBox({
      w: nw,
      h: nh,
      x: mx - ((e.clientX - rect.left) / rect.width) * nw,
      y: mz - ((e.clientY - rect.top) / rect.height) * nh,
    });
  };

  const handleMouseDown = (e: MouseEvent<SVGSVGElement>) => {
    setIsPanning(true);
    didPanRef.current = false;
    panStartRef.current = { x: e.clientX, y: e.clientY, vx: viewBox.x, vy: viewBox.y };
  };

  const handleMouseMove = (e: MouseEvent<SVGSVGElement>) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (rect) {
      const mx = viewBox.x + ((e.clientX - rect.left) / rect.width) * viewBox.w;
      const mz = viewBox.y + ((e.clientY - rect.top) / rect.height) * viewBox.h;
      setMouseCoords({ x: mx, z: mz });
      if (isPanning) {
        if (Math.hypot(e.clientX - panStartRef.current.x, e.clientY - panStartRef.current.y) > 4) {
          didPanRef.current = true;
        }
        const dx = ((e.clientX - panStartRef.current.x) / rect.width) * viewBox.w;
        const dy = ((e.clientY - panStartRef.current.y) / rect.height) * viewBox.h;
        setViewBox((prev) => ({
          ...prev,
          x: panStartRef.current.vx - dx,
          y: panStartRef.current.vy - dy,
        }));
      }
    }
    if (hoverInfo) {
      setHoverInfo((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null));
    }
  };

  const showTip = (e: MouseEvent, info: Omit<HoverInfo, "x" | "y">) => {
    setHoverInfo({ ...info, x: e.clientX, y: e.clientY });
  };

  const selectedAsset = useMemo(() => {
    if (!selected || selected.kind !== "object") return null;
    return findAssetBySpatial(selected.item.object_id);
  }, [selected]);

  return (
    <div className="flex h-[calc(100vh-4.75rem)] min-h-[540px] flex-col overflow-hidden rounded-xl border border-border bg-card lg:flex-row">
      {/* 左侧画布区 */}
      <div className="relative flex-1 overflow-hidden bg-[#0b1120]">
        {/* 顶部浮动工具栏 */}
        <div className="pointer-events-none absolute left-3 right-3 top-3 z-10 flex flex-wrap items-center justify-between gap-2">
          <div className="pointer-events-auto flex items-center gap-3 rounded-lg border border-slate-700/80 bg-slate-900/90 px-3 py-1.5 text-xs backdrop-blur">
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-4 rounded-xs border-2 border-emerald-500 bg-emerald-500/20" />
              已实测
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-4 rounded-xs border-2 border-dashed border-amber-500 bg-amber-500/20" />
              待确定
            </span>
          </div>
          <div className="pointer-events-auto flex items-center gap-1.5">
            <button
              type="button"
              onClick={focusB3}
              className="flex items-center gap-1 rounded-md border border-sky-500/50 bg-sky-500/20 px-2.5 py-1 text-xs font-medium text-sky-200 hover:bg-sky-500/30"
            >
              <Focus className="h-3.5 w-3.5" />
              聚焦 B3
            </button>
            <button
              type="button"
              onClick={fitAll}
              className="flex items-center gap-1 rounded-md border border-slate-600 bg-slate-800/90 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              全厂 (B2+B3)
            </button>
          </div>
        </div>

        <svg
          ref={svgRef}
          viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.w} ${viewBox.h}`}
          className={`h-full w-full select-none ${isPanning ? "cursor-grabbing" : "cursor-grab"}`}
          onWheel={handleWheel}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={() => setIsPanning(false)}
          onMouseLeave={() => {
            setIsPanning(false);
            setHoverInfo(null);
          }}
          onClick={() => setSelected(null)}
        >
          <defs>
            {siteSpatial.objects
              .filter((o): o is Extract<SpatialObject, { kind: "camera_mount" }> => o.kind === "camera_mount")
              .map((cam) => {
                const px = cam.pose.x_m ?? 0;
                const pz = cam.pose.z_m ?? 0;
                return (
                  <radialGradient
                    key={cam.cam_id}
                    id={`cam-grad-${cam.cam_id}`}
                    gradientUnits="userSpaceOnUse"
                    cx={px}
                    cy={pz}
                    r={9.0}
                  >
                    <stop offset="0%" stopColor="#facc15" stopOpacity="0.50" />
                    <stop offset="55%" stopColor="#facc15" stopOpacity="0.18" />
                    <stop offset="100%" stopColor="#facc15" stopOpacity="0.0" />
                  </radialGradient>
                );
              })}
          </defs>

          {/* 1. 网格 */}
          {showGrid && (
            <g>
              {Array.from({ length: 141 }, (_, i) => i - 10).map((x) => {
                const isMajor = x % 5 === 0;
                return (
                  <g key={`gx-${x}`}>
                    <line
                      x1={x}
                      y1={-10}
                      x2={x}
                      y2={60}
                      stroke={isMajor ? "#334155" : "#1e293b"}
                      strokeWidth={isMajor ? 0.7 : 0.35}
                      vectorEffect="non-scaling-stroke"
                    />
                    {isMajor && x >= 0 && x <= 125 && (
                      <text
                        x={x}
                        y={-1.4}
                        fill="#64748b"
                        fontSize={fontSizeFor(0.9)}
                        textAnchor="middle"
                        pointerEvents="none"
                      >
                        {x}m
                      </text>
                    )}
                  </g>
                );
              })}
              {Array.from({ length: 71 }, (_, i) => i - 10).map((z) => {
                const isMajor = z % 5 === 0;
                return (
                  <g key={`gz-${z}`}>
                    <line
                      x1={-10}
                      y1={z}
                      x2={130}
                      y2={z}
                      stroke={isMajor ? "#334155" : "#1e293b"}
                      strokeWidth={isMajor ? 0.7 : 0.35}
                      vectorEffect="non-scaling-stroke"
                    />
                    {isMajor && z >= 0 && z <= 55 && (
                      <text
                        x={-1.2}
                        y={z + 0.3}
                        fill="#64748b"
                        fontSize={fontSizeFor(0.9)}
                        textAnchor="end"
                        pointerEvents="none"
                      >
                        {z}m
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          )}

          {/* 2. 大棚与墙体、立柱、开口 */}
          <g>
            {siteSpatial.buildings.map((b) => {
              const x0 = b.origin_m.x_m;
              const z0 = b.origin_m.z_m;
              const len = b.length_x_m.value_m || 40;
              const wid = b.width_z_m.value_m || 36;
              const st =
                b.length_x_m.status === "confirmed" && b.width_z_m.status === "confirmed"
                  ? "confirmed"
                  : "estimated";
              const sty = statusStyle(st, b.building_id === "B3" ? "#38bdf8" : "#64748b");
              const wt = b.wall_thickness_m?.value_m ?? 0;

              const xs = b.column_grid?.x_positions_m ?? [];
              const zs = b.column_grid?.z_positions_m ?? [];
              const [cw, ch] = b.column_grid?.column_section_m ?? [0.12, 0.12];

              return (
                <g
                  key={b.building_id}
                  className="cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (didPanRef.current) return;
                    selectAndCenter({ kind: "building", item: b });
                  }}
                >
                  <rect
                    x={x0}
                    y={z0}
                    width={len}
                    height={wid}
                    fill={b.building_id === "B3" ? "rgba(30, 41, 59, 0.5)" : "rgba(30, 41, 59, 0.25)"}
                    stroke={selectedId === b.building_id ? "#ffffff" : sty.stroke}
                    strokeWidth={selectedId === b.building_id ? 2.5 : 1.8}
                    strokeDasharray={sty.dash}
                    vectorEffect="non-scaling-stroke"
                    onMouseEnter={(e) => showTip(e, { code: b.building_id, name: b.name, status: st })}
                    onMouseLeave={() => setHoverInfo(null)}
                  />
                  {wt > 0 && (
                    <rect
                      x={x0 + wt}
                      y={z0 + wt}
                      width={len - wt * 2}
                      height={wid - wt * 2}
                      fill="none"
                      stroke="#64748b"
                      strokeWidth={0.9}
                      vectorEffect="non-scaling-stroke"
                      pointerEvents="none"
                    />
                  )}
                  {showCols && b.perimeter_columns?.spacing_m?.value_m && (() => {
                    const psp = b.perimeter_columns.spacing_m.value_m;
                    const [pShort, pLong] = b.perimeter_columns.section_m || [0.06, 0.12];
                    const secSub = b.perimeter_columns.secondary_section_m;
                    const xsCols: number[] = [];
                    for (let px = 0; px <= len + 0.01; px += psp) xsCols.push(px);
                    const zsCols: number[] = [];
                    for (let pz = 0; pz <= wid + 0.01; pz += psp) zsCols.push(pz);
                    return (
                      <g pointerEvents="none">
                        {xsCols.map((px) => (
                          <g key={`pcx-${px}`}>
                            <rect
                              x={x0 + px - pShort / 2}
                              y={z0}
                              width={pShort}
                              height={pLong}
                              fill="#cbd5e1"
                              stroke="#38bdf8"
                              strokeWidth={0.7}
                              vectorEffect="non-scaling-stroke"
                            />
                            <rect
                              x={x0 + px - pShort / 2}
                              y={z0 + wid - pLong}
                              width={pShort}
                              height={pLong}
                              fill="#cbd5e1"
                              stroke="#38bdf8"
                              strokeWidth={0.7}
                              vectorEffect="non-scaling-stroke"
                            />
                            {secSub && px + psp / 2 < len - 0.01 && (
                              <>
                                <rect
                                  x={x0 + px + psp / 2 - secSub[0] / 2}
                                  y={z0 + pLong - secSub[1]}
                                  width={secSub[0]}
                                  height={secSub[1]}
                                  fill="#94a3b8"
                                  stroke="#38bdf8"
                                  strokeWidth={0.6}
                                  vectorEffect="non-scaling-stroke"
                                />
                                <rect
                                  x={x0 + px + psp / 2 - secSub[0] / 2}
                                  y={z0 + wid - pLong}
                                  width={secSub[0]}
                                  height={secSub[1]}
                                  fill="#94a3b8"
                                  stroke="#38bdf8"
                                  strokeWidth={0.6}
                                  vectorEffect="non-scaling-stroke"
                                />
                              </>
                            )}
                          </g>
                        ))}
                        {zsCols.map((pz) => (
                          <g key={`pcz-${pz}`}>
                            {pz > 0.01 && pz < wid - 0.01 && (
                              <>
                                <rect
                                  x={x0}
                                  y={z0 + pz - pShort / 2}
                                  width={pLong}
                                  height={pShort}
                                  fill="#cbd5e1"
                                  stroke="#38bdf8"
                                  strokeWidth={0.7}
                                  vectorEffect="non-scaling-stroke"
                                />
                                <rect
                                  x={x0 + len - pLong}
                                  y={z0 + pz - pShort / 2}
                                  width={pLong}
                                  height={pShort}
                                  fill="#cbd5e1"
                                  stroke="#38bdf8"
                                  strokeWidth={0.7}
                                  vectorEffect="non-scaling-stroke"
                                />
                              </>
                            )}
                            {secSub && pz + psp / 2 < wid - 0.01 && (
                              <>
                                <rect
                                  x={x0 + pLong - secSub[0]}
                                  y={z0 + pz + psp / 2 - secSub[1] / 2}
                                  width={secSub[0]}
                                  height={secSub[1]}
                                  fill="#94a3b8"
                                  stroke="#38bdf8"
                                  strokeWidth={0.6}
                                  vectorEffect="non-scaling-stroke"
                                />
                                <rect
                                  x={x0 + len - pLong}
                                  y={z0 + pz + psp / 2 - secSub[1] / 2}
                                  width={secSub[0]}
                                  height={secSub[1]}
                                  fill="#94a3b8"
                                  stroke="#38bdf8"
                                  strokeWidth={0.6}
                                  vectorEffect="non-scaling-stroke"
                                />
                              </>
                            )}
                          </g>
                        ))}
                      </g>
                    );
                  })()}
                  {showLabels && (
                    <text
                      x={x0 + len / 2}
                      y={z0 - 2.6}
                      fill={b.building_id === "B3" ? "#38bdf8" : "#94a3b8"}
                      fontSize={fontSizeFor(1.4, true)}
                      fontWeight={700}
                      textAnchor="middle"
                      pointerEvents="none"
                    >
                      {`${b.building_id} (${len}m × ${wid}m${b.width_z_m.status !== "confirmed" ? " 待确定" : ""})`}
                    </text>
                  )}

                  {/* 内部立柱 */}
                  {showCols &&
                    zs.map((cz, zi) => {
                      const rowChar = String.fromCharCode(65 + zi);
                      return xs.map((cx, xi) => {
                        const code = `${rowChar}${xi + 1}`;
                        return (
                          <g key={`${b.building_id}-${code}`}>
                            <rect
                              x={cx - cw / 2}
                              y={cz - ch / 2}
                              width={cw}
                              height={ch}
                              fill="#f1f5f9"
                              stroke="#38bdf8"
                              strokeWidth={0.9}
                              vectorEffect="non-scaling-stroke"
                              onMouseEnter={(e) =>
                                showTip(e, {
                                  code: `${b.building_id}-COL-${code}`,
                                  name: `${b.building_id} 内部立柱 ${code} (${cx}m, ${cz}m)`,
                                  status: "confirmed",
                                })
                              }
                              onMouseLeave={() => setHoverInfo(null)}
                            />
                            {showLabels && (
                              <text
                                x={cx + 0.3}
                                y={cz - 0.3}
                                fill="#7dd3fc"
                                fontSize={fontSizeFor(0.72)}
                                pointerEvents="none"
                              >
                                {code}
                              </text>
                            )}
                          </g>
                        );
                      });
                    })}

                  {/* 开口：门/湿帘/风机 */}
                  {(b.openings ?? []).map((op) => {
                    const off = op.offset_along_wall_m.value_m ?? 0;
                    const ow = op.width_m.value_m ?? 2;
                    const th = op.thickness_m?.value_m ?? 0.35;
                    let ox = x0;
                    let oz = z0;
                    let rx = ow;
                    let rz = th;
                    if (op.wall === "north") {
                      ox = x0 + off;
                      oz = z0 - th / 2;
                    } else if (op.wall === "south") {
                      ox = x0 + off;
                      oz = op.thickness_m ? z0 + wid - wt - th : z0 + wid - th / 2;
                    } else if (op.wall === "east") {
                      ox = x0 + len - th / 2;
                      oz = z0 + off;
                      rx = th;
                      rz = ow;
                    } else if (op.wall === "west") {
                      ox = op.mount_side === "inner" ? x0 + wt + 0.04 : x0 - th / 2;
                      oz = z0 + off;
                      rx = op.mount_side === "inner" ? 0.18 : th;
                      rz = ow;
                    }
                    const opStatus: "confirmed" | "estimated" =
                      op.offset_along_wall_m.status === "confirmed" && op.width_m.status === "confirmed"
                        ? "confirmed"
                        : "estimated";
                    const opBase =
                      op.kind === "wet_pad" ? "#92400e" : op.kind === "exhaust_fan_bank" ? "#6366f1" : "#22d3ee";
                    const opSty = statusStyle(opStatus, opBase);

                    return (
                      <g key={op.opening_id}>
                        {op.kind === "door" && op.wall === "north" ? (
                          <>
                            <rect
                              x={ox}
                              y={z0}
                              width={ow}
                              height={2.0}
                              fill="rgba(34, 211, 238, 0.16)"
                              stroke={opSty.stroke}
                              strokeWidth={opSty.width}
                              strokeDasharray={opSty.dash}
                              vectorEffect="non-scaling-stroke"
                              onMouseEnter={(e) =>
                                showTip(e, { code: op.opening_id, name: op.name, status: opStatus })
                              }
                              onMouseLeave={() => setHoverInfo(null)}
                            />
                            <rect
                              x={ox + (ow - 1.0) / 2}
                              y={z0 - 0.12}
                              width={1.0}
                              height={0.24}
                              fill="#0891b2"
                              stroke="#e0f2fe"
                              strokeWidth={0.9}
                              vectorEffect="non-scaling-stroke"
                              pointerEvents="none"
                            />
                            <rect
                              x={ox + (ow - 1.0) / 2}
                              y={z0 + 2.0 - 0.12}
                              width={1.0}
                              height={0.24}
                              fill="#0891b2"
                              stroke="#e0f2fe"
                              strokeWidth={0.9}
                              vectorEffect="non-scaling-stroke"
                              pointerEvents="none"
                            />
                          </>
                        ) : op.kind === "door" && op.wall === "east" ? (
                          <>
                            <rect
                              x={x0 + len - 2.6}
                              y={oz}
                              width={2.6}
                              height={ow}
                              fill="rgba(34, 211, 238, 0.16)"
                              stroke={opSty.stroke}
                              strokeWidth={opSty.width}
                              strokeDasharray={opSty.dash}
                              vectorEffect="non-scaling-stroke"
                              onMouseEnter={(e) =>
                                showTip(e, { code: op.opening_id, name: op.name, status: opStatus })
                              }
                              onMouseLeave={() => setHoverInfo(null)}
                            />
                            <rect
                              x={x0 + len - 0.12}
                              y={oz + (ow - 1.5) / 2}
                              width={0.24}
                              height={1.5}
                              fill="#0891b2"
                              stroke="#e0f2fe"
                              strokeWidth={0.9}
                              vectorEffect="non-scaling-stroke"
                              pointerEvents="none"
                            />
                            <rect
                              x={x0 + len - 2.6 - 0.12}
                              y={oz + (ow - 1.5) / 2}
                              width={0.24}
                              height={1.5}
                              fill="#0891b2"
                              stroke="#e0f2fe"
                              strokeWidth={0.9}
                              vectorEffect="non-scaling-stroke"
                              pointerEvents="none"
                            />
                          </>
                        ) : op.kind === "door" && op.wall === "west" && op.slide_open_direction === "south" ? (
                          <>
                            <line
                              x1={ox + rx / 2}
                              y1={oz + rz}
                              x2={ox + rx / 2}
                              y2={oz + rz + ow}
                              stroke="#22d3ee"
                              strokeWidth={1.1}
                              strokeDasharray="4 3"
                              vectorEffect="non-scaling-stroke"
                              pointerEvents="none"
                            />
                            <rect
                              x={ox}
                              y={oz}
                              width={rx}
                              height={rz}
                              fill="#0891b2"
                              stroke="#e0f2fe"
                              strokeWidth={1.1}
                              vectorEffect="non-scaling-stroke"
                              onMouseEnter={(e) =>
                                showTip(e, { code: op.opening_id, name: op.name, status: opStatus })
                              }
                              onMouseLeave={() => setHoverInfo(null)}
                            />
                            {showLabels && (
                              <text
                                x={ox + rx + 0.35}
                                y={oz + rz + 1.2}
                                fill="#67e8f9"
                                fontSize={fontSizeFor(0.65)}
                                pointerEvents="none"
                              >
                                ↓ 向南滑开
                              </text>
                            )}
                          </>
                        ) : (
                          <rect
                            x={ox}
                            y={oz}
                            width={rx}
                            height={rz}
                            fill={opBase}
                            stroke={opStatus === "confirmed" ? "#e0f2fe" : opSty.stroke}
                            strokeWidth={opSty.width}
                            strokeDasharray={opSty.dash}
                            vectorEffect="non-scaling-stroke"
                            onMouseEnter={(e) =>
                              showTip(e, { code: op.opening_id, name: op.name, status: opStatus })
                            }
                            onMouseLeave={() => setHoverInfo(null)}
                          />
                        )}
                      </g>
                    );
                  })}
                </g>
              );
            })}
          </g>

          {/* 3. 内部设施层 */}
          <g>
            {siteSpatial.objects.map((obj) => {
              if (obj.kind === "camera_mount" && !showCams) return null;
              if (!showEngineeringLayers && ENGINEERING_KINDS.has(obj.kind)) return null;
              const px = obj.pose.x_m;
              const pz = obj.pose.z_m;
              if (px === null || pz === null || px === undefined || pz === undefined) return null;

              const isEst = obj.pose.status !== "confirmed";
              const opacity = estOnly && !isEst ? 0.2 : 1.0;
              const sty = statusStyle(obj.pose.status);
              const isSel = selectedId === obj.object_id;
              const yaw = obj.pose.yaw_deg || 0;
              const objStatus: "confirmed" | "estimated" = obj.pose.status === "confirmed" ? "confirmed" : "estimated";

              return (
                <g
                  key={obj.object_id}
                  className="cursor-pointer"
                  opacity={opacity}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (didPanRef.current) return;
                    selectAndCenter({ kind: "object", item: obj });
                  }}
                >
                  {obj.kind === "walkway" && (() => {
                    const len = obj.length_m.value_m || 10;
                    const netW = obj.width_m.value_m || 2;
                    const asset = findAssetBySpatial(obj.object_id);
                    const label =
                      obj.object_id === "B3-WALKWAY-MAIN"
                        ? `主干道 ${netW}m`
                        : obj.object_id.includes("PAVING")
                          ? `透水砖区 ${len}×${netW.toFixed(2)}m`
                          : obj.object_id.includes("WEST")
                            ? `西路 ${netW}m`
                            : `东路 ${netW}m`;
                    return (
                      <g transform={`translate(${px}, ${pz}) rotate(${yaw})`}>
                        <rect
                          x={-len / 2}
                          y={-netW / 2}
                          width={len}
                          height={netW}
                          fill="rgba(148, 163, 184, 0.28)"
                          stroke={isSel ? "#ffffff" : statusStyle(obj.pose.status, "#94a3b8").stroke}
                          strokeWidth={isSel ? 2.4 : sty.width}
                          strokeDasharray={sty.dash}
                          vectorEffect="non-scaling-stroke"
                          onMouseEnter={(e) =>
                            showTip(e, {
                              code: asset?.asset_id || obj.object_id,
                              name: asset?.name_zh || obj.name,
                              status: objStatus,
                              spatialId: obj.object_id,
                            })
                          }
                          onMouseLeave={() => setHoverInfo(null)}
                        />
                        {showLabels && (
                          <text
                            x={obj.object_id === "B3-WALKWAY-MAIN" ? 6 : 0}
                            y={0.3}
                            fill="#e2e8f0"
                            fontSize={fontSizeFor(0.8)}
                            textAnchor="middle"
                            pointerEvents="none"
                          >
                            {label}
                          </text>
                        )}
                      </g>
                    );
                  })()}

                  {obj.kind === "cable_trough" && (() => {
                    const len = obj.length_m.value_m || 1;
                    const wid = obj.width_m.value_m || 0.1;
                    const hgt = obj.height_m.value_m || 0.06;
                    return (
                      <g transform={`translate(${px}, ${pz}) rotate(${yaw})`}>
                        <rect
                          x={-len / 2}
                          y={-wid / 2}
                          width={len}
                          height={wid}
                          fill="rgba(250, 204, 21, 0.78)"
                          stroke={isSel ? "#ffffff" : "#ca8a04"}
                          strokeWidth={isSel ? 2.0 : 0.9}
                          vectorEffect="non-scaling-stroke"
                          onMouseEnter={(e) =>
                            showTip(e, {
                              code: obj.object_id,
                              name: `${obj.name} (长${len}m · ${(wid * 100).toFixed(0)}×${(hgt * 100).toFixed(0)}cm PVC)`,
                              status: objStatus,
                              spatialId: obj.object_id,
                            })
                          }
                          onMouseLeave={() => setHoverInfo(null)}
                        />
                      </g>
                    );
                  })()}

                  {obj.kind === "hydro_raceway" && (() => {
                    const cnt = obj.count || 1;
                    const len = obj.length_m.value_m || 30;
                    const wid = obj.width_m.value_m || 1.3;
                    const gap = obj.aisle_gap_m?.value_m || 0.6;
                    const totalSpan = cnt * wid + (cnt - 1) * gap;
                    return (
                      <g transform={`translate(${px}, ${pz}) rotate(${yaw})`}>
                        {Array.from({ length: cnt }, (_, i) => {
                          const ry = -totalSpan / 2 + i * (wid + gap);
                          const asset = findAssetBySpatial(obj.object_id, { spatialIndex: i });
                          return (
                            <rect
                              key={i}
                              x={-len / 2}
                              y={ry}
                              width={len}
                              height={wid}
                              fill="rgba(14, 165, 233, 0.3)"
                              stroke={isSel ? "#ffffff" : sty.stroke}
                              strokeWidth={isSel ? 2.4 : sty.width}
                              strokeDasharray={sty.dash}
                              vectorEffect="non-scaling-stroke"
                              onMouseEnter={(e) =>
                                showTip(e, {
                                  code: asset?.asset_id || obj.object_id,
                                  name: asset?.name_zh || obj.name,
                                  status: objStatus,
                                  aliases: asset?.feishu_aliases,
                                  spatialId: obj.object_id,
                                })
                              }
                              onMouseLeave={() => setHoverInfo(null)}
                            />
                          );
                        })}
                        {showLabels && (
                          <text
                            x={0}
                            y={0.3}
                            fill="#bae6fd"
                            fontSize={fontSizeFor(0.9)}
                            fontWeight={600}
                            textAnchor="middle"
                            pointerEvents="none"
                          >
                            {`菜池×${cnt} (${len}×${wid}m${sty.tag})`}
                          </text>
                        )}
                      </g>
                    );
                  })()}

                  {obj.kind === "fish_tank_round" && (() => {
                    const cnt = obj.count || 1;
                    const d = obj.diameter_m.value_m || 3;
                    const r = d / 2;
                    const sp = obj.tank_spacing_m?.value_m ?? 0.6;
                    const step = d + sp;
                    const totalW = (cnt - 1) * step;
                    const fb = obj.paired_filter_box;
                    return (
                      <g transform={`translate(${px}, ${pz}) rotate(${yaw})`}>
                        {Array.from({ length: cnt }, (_, i) => {
                          const cx = -totalW / 2 + i * step;
                          const asset = findAssetBySpatial(obj.object_id, { spatialIndex: i });
                          const fw = fb?.width_m.value_m || 1;
                          const fl = fb?.length_m.value_m || 1;
                          const fdx = fb?.offset_x_m ?? 0;
                          const fdz = fb?.offset_z_m ?? r + 0.15 + fw / 2;
                          const fyaw = fb?.yaw_deg ?? 0;
                          return (
                            <g key={i}>
                              <circle
                                cx={cx}
                                cy={0}
                                r={r}
                                fill="rgba(16, 185, 129, 0.25)"
                                stroke={isSel ? "#ffffff" : sty.stroke}
                                strokeWidth={isSel ? 2.4 : sty.width}
                                strokeDasharray={sty.dash}
                                vectorEffect="non-scaling-stroke"
                                onMouseEnter={(e) =>
                                  showTip(e, {
                                    code: asset?.asset_id || obj.object_id,
                                    name: asset?.name_zh || obj.name,
                                    status: objStatus,
                                    aliases: asset?.feishu_aliases,
                                    spatialId: obj.object_id,
                                  })
                                }
                                onMouseLeave={() => setHoverInfo(null)}
                              />
                              {fb && (
                                <rect
                                  x={-fl / 2}
                                  y={-fw / 2}
                                  width={fl}
                                  height={fw}
                                  transform={`translate(${cx + fdx}, ${fdz}) rotate(${fyaw})`}
                                  fill="#64748b"
                                  stroke="#cbd5e1"
                                  strokeWidth={0.8}
                                  vectorEffect="non-scaling-stroke"
                                  pointerEvents="none"
                                />
                              )}
                            </g>
                          );
                        })}
                        {showLabels && (
                          <text
                            x={0}
                            y={0.3}
                            fill="#a7f3d0"
                            fontSize={fontSizeFor(0.85)}
                            fontWeight={600}
                            textAnchor="middle"
                            pointerEvents="none"
                          >
                            {`${d}m鱼池×${cnt}${sty.tag}`}
                          </text>
                        )}
                      </g>
                    );
                  })()}

                  {(obj.kind === "cold_room" || obj.kind === "water_treatment" || obj.kind === "utility_zone") &&
                    (obj.kind === "water_treatment" && obj.components?.length ? (
                      <g>
                        {obj.components.map((c) => {
                          const cSty = statusStyle(c.status);
                          const cAsset = findAssetBySpatial(obj.object_id, { componentId: c.id });
                          const cStatus: "confirmed" | "estimated" =
                            c.status === "confirmed" ? "confirmed" : "estimated";
                          if (c.shape === "cylinder") {
                            return (
                              <circle
                                key={c.id}
                                cx={c.x_m}
                                cy={c.z_m}
                                r={(c.diameter_m || 1.2) / 2}
                                fill="rgba(20, 184, 166, 0.35)"
                                stroke={isSel ? "#ffffff" : cSty.stroke}
                                strokeWidth={isSel ? 2.4 : cSty.width}
                                strokeDasharray={cSty.dash}
                                vectorEffect="non-scaling-stroke"
                                onMouseEnter={(e) =>
                                  showTip(e, {
                                    code: cAsset?.asset_id || c.id,
                                    name: cAsset?.name_zh || c.note || c.id,
                                    status: cStatus,
                                    spatialId: obj.object_id,
                                  })
                                }
                                onMouseLeave={() => setHoverInfo(null)}
                              />
                            );
                          }
                          const bl = c.length_m || 1.0;
                          const bw = c.width_m || 1.0;
                          return (
                            <rect
                              key={c.id}
                              x={c.x_m - bl / 2}
                              y={c.z_m - bw / 2}
                              width={bl}
                              height={bw}
                              fill="rgba(45, 212, 191, 0.25)"
                              stroke={isSel ? "#ffffff" : cSty.stroke}
                              strokeWidth={isSel ? 2.4 : cSty.width}
                              strokeDasharray={cSty.dash}
                              vectorEffect="non-scaling-stroke"
                              onMouseEnter={(e) =>
                                showTip(e, {
                                  code: cAsset?.asset_id || c.id,
                                  name: cAsset?.name_zh || c.note || c.id,
                                  status: cStatus,
                                  spatialId: obj.object_id,
                                })
                              }
                              onMouseLeave={() => setHoverInfo(null)}
                            />
                          );
                        })}
                        {showLabels && (
                          <text
                            x={px}
                            y={pz - 1.4}
                            fill="#99f6e4"
                            fontSize={fontSizeFor(0.78)}
                            textAnchor="middle"
                            pointerEvents="none"
                          >
                            生物塔×3 + 回流缸×2
                          </text>
                        )}
                      </g>
                    ) : (
                      (() => {
                        const len = obj.length_m.value_m || 5;
                        const wid = obj.width_m.value_m || 4;
                        const fill =
                          obj.kind === "cold_room"
                            ? "rgba(168, 85, 247, 0.28)"
                            : obj.kind === "utility_zone"
                              ? "rgba(148, 163, 184, 0.26)"
                              : "rgba(20, 184, 166, 0.28)";
                        const zAsset = findAssetBySpatial(obj.object_id);
                        const txt =
                          obj.kind === "cold_room"
                            ? `冷库 ${len}×${wid}m`
                            : obj.kind === "utility_zone"
                              ? `${obj.object_id.includes("BLOWER-ROOM") ? "罗茨风机房" : "仓库/风机台"} ${len}×${wid}m`
                              : `${obj.object_id.includes("CONDITIONING") ? "大型调理池" : obj.object_id.includes("HYDRO-SUMP") ? "菜池回流缸" : "水处理区"} ${len}×${wid}m`;
                        return (
                          <g transform={`translate(${px}, ${pz}) rotate(${yaw})`}>
                            <rect
                              x={-len / 2}
                              y={-wid / 2}
                              width={len}
                              height={wid}
                              fill={fill}
                              stroke={isSel ? "#ffffff" : sty.stroke}
                              strokeWidth={isSel ? 2.4 : sty.width}
                              strokeDasharray={sty.dash}
                              vectorEffect="non-scaling-stroke"
                              onMouseEnter={(e) =>
                                showTip(e, {
                                  code: zAsset?.asset_id || obj.object_id,
                                  name: zAsset?.name_zh || obj.name,
                                  status: objStatus,
                                  spatialId: obj.object_id,
                                })
                              }
                              onMouseLeave={() => setHoverInfo(null)}
                            />
                            {obj.kind === "utility_zone" && obj.wall_thickness_m?.value_m && (() => {
                              const bwt = obj.wall_thickness_m.value_m;
                              const wtSty = statusStyle(obj.wall_thickness_m.status);
                              const door = obj.door_opening;
                              return (
                                <>
                                  <rect
                                    x={-len / 2 + bwt}
                                    y={-wid / 2 + bwt}
                                    width={len - bwt * 2}
                                    height={wid - bwt * 2}
                                    fill="rgba(15, 23, 42, 0.45)"
                                    stroke={obj.wall_thickness_m.status === "confirmed" ? "#94a3b8" : wtSty.stroke}
                                    strokeWidth={obj.wall_thickness_m.status === "confirmed" ? 0.9 : wtSty.width}
                                    strokeDasharray={wtSty.dash}
                                    vectorEffect="non-scaling-stroke"
                                    pointerEvents="none"
                                  />
                                  {door && door.wall === "south" && (() => {
                                    const dw = door.width_m.value_m || 0.93;
                                    const dEast = door.clearance_from_east_m?.value_m ?? 1.32;
                                    const dx = len / 2 - dEast - dw;
                                    return (
                                      <rect
                                        x={dx}
                                        y={wid / 2 - bwt}
                                        width={dw}
                                        height={bwt}
                                        fill="#0891b2"
                                        stroke="#22d3ee"
                                        strokeWidth={1.1}
                                        vectorEffect="non-scaling-stroke"
                                        pointerEvents="none"
                                      />
                                    );
                                  })()}
                                </>
                              );
                            })()}
                            {showLabels && (
                              <text
                                x={0}
                                y={obj.object_id === "B3-UTIL-WAREHOUSE-BLOWER" ? 2.4 : 0.3}
                                fill="#f8fafc"
                                fontSize={fontSizeFor(0.78)}
                                textAnchor="middle"
                                pointerEvents="none"
                              >
                                {`${txt}${sty.tag}`}
                              </text>
                            )}
                          </g>
                        );
                      })()
                    ))}

                  {obj.kind === "circulation_fan_row" && (() => {
                    const count = obj.count;
                    const spacing = obj.spacing_x_m.value_m || 12;
                    const r = (obj.fan_diameter_m.value_m || 0.5) / 2;
                    const startOffset = -((count - 1) * spacing) / 2;
                    return Array.from({ length: count }).map((_, idx) => {
                      const cx = px + startOffset + idx * spacing;
                      const fanAsset = findAssetBySpatial(obj.object_id, { spatialIndex: idx });
                      return (
                        <g
                          key={`${obj.object_id}-${idx}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (didPanRef.current) return;
                            selectAndCenter({ kind: "object", item: obj });
                          }}
                          onMouseEnter={(e) =>
                            showTip(e, {
                              code: fanAsset?.asset_id || obj.object_id,
                              name: fanAsset?.name_zh || obj.name,
                            })
                          }
                          onMouseLeave={() => setHoverInfo(null)}
                          className="cursor-pointer"
                        >
                          <circle
                            cx={cx}
                            cy={pz}
                            r={Math.max(r, 0.35)}
                            fill="#0ea5e9"
                            fillOpacity={0.28}
                            stroke={isSel ? "#ffffff" : "#38bdf8"}
                            strokeWidth={1.2}
                            strokeDasharray="2 2"
                            vectorEffect="non-scaling-stroke"
                          />
                          <circle cx={cx} cy={pz} r={0.12} fill="#38bdf8" />
                        </g>
                      );
                    });
                  })()}

                  {obj.kind === "cabinet" && (() => {
                    const w = obj.width_m.value_m || 1.2;
                    const d = obj.depth_m.value_m || 0.6;
                    const cabAsset = findAssetBySpatial(obj.object_id);
                    const panelId = cabAsset?.panel_id || obj.panel_id;
                    const targetUrl =
                      panelId && panelsById[panelId]
                        ? `/cabinets/${encodeURIComponent(panelId)}`
                        : cabAsset
                          ? `/a/${encodeURIComponent(cabAsset.asset_id)}`
                          : null;
                    return (
                      <g transform={`translate(${px}, ${pz}) rotate(${yaw})`}>
                        <rect
                          x={-w / 2}
                          y={-d / 2}
                          width={w}
                          height={d}
                          fill="#ec4899"
                          stroke={isSel ? "#ffffff" : "#f472b6"}
                          strokeWidth={1.2}
                          vectorEffect="non-scaling-stroke"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (didPanRef.current) return;
                            selectAndCenter({ kind: "object", item: obj });
                            if (targetUrl) {
                              window.open(targetUrl, "_blank", "noopener,noreferrer");
                            }
                          }}
                          onMouseEnter={(e) =>
                            showTip(e, {
                              code: cabAsset?.asset_id || obj.object_id,
                              name: `${cabAsset?.name_zh || obj.name}（点击新开详情页）`,
                              status: objStatus,
                              panelId,
                              spatialId: obj.object_id,
                            })
                          }
                          onMouseLeave={() => setHoverInfo(null)}
                        />
                        {showLabels && (
                          <text
                            x={-1.0}
                            y={0.25}
                            fill="#fbcfe8"
                            fontSize={fontSizeFor(0.72)}
                            textAnchor="end"
                            pointerEvents="none"
                          >
                            {obj.panel_id || "控制柜"}
                          </text>
                        )}
                      </g>
                    );
                  })()}

                  {obj.kind === "water_well" && (() => {
                    const d = obj.diameter_m.value_m || 0.25;
                    const r = d / 2;
                    const wellAsset = findAssetBySpatial(obj.object_id);
                    return (
                      <g>
                        <circle
                          cx={px}
                          cy={pz}
                          r={0.45}
                          fill="transparent"
                          onMouseEnter={(e) =>
                            showTip(e, {
                              code: wellAsset?.asset_id || obj.object_id,
                              name: wellAsset?.name_zh || obj.name,
                              status: objStatus,
                              spatialId: obj.object_id,
                            })
                          }
                          onMouseLeave={() => setHoverInfo(null)}
                        />
                        <circle
                          cx={px}
                          cy={pz}
                          r={Math.max(0.25, r)}
                          fill="rgba(56, 189, 248, 0.35)"
                          stroke={isSel ? "#ffffff" : sty.stroke}
                          strokeWidth={isSel ? 2.4 : sty.width}
                          strokeDasharray={sty.dash}
                          vectorEffect="non-scaling-stroke"
                          pointerEvents="none"
                        />
                        {showLabels && (
                          <text
                            x={px - 0.6}
                            y={pz + 0.25}
                            fill="#7dd3fc"
                            fontSize={fontSizeFor(0.72)}
                            textAnchor="end"
                            pointerEvents="none"
                          >
                            {`取水井 Ø${d}m${sty.tag}`}
                          </text>
                        )}
                      </g>
                    );
                  })()}

                  {obj.kind === "equipment_unit" && (() => {
                    const len = obj.length_m.value_m || 0.45;
                    const wid = obj.width_m.value_m || 1.6;
                    const eqAsset = findAssetBySpatial(obj.object_id);
                    return (
                      <g transform={`translate(${px}, ${pz}) rotate(${yaw})`}>
                        <rect
                          x={-len / 2}
                          y={-wid / 2}
                          width={len}
                          height={wid}
                          fill="rgba(249, 115, 22, 0.25)"
                          stroke={isSel ? "#ffffff" : sty.stroke}
                          strokeWidth={isSel ? 2.4 : sty.width}
                          strokeDasharray={sty.dash}
                          vectorEffect="non-scaling-stroke"
                          onMouseEnter={(e) =>
                            showTip(e, {
                              code: eqAsset?.asset_id || obj.object_id,
                              name: eqAsset?.name_zh || obj.name,
                              status: objStatus,
                              spatialId: obj.object_id,
                            })
                          }
                          onMouseLeave={() => setHoverInfo(null)}
                        />
                        {showLabels && (
                          <text
                            x={0}
                            y={0}
                            fill="#fed7aa"
                            fontSize={fontSizeFor(0.55)}
                            textAnchor="middle"
                            pointerEvents="none"
                          >
                            {obj.object_id.replace(/^B\d+-/, "")}
                          </text>
                        )}
                      </g>
                    );
                  })()}

                  {obj.kind === "camera_mount" && (() => {
                    const rad = (yaw * Math.PI) / 180;
                    const dirX = Math.sin(rad);
                    const dirZ = Math.cos(rad);
                    const fovLen = 9.0;
                    const fovDeg = obj.fov_deg || 70;
                    const halfAngle = (fovDeg * Math.PI) / 360;
                    const a1 = rad - halfAngle;
                    const a2 = rad + halfAngle;
                    const p1x = px + fovLen * Math.sin(a1);
                    const p1z = pz + fovLen * Math.cos(a1);
                    const p2x = px + fovLen * Math.sin(a2);
                    const p2z = pz + fovLen * Math.cos(a2);
                    const largeArc = fovDeg > 180 ? 1 : 0;
                    const camAsset = findAssetBySpatial(obj.object_id);
                    return (
                      <g>
                        <path
                          d={`M ${px} ${pz} L ${p1x} ${p1z} A ${fovLen} ${fovLen} 0 ${largeArc} 0 ${p2x} ${p2z} Z`}
                          fill={`url(#cam-grad-${obj.cam_id})`}
                          pointerEvents="none"
                        />
                        <line
                          x1={px}
                          y1={pz}
                          x2={p1x}
                          y2={p1z}
                          stroke="rgba(250, 204, 21, 0.35)"
                          strokeWidth={0.8}
                          vectorEffect="non-scaling-stroke"
                          pointerEvents="none"
                        />
                        <line
                          x1={px}
                          y1={pz}
                          x2={p2x}
                          y2={p2z}
                          stroke="rgba(250, 204, 21, 0.35)"
                          strokeWidth={0.8}
                          vectorEffect="non-scaling-stroke"
                          pointerEvents="none"
                        />
                        <circle
                          cx={px}
                          cy={pz}
                          r={0.35}
                          fill="transparent"
                          onMouseEnter={(e) =>
                            showTip(e, {
                              code: camAsset?.asset_id || obj.cam_id,
                              name: camAsset?.name_zh || obj.name,
                              status: objStatus,
                              d1CamId: camAsset?.d1_cam_id || obj.cam_id,
                            })
                          }
                          onMouseLeave={() => setHoverInfo(null)}
                        />
                        <circle
                          cx={px}
                          cy={pz}
                          r={0.08}
                          fill="rgba(250, 204, 21, 0.15)"
                          stroke={isSel ? "#ffffff" : "#facc15"}
                          strokeWidth={1.4}
                          vectorEffect="non-scaling-stroke"
                          pointerEvents="none"
                        />
                        {showLabels && (
                          <text
                            x={px + dirX * 1.2}
                            y={pz + dirZ * 1.2}
                            fill="#ffffff"
                            fontSize={fontSizeFor(0.62)}
                            textAnchor="middle"
                            pointerEvents="none"
                          >
                            {obj.cam_id.replace(/^B\d+-CAM-/, "")}
                          </text>
                        )}
                      </g>
                    );
                  })()}
                </g>
              );
            })}

            {/* 一次性定位脉冲高亮微动画 (跳转定位后自动播放 2 次并淡出) */}
            {pulseTarget && (
              <g key={pulseTarget.key} pointerEvents="none">
                <circle
                  cx={pulseTarget.x}
                  cy={pulseTarget.z}
                  r={0.35}
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth={2.4}
                  vectorEffect="non-scaling-stroke"
                >
                  <animate attributeName="r" from="0.3" to="2.6" dur="1.15s" repeatCount="2" />
                  <animate attributeName="opacity" from="0.95" to="0" dur="1.15s" repeatCount="2" />
                </circle>
                <circle
                  cx={pulseTarget.x}
                  cy={pulseTarget.z}
                  r={0.22}
                  fill="rgba(56, 189, 248, 0.45)"
                  stroke="#e0f2fe"
                  strokeWidth={1.6}
                  vectorEffect="non-scaling-stroke"
                >
                  <animate attributeName="opacity" values="1;0.35;1;0" dur="2.3s" repeatCount="1" fill="freeze" />
                </circle>
              </g>
            )}

            {/* 外部业务叠加层：员工行走轨迹折线 */}
            {overlayPaths?.map((path) => {
              if (path.points.length < 2) return null;
              const color = path.color || "#38bdf8";
              const pts = path.points.map((p) => `${p.x_m},${p.z_m}`).join(" ");
              return (
                <g key={path.id} pointerEvents="none">
                  <polyline
                    points={pts}
                    fill="none"
                    stroke={color}
                    strokeWidth={2.4}
                    strokeDasharray={path.dashed ? "6 4" : undefined}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                  />
                  {path.points.map((pt, idx) => (
                    <circle
                      key={`${path.id}-${idx}`}
                      cx={pt.x_m}
                      cy={pt.z_m}
                      r={0.28}
                      fill={color}
                      stroke="#0f172a"
                      strokeWidth={1.2}
                      vectorEffect="non-scaling-stroke"
                    />
                  ))}
                </g>
              );
            })}

            {/* 外部业务叠加层：动态点位标记 */}
            {overlayMarkers?.map((mk) => {
              const color = mk.color || "#22c55e";
              const isActive = Boolean(mk.active);
              return (
                <g
                  key={mk.id}
                  className={mk.onClick ? "cursor-pointer" : undefined}
                  onClick={mk.onClick}
                >
                  {isActive && (
                    <circle
                      cx={mk.x_m}
                      cy={mk.z_m}
                      r={0.8}
                      fill={color}
                      fillOpacity={0.35}
                      stroke={color}
                      strokeWidth={1.5}
                      vectorEffect="non-scaling-stroke"
                    >
                      <animate attributeName="r" values="0.7;2.4;0.7" dur="1.8s" repeatCount="indefinite" />
                      <animate attributeName="fill-opacity" values="0.45;0.05;0.45" dur="1.8s" repeatCount="indefinite" />
                    </circle>
                  )}
                  <circle
                    cx={mk.x_m}
                    cy={mk.z_m}
                    r={isActive ? 0.65 : 0.45}
                    fill={color}
                    fillOpacity={isActive ? 0.38 : 0.25}
                    stroke={isActive ? "#ffffff" : color}
                    strokeWidth={isActive ? 2 : 1.6}
                    vectorEffect="non-scaling-stroke"
                  />
                  <circle cx={mk.x_m} cy={mk.z_m} r={isActive ? 0.28 : 0.18} fill={color} />
                  <text
                    x={mk.x_m}
                    y={mk.z_m - (isActive ? 0.95 : 0.65)}
                    fontSize={isActive ? 0.72 : 0.55}
                    fontWeight={700}
                    fill="#f8fafc"
                    stroke="#020617"
                    strokeWidth={0.14}
                    paintOrder="stroke"
                    textAnchor="middle"
                  >
                    {mk.label}
                  </text>
                  {mk.subLabel && (
                    <text
                      x={mk.x_m}
                      y={mk.z_m + (isActive ? 1.25 : 0.95)}
                      fontSize={0.48}
                      fontWeight={500}
                      fill="#cbd5e1"
                      stroke="#020617"
                      strokeWidth={0.1}
                      paintOrder="stroke"
                      textAnchor="middle"
                    >
                      {mk.subLabel}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        </svg>

        {/* 左下角实时坐标 */}
        <div className="pointer-events-none absolute bottom-3 left-3 rounded-md border border-slate-700/80 bg-slate-900/90 px-2.5 py-1 font-mono text-[11px] text-slate-300">
          X: {mouseCoords.x.toFixed(2)}m, Z: {mouseCoords.z.toFixed(2)}m
        </div>

        {/* 悬停浮窗 */}
        {hoverInfo && (
          <div
            className="pointer-events-none fixed z-50 min-w-[200px] max-w-[320px] rounded-lg border border-sky-500/60 bg-slate-950/95 px-3 py-2 text-xs shadow-xl"
            style={{
              left: Math.min(window.innerWidth - 330, hoverInfo.x + 14),
              top: Math.min(window.innerHeight - 90, hoverInfo.y + 14),
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[13px] font-bold text-sky-400">{hoverInfo.code}</span>
              {hoverInfo.status && (
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                    hoverInfo.status === "confirmed"
                      ? "bg-emerald-500/20 text-emerald-300"
                      : "bg-amber-500/20 text-amber-300"
                  }`}
                >
                  {hoverInfo.status === "confirmed" ? "已实测" : "待确定"}
                </span>
              )}
            </div>
            {hoverInfo.name && <div className="mt-0.5 text-slate-200">{hoverInfo.name}</div>}
            {hoverInfo.aliases && hoverInfo.aliases.length > 0 && (
              <div className="mt-1 text-[11px] text-slate-400">
                飞书别名: {hoverInfo.aliases.join(", ")}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 右侧图层与详情面板 */}
      {showSidebar && (
        <aside className="flex w-full shrink-0 flex-col border-t border-border bg-card lg:w-72 lg:border-l lg:border-t-0">
        <div className="border-b border-border p-3">
          <div className="mb-2 text-xs font-semibold text-sky-400">图层控制</div>
          <div className="grid grid-cols-2 gap-1.5 text-xs">
            <label className="flex cursor-pointer items-center gap-1.5">
              <input type="checkbox" checked={showGrid} onChange={(e) => setShowGrid(e.target.checked)} />
              1m/5m 网格
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input type="checkbox" checked={showCols} onChange={(e) => setShowCols(e.target.checked)} />
              立柱网点阵
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input type="checkbox" checked={showLabels} onChange={(e) => setShowLabels(e.target.checked)} />
              尺寸与标注
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input type="checkbox" checked={showCams} onChange={(e) => setShowCams(e.target.checked)} />
              摄像头视场
            </label>
            <label className="col-span-2 flex cursor-pointer items-center gap-1.5">
              <input type="checkbox" checked={estOnly} onChange={(e) => setEstOnly(e.target.checked)} />
              仅高亮待确定项
            </label>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3 text-xs">
          {selected ? (
            <div className="space-y-3">
              <div>
                <div className="font-mono text-sm font-bold text-primary">
                  {selectedAsset?.asset_id ||
                    (selected.kind === "building" ? selected.item.building_id : selected.item.object_id)}
                </div>
                <div className="mt-0.5 text-sm font-medium">{selected.item.name}</div>
              </div>

              {selected.kind === "object" && (
                <div className="space-y-1.5 rounded-lg border border-border bg-background/60 p-2.5">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">坐标 (X, Z)</span>
                    <span className="font-mono">
                      {selected.item.pose.x_m}m, {selected.item.pose.z_m}m
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">状态</span>
                    <span>{selected.item.pose.status === "confirmed" ? "已实测" : "待确定"}</span>
                  </div>
                  {("surface" in selected.item && selected.item.surface) ||
                  ("material" in selected.item && selected.item.material) ||
                  selectedAsset?.material ? (
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">材质</span>
                      <span>
                        {selectedAsset?.material ||
                          ("material" in selected.item && selected.item.material === "pvc"
                            ? "PVC 线槽 (10×6cm)"
                            : "surface" in selected.item && selected.item.surface
                              ? SURFACE_LABELS[selected.item.surface] || selected.item.surface
                              : "-")}
                      </span>
                    </div>
                  ) : null}
                  {selectedAsset && getEquipmentsByLocation(selectedAsset.asset_id).length > 0 && (
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">挂靠动设备</span>
                      <span className="font-mono text-sky-400">
                        {getEquipmentsByLocation(selectedAsset.asset_id).length} 台
                      </span>
                    </div>
                  )}
                  {selectedAsset && selectedAsset.drawing_status === "missing_legacy" && (
                    <div className="border-t border-border pt-1.5 text-[11px] text-amber-300">
                      ⚠️ 原有遗留设备 · 暂无内部接线图纸：{selectedAsset.note}
                    </div>
                  )}
                  {selected.item.pose.note && (
                    <p className="border-t border-border pt-1.5 text-[11px] leading-relaxed text-muted-foreground">
                      {selected.item.pose.note}
                    </p>
                  )}
                </div>
              )}

              {selected.kind === "object" && selected.item.kind === "camera_mount" && onSelectCamera && (
                <button
                  type="button"
                  onClick={() => onSelectCamera((selected.item as { cam_id: string }).cam_id)}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-sky-600 px-3 py-2 text-xs font-medium text-white hover:bg-sky-500"
                >
                  查看摄像头实时画面 ({(selected.item as { cam_id: string }).cam_id})
                </button>
              )}

              {selectedAsset && (
                <div className="flex flex-col gap-2">
                  {onNavigate && (
                    <button
                      type="button"
                      onClick={() => onNavigate(`/a/${selectedAsset.asset_id}`)}
                      className="flex items-center justify-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-medium text-primary-foreground hover:opacity-90"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      打开资产详情与二维码 ({selectedAsset.asset_id})
                    </button>
                  )}
                  {showEngineeringLayers && onNavigate && selectedAsset.panel_id && (
                    <button
                      type="button"
                      onClick={() => onNavigate(`/cabinets/${selectedAsset.panel_id}`)}
                      className="flex items-center justify-center gap-1.5 rounded-lg border border-border bg-secondary px-3 py-2 text-xs font-medium text-secondary-foreground hover:bg-secondary/80"
                    >
                      查看控制柜内部接线图 ({selectedAsset.panel_id})
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="text-muted-foreground">
              悬停图纸任意元素即可查看标准编码；点击任意设施或下方列表可在此查看详情并跳转。
            </div>
          )}

          {/* 全部设施速选（显示 ID + 俗语名称 + 是否已确定尺寸） */}
          <div className="mt-4 border-t border-border pt-3">
            <div className="mb-2 text-xs font-semibold text-sky-400">
              全部设施速选 (
              {siteSpatial.buildings.length +
                siteSpatial.objects.filter((o) => showEngineeringLayers || !ENGINEERING_KINDS.has(o.kind)).length}
              )
            </div>
            <div className="space-y-1.5">
              {siteSpatial.buildings.map((b) => {
                const isConfirmed = b.length_x_m.status === "confirmed" && b.width_z_m.status === "confirmed";
                return (
                  <button
                    key={b.building_id}
                    type="button"
                    onClick={() => selectAndCenter({ kind: "building", item: b })}
                    className={`w-full rounded-md border px-2.5 py-1.5 text-left transition ${
                      selectedId === b.building_id
                        ? "border-sky-400 bg-sky-500/15"
                        : "border-border bg-background/50 hover:border-slate-500"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-bold text-sky-300">🏢 {b.building_id}</span>
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] ${
                          isConfirmed
                            ? "bg-emerald-500/15 text-emerald-300"
                            : "bg-amber-500/15 text-amber-300"
                        }`}
                      >
                        {isConfirmed ? "已实测" : "待确定"}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-muted-foreground">{b.name}</div>
                  </button>
                );
              })}
              {siteSpatial.objects
                .filter((o) => showEngineeringLayers || !ENGINEERING_KINDS.has(o.kind))
                .map((o) => {
                const isConfirmed = o.pose.status === "confirmed";
                return (
                  <button
                    key={o.object_id}
                    type="button"
                    onClick={() => selectAndCenter({ kind: "object", item: o })}
                    className={`w-full rounded-md border px-2.5 py-1.5 text-left transition ${
                      selectedId === o.object_id
                        ? "border-sky-400 bg-sky-500/15"
                        : "border-border bg-background/50 hover:border-slate-500"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-mono text-[11px] font-bold text-sky-300">{o.object_id}</span>
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] ${
                          isConfirmed
                            ? "bg-emerald-500/15 text-emerald-300"
                            : "bg-amber-500/15 text-amber-300"
                        }`}
                      >
                        {isConfirmed ? "已实测" : "待确定"}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-muted-foreground">{o.name}</div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
        </aside>
      )}
    </div>
  );
}
