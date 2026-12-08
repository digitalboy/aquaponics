import { Compass, Focus, RotateCcw } from "lucide-react";
import { useMemo, useRef, useState, type MouseEvent, type WheelEvent } from "react";
import {
  defaultSiteSpatial,
  ENGINEERING_KINDS,
  findAssetBySpatial,
  type SiteSpatialModel,
  type SpatialBuilding,
  type SpatialObject,
  type SpatialOverlayMarker,
  type SpatialOverlayPath,
} from "./ssot";

export interface Spatial3DViewerProps {
  initialAssetId?: string | null;
  spatialModel?: SiteSpatialModel;
  /** 是否显示电气控制柜、风机、井与机电点位等工程设施层（默认 false，面向普通员工与运营视图隐藏） */
  showEngineeringLayers?: boolean;
  /** 是否显示右侧控制与详情栏（默认 true） */
  showSidebar?: boolean;
  overlayPaths?: SpatialOverlayPath[];
  overlayMarkers?: SpatialOverlayMarker[];
  onNavigate?: (path: string) => void;
  onSelectCamera?: (camId: string) => void;
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface ProjectedPoint {
  sx: number;
  sy: number;
  depth: number;
}

/**
 * 将三维世界坐标 (x_m, y_m, z_m) 投影为正交轴测屏幕坐标
 * 约定：围绕场地中心旋转 yawDeg（绕 +Y 轴）与 pitchDeg（俯仰）
 */
function projectPoint(
  p: Vec3,
  center: Vec3,
  yawRad: number,
  pitchRad: number,
  scale: number,
  panX: number,
  panY: number,
): ProjectedPoint {
  const dx = p.x - center.x;
  const dy = p.y - center.y;
  const dz = p.z - center.z;

  const cosY = Math.cos(yawRad);
  const sinY = Math.sin(yawRad);
  const rx = dx * cosY - dz * sinY;
  const rz = dx * sinY + dz * cosY;

  const cosP = Math.cos(pitchRad);
  const sinP = Math.sin(pitchRad);
  const ry = dy * cosP - rz * sinP;
  const depth = dy * sinP + rz * cosP;

  return {
    sx: panX + rx * scale,
    sy: panY - ry * scale,
    depth,
  };
}

function pointsToSvgStr(pts: ProjectedPoint[]): string {
  return pts.map((p) => `${p.sx.toFixed(1)},${p.sy.toFixed(1)}`).join(" ");
}

function boxCorners(cx: number, cy: number, cz: number, lx: number, hy: number, wz: number, yawDeg = 0): Vec3[] {
  const rad = (yawDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const hx = lx / 2;
  const hz = wz / 2;
  const local: [number, number][] = [
    [-hx, -hz],
    [hx, -hz],
    [hx, hz],
    [-hx, hz],
  ];
  const corners: Vec3[] = [];
  for (const y of [cy, cy + hy]) {
    for (const [lx0, lz0] of local) {
      corners.push({
        x: cx + lx0 * c - lz0 * s,
        y,
        z: cz + lx0 * s + lz0 * c,
      });
    }
  }
  return corners;
}

interface RenderableFace {
  key: string;
  depth: number;
  points: ProjectedPoint[];
  fill: string;
  stroke: string;
  strokeWidth?: number;
  dash?: string;
  opacity?: number;
  onClick?: () => void;
  title?: string;
}

function pushBoxFaces(
  faces: RenderableFace[],
  id: string,
  cornersWorld: Vec3[],
  proj: (p: Vec3) => ProjectedPoint,
  style: { fill: string; topFill?: string; stroke: string; strokeWidth?: number; opacity?: number; title?: string },
  onClick?: () => void,
) {
  const p = cornersWorld.map(proj);
  // corners: 0..3 bottom, 4..7 top
  const faceDefs: { idx: number[]; fill: string }[] = [
    { idx: [0, 1, 5, 4], fill: style.fill },
    { idx: [1, 2, 6, 5], fill: style.fill },
    { idx: [2, 3, 7, 6], fill: style.fill },
    { idx: [3, 0, 4, 7], fill: style.fill },
    { idx: [4, 5, 6, 7], fill: style.topFill || style.fill },
  ];
  faceDefs.forEach((f, fi) => {
    const pts = f.idx.map((i) => p[i]);
    const avgDepth = pts.reduce((acc, item) => acc + item.depth, 0) / pts.length;
    faces.push({
      key: `${id}-f${fi}`,
      depth: avgDepth,
      points: pts,
      fill: f.fill,
      stroke: style.stroke,
      strokeWidth: style.strokeWidth ?? 1,
      opacity: style.opacity ?? 0.9,
      onClick,
      title: style.title,
    });
  });
}

function getObjectDimensions(obj: SpatialObject): { lx: number; hy: number; wz: number; isCylinder?: boolean } {
  switch (obj.kind) {
    case "walkway":
      return { lx: obj.length_m.value_m ?? 2, hy: 0.08, wz: obj.width_m.value_m ?? 1.2 };
    case "hydro_raceway":
      return { lx: obj.length_m.value_m ?? 10, hy: obj.height_m.value_m ?? 0.45, wz: obj.width_m.value_m ?? 1.5 };
    case "fish_tank_round": {
      const d = obj.diameter_m.value_m ?? 3.5;
      return { lx: d, hy: obj.height_m.value_m ?? 1.2, wz: d, isCylinder: true };
    }
    case "cold_room":
      return { lx: obj.length_m.value_m ?? 4, hy: obj.height_m.value_m ?? 2.8, wz: obj.width_m.value_m ?? 3 };
    case "water_treatment":
    case "utility_zone":
      return { lx: obj.length_m.value_m ?? 3, hy: 0.8, wz: obj.width_m.value_m ?? 2 };
    case "cabinet":
      return { lx: obj.width_m.value_m ?? 0.8, hy: obj.height_m.value_m ?? 1.6, wz: obj.depth_m.value_m ?? 0.5 };
    case "cable_trough":
      return { lx: obj.length_m.value_m ?? 5, hy: 0.15, wz: obj.width_m.value_m ?? 0.2 };
    case "water_well":
      return { lx: obj.diameter_m?.value_m ?? 1.2, hy: 0.6, wz: obj.diameter_m?.value_m ?? 1.2, isCylinder: true };
    case "equipment_unit":
      return { lx: 1.0, hy: 0.9, wz: 0.8 };
    case "circulation_fan_row": {
      const spanX = (obj.spacing_x_m.value_m ?? 3) * Math.max(1, obj.count - 1) + (obj.fan_length_m.value_m ?? 0.6);
      const dia = obj.fan_diameter_m.value_m ?? 0.6;
      return { lx: spanX, hy: dia, wz: dia };
    }
    case "camera_mount":
      return { lx: 0.35, hy: 0.35, wz: 0.35 };
    default:
      return { lx: 1.2, hy: 0.8, wz: 1.2 };
  }
}

function getKindColor(kind: SpatialObject["kind"]): { fill: string; topFill: string; stroke: string } {
  switch (kind) {
    case "fish_tank_round":
      return { fill: "#0284c7", topFill: "#38bdf8", stroke: "#bae6fd" };
    case "hydro_raceway":
      return { fill: "#15803d", topFill: "#22c55e", stroke: "#86efac" };
    case "cold_room":
      return { fill: "#4338ca", topFill: "#6366f1", stroke: "#c7d2fe" };
    case "water_treatment":
    case "utility_zone":
      return { fill: "#0f766e", topFill: "#14b8a6", stroke: "#99f6e4" };
    case "walkway":
      return { fill: "#475569", topFill: "#64748b", stroke: "#94a3b8" };
    case "camera_mount":
      return { fill: "#0369a1", topFill: "#38bdf8", stroke: "#e0f2fe" };
    case "cabinet":
      return { fill: "#b45309", topFill: "#f59e0b", stroke: "#fde68a" };
    default:
      return { fill: "#64748b", topFill: "#94a3b8", stroke: "#cbd5e1" };
  }
}

export function Spatial3DViewer({
  initialAssetId,
  spatialModel,
  showEngineeringLayers = false,
  showSidebar = true,
  overlayPaths = [],
  overlayMarkers = [],
  onNavigate,
  onSelectCamera,
}: Spatial3DViewerProps) {
  const siteSpatial = spatialModel ?? defaultSiteSpatial;

  // 默认东北鸟瞰角度
  const [yawDeg, setYawDeg] = useState(-35);
  const [pitchDeg, setPitchDeg] = useState(32);
  const [zoom, setZoom] = useState(11.5);
  const [pan, setPan] = useState({ x: 520, y: 340 });
  const [showShell, setShowShell] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(initialAssetId ?? null);

  const dragRef = useRef<{ mode: "orbit" | "pan"; sx: number; sy: number; yaw0: number; pitch0: number; panX: number; panY: number } | null>(
    null,
  );

  // 计算场地中心
  const siteCenter = useMemo<Vec3>(() => {
    if (siteSpatial.buildings.length === 0) return { x: 35, y: 1.5, z: 18 };
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const b of siteSpatial.buildings) {
      const lx = b.length_x_m.value_m ?? 20;
      const wz = b.width_z_m.value_m ?? 20;
      minX = Math.min(minX, b.origin_m.x_m);
      maxX = Math.max(maxX, b.origin_m.x_m + lx);
      minZ = Math.min(minZ, b.origin_m.z_m);
      maxZ = Math.max(maxZ, b.origin_m.z_m + wz);
    }
    return { x: (minX + maxX) / 2, y: 1.5, z: (minZ + maxZ) / 2 };
  }, [siteSpatial]);

  const yawRad = (yawDeg * Math.PI) / 180;
  const pitchRad = (pitchDeg * Math.PI) / 180;

  const proj = (p: Vec3) => projectPoint(p, siteCenter, yawRad, pitchRad, zoom, pan.x, pan.y);

  const visibleObjects = useMemo(
    () =>
      siteSpatial.objects.filter(
        (o) => (showEngineeringLayers || !ENGINEERING_KINDS.has(o.kind)) && o.pose.x_m !== null && o.pose.z_m !== null,
      ),
    [siteSpatial.objects, showEngineeringLayers],
  );

  const selectedObj = useMemo(
    () => visibleObjects.find((o) => o.object_id === selectedId) ?? null,
    [visibleObjects, selectedId],
  );
  const selectedBuilding = useMemo(
    () => siteSpatial.buildings.find((b) => b.building_id === selectedId) ?? null,
    [siteSpatial.buildings, selectedId],
  );
  const selectedAsset = useMemo(() => {
    if (!selectedId) return null;
    return findAssetBySpatial(selectedId);
  }, [selectedId]);

  const resetView = () => {
    setYawDeg(-35);
    setPitchDeg(32);
    setZoom(11.5);
    setPan({ x: 520, y: 340 });
  };

  const handleMouseDown = (e: MouseEvent<SVGSVGElement>) => {
    const mode = e.button === 2 || e.shiftKey ? "pan" : "orbit";
    dragRef.current = {
      mode,
      sx: e.clientX,
      sy: e.clientY,
      yaw0: yawDeg,
      pitch0: pitchDeg,
      panX: pan.x,
      panY: pan.y,
    };
  };

  const handleMouseMove = (e: MouseEvent<SVGSVGElement>) => {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.sx;
    const dy = e.clientY - dragRef.current.sy;
    if (dragRef.current.mode === "orbit") {
      setYawDeg(dragRef.current.yaw0 + dx * 0.45);
      setPitchDeg(Math.max(10, Math.min(82, dragRef.current.pitch0 + dy * 0.35)));
    } else {
      setPan({ x: dragRef.current.panX + dx, y: dragRef.current.panY + dy });
    }
  };

  const handleMouseUp = () => {
    dragRef.current = null;
  };

  const handleWheel = (e: WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    setZoom((z) => Math.max(4, Math.min(40, z * factor)));
  };

  // 生成全部可绘制面片并按深度从远到近排序（画家算法）
  const { faces, buildingWireframes, cameraStands, labels } = useMemo(() => {
    const faceList: RenderableFace[] = [];
    const wires: { key: string; a: ProjectedPoint; b: ProjectedPoint; stroke: string; dash?: string }[] = [];
    const cams: {
      key: string;
      camId: string;
      name: string;
      base: ProjectedPoint;
      head: ProjectedPoint;
      depth: number;
      selected: boolean;
    }[] = [];
    const labelItems: { key: string; text: string; p: ProjectedPoint; depth: number; color: string }[] = [];

    // 1. 建筑外框与屋脊线
    if (showShell) {
      siteSpatial.buildings.forEach((b: SpatialBuilding) => {
        const x0 = b.origin_m.x_m;
        const z0 = b.origin_m.z_m;
        const lx = b.length_x_m.value_m ?? 20;
        const wz = b.width_z_m.value_m ?? 20;
        const eh = b.eave_height_m.value_m ?? 3.5;
        const rh = b.ridge_height_m.value_m ?? 4.8;

        // 地面半透明底板
        const floorPts = [
          proj({ x: x0, y: 0, z: z0 }),
          proj({ x: x0 + lx, y: 0, z: z0 }),
          proj({ x: x0 + lx, y: 0, z: z0 + wz }),
          proj({ x: x0, y: 0, z: z0 + wz }),
        ];
        faceList.push({
          key: `bldg-floor-${b.building_id}`,
          depth: -9999,
          points: floorPts,
          fill: b.building_id === "B3" ? "#0f172a" : "#1e1b4b",
          stroke: "#38bdf8",
          strokeWidth: 1.2,
          opacity: 0.45,
          onClick: () => setSelectedId(b.building_id),
        });

        // 檐口线框 & 屋脊线
        const c = [
          { x: x0, y: 0, z: z0 },
          { x: x0 + lx, y: 0, z: z0 },
          { x: x0 + lx, y: 0, z: z0 + wz },
          { x: x0, y: 0, z: z0 + wz },
          { x: x0, y: eh, z: z0 },
          { x: x0 + lx, y: eh, z: z0 },
          { x: x0 + lx, y: eh, z: z0 + wz },
          { x: x0, y: eh, z: z0 + wz },
        ].map(proj);

        const edges: [number, number][] = [
          [0, 1],
          [1, 2],
          [2, 3],
          [3, 0],
          [4, 5],
          [5, 6],
          [6, 7],
          [7, 4],
          [0, 4],
          [1, 5],
          [2, 6],
          [3, 7],
        ];
        edges.forEach(([i, j], ei) => {
          wires.push({
            key: `${b.building_id}-edge-${ei}`,
            a: c[i],
            b: c[j],
            stroke: "#38bdf8",
            dash: "4 3",
          });
        });

        // 沿 X 方向的屋脊线
        const ridgeA = proj({ x: x0, y: rh, z: z0 + wz / 2 });
        const ridgeB = proj({ x: x0 + lx, y: rh, z: z0 + wz / 2 });
        wires.push({ key: `${b.building_id}-ridge`, a: ridgeA, b: ridgeB, stroke: "#7dd3fc", dash: "2 2" });
        wires.push({ key: `${b.building_id}-r1`, a: c[4], b: ridgeA, stroke: "#38bdf8", dash: "3 3" });
        wires.push({ key: `${b.building_id}-r2`, a: c[7], b: ridgeA, stroke: "#38bdf8", dash: "3 3" });
        wires.push({ key: `${b.building_id}-r3`, a: c[5], b: ridgeB, stroke: "#38bdf8", dash: "3 3" });
        wires.push({ key: `${b.building_id}-r4`, a: c[6], b: ridgeB, stroke: "#38bdf8", dash: "3 3" });

        labelItems.push({
          key: `lbl-${b.building_id}`,
          text: `${b.building_id} · ${b.name}`,
          p: proj({ x: x0 + lx / 2, y: rh + 0.6, z: z0 + wz / 2 }),
          depth: 999,
          color: "#7dd3fc",
        });
      });
    }

    // 2. 内部空间设施立体方块 / 圆柱 / 摄像头立杆
    visibleObjects.forEach((obj) => {
      const cx = obj.pose.x_m!;
      const cy = obj.pose.y_m ?? 0;
      const cz = obj.pose.z_m!;
      const isSelected = selectedId === obj.object_id;

      if (obj.kind === "camera_mount") {
        const base = proj({ x: cx, y: 0, z: cz });
        const head = proj({ x: cx, y: cy > 0 ? cy : 2.6, z: cz });
        cams.push({
          key: obj.object_id,
          camId: obj.cam_id,
          name: obj.name,
          base,
          head,
          depth: head.depth,
          selected: isSelected,
        });
        if (showLabels) {
          labelItems.push({
            key: `lbl-${obj.object_id}`,
            text: obj.cam_id,
            p: proj({ x: cx, y: (cy > 0 ? cy : 2.6) + 0.45, z: cz }),
            depth: head.depth,
            color: "#38bdf8",
          });
        }
        return;
      }

      const dims = getObjectDimensions(obj);
      const colors = getKindColor(obj.kind);
      const corners = boxCorners(cx, cy, cz, dims.lx, dims.hy, dims.wz, obj.pose.yaw_deg ?? 0);

      pushBoxFaces(
        faceList,
        obj.object_id,
        corners,
        proj,
        {
          fill: colors.fill,
          topFill: colors.topFill,
          stroke: isSelected ? "#fde047" : colors.stroke,
          strokeWidth: isSelected ? 2 : 0.9,
          opacity: obj.kind === "walkway" ? 0.65 : 0.88,
          title: `${obj.object_id} · ${obj.name}`,
        },
        () => setSelectedId(obj.object_id),
      );

      if (showLabels && obj.kind !== "walkway" && obj.kind !== "cable_trough") {
        const centerP = proj({ x: cx, y: cy + dims.hy + 0.35, z: cz });
        labelItems.push({
          key: `lbl-${obj.object_id}`,
          text: obj.object_id,
          p: centerP,
          depth: centerP.depth,
          color: isSelected ? "#fde047" : "#e2e8f0",
        });
      }
    });

    faceList.sort((a, b) => a.depth - b.depth);
    return { faces: faceList, buildingWireframes: wires, cameraStands: cams, labels: labelItems };
  }, [siteSpatial, visibleObjects, showShell, showLabels, selectedId, yawRad, pitchRad, zoom, pan, siteCenter]);

  return (
    <div className="flex h-[calc(100vh-8rem)] min-h-[600px] flex-col gap-3 lg:flex-row">
      {/* 左侧 3D 交互画布 */}
      <div className="relative flex-1 overflow-hidden rounded-xl border border-border bg-slate-950">
        {/* 顶部控制栏 */}
        <div className="absolute left-3 right-3 top-3 z-10 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
          <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900/90 px-2.5 py-1.5 text-xs text-slate-200 backdrop-blur">
            <Compass className="h-3.5 w-3.5 text-sky-400" />
            <span className="font-medium">三维空间视角</span>
            <span className="text-slate-400">| 左键拖拽旋转 · Shift+拖拽平移 · 滚轮缩放</span>
          </div>
          <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setYawDeg(-35);
                setPitchDeg(32);
              }}
              className="rounded-md border border-slate-700 bg-slate-900/90 px-2 py-1 text-xs text-slate-200 hover:bg-slate-800"
            >
              东北鸟瞰
            </button>
            <button
              type="button"
              onClick={() => {
                setYawDeg(145);
                setPitchDeg(32);
              }}
              className="rounded-md border border-slate-700 bg-slate-900/90 px-2 py-1 text-xs text-slate-200 hover:bg-slate-800"
            >
              西南鸟瞰
            </button>
            <button
              type="button"
              onClick={() => {
                setYawDeg(0);
                setPitchDeg(78);
              }}
              className="rounded-md border border-slate-700 bg-slate-900/90 px-2 py-1 text-xs text-slate-200 hover:bg-slate-800"
            >
              近俯视
            </button>
            <button
              type="button"
              onClick={resetView}
              className="flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900/90 px-2 py-1 text-xs text-sky-300 hover:bg-slate-800"
            >
              <RotateCcw className="h-3 w-3" />
              重置视角
            </button>
          </div>
        </div>

        <svg
          className="h-full w-full cursor-grab active:cursor-grabbing select-none"
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseUp}
          onWheel={handleWheel}
          onContextMenu={(e) => e.preventDefault()}
        >
          {/* 1. 排序后的立体面片 */}
          {faces.map((f) => (
            <polygon
              key={f.key}
              points={pointsToSvgStr(f.points)}
              fill={f.fill}
              fillOpacity={f.opacity}
              stroke={f.stroke}
              strokeWidth={f.strokeWidth}
              strokeLinejoin="round"
              className={f.onClick ? "cursor-pointer transition-opacity hover:opacity-100" : undefined}
              onClick={f.onClick}
            >
              {f.title && <title>{f.title}</title>}
            </polygon>
          ))}

          {/* 2. 大棚结构线框 */}
          {buildingWireframes.map((w) => (
            <line
              key={w.key}
              x1={w.a.sx}
              y1={w.a.sy}
              x2={w.b.sx}
              y2={w.b.sy}
              stroke={w.stroke}
              strokeWidth={1}
              strokeDasharray={w.dash}
              opacity={0.7}
              pointerEvents="none"
            />
          ))}

          {/* 3. 摄像头立杆点位 */}
          {cameraStands.map((cam) => (
            <g
              key={cam.key}
              className="cursor-pointer"
              onClick={() => setSelectedId(cam.key)}
            >
              <line
                x1={cam.base.sx}
                y1={cam.base.sy}
                x2={cam.head.sx}
                y2={cam.head.sy}
                stroke={cam.selected ? "#fde047" : "#38bdf8"}
                strokeWidth={2}
              />
              <circle
                cx={cam.head.sx}
                cy={cam.head.sy}
                r={cam.selected ? 6.5 : 5}
                fill={cam.selected ? "#fde047" : "#0ea5e9"}
                stroke="#ffffff"
                strokeWidth={1.5}
              />
            </g>
          ))}

          {/* 4. 叠加轨迹路径（预留：人员每日巡检与行走轨迹） */}
          {overlayPaths.map((path) => {
            if (path.points.length < 2) return null;
            const pts = path.points.map((pt) => proj({ x: pt.x_m, y: pt.y_m ?? 0.25, z: pt.z_m }));
            return (
              <polyline
                key={path.id}
                points={pointsToSvgStr(pts)}
                fill="none"
                stroke={path.color || "#f97316"}
                strokeWidth={2.5}
                strokeDasharray={path.dashed ? "6 4" : undefined}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            );
          })}

          {/* 5. 叠加动态标牌（预留：人员定位点、告警点等） */}
          {overlayMarkers.map((marker) => {
            const p = proj({ x: marker.x_m, y: marker.y_m ?? 1.4, z: marker.z_m });
            return (
              <g
                key={marker.id}
                className="cursor-pointer"
                onClick={marker.onClick}
              >
                <circle cx={p.sx} cy={p.sy} r={6} fill={marker.color || "#f97316"} stroke="#ffffff" strokeWidth={1.5} />
                <text
                  x={p.sx}
                  y={p.sy - 10}
                  textAnchor="middle"
                  fill="#ffffff"
                  fontSize={11}
                  fontWeight={600}
                >
                  {marker.label}
                </text>
              </g>
            );
          })}

          {/* 6. 标注 */}
          {showLabels &&
            labels.map((lbl) => (
              <text
                key={lbl.key}
                x={lbl.p.sx}
                y={lbl.p.sy}
                textAnchor="middle"
                fill={lbl.color}
                fontSize={10}
                fontWeight={600}
                pointerEvents="none"
              >
                {lbl.text}
              </text>
            ))}
        </svg>
      </div>

      {/* 右侧控制与详情栏 */}
      {showSidebar && (
        <aside className="flex w-full shrink-0 flex-col gap-3 rounded-xl border border-border bg-card p-3 lg:w-80">
        <div className="space-y-2 border-b border-border pb-3 text-xs">
          <div className="flex items-center justify-between font-semibold">
            <span className="flex items-center gap-1.5">
              <Focus className="h-3.5 w-3.5 text-sky-400" />
              三维显示设置
            </span>
          </div>
          <div className="space-y-1.5 pt-1">
            <label className="flex items-center justify-between">
              <span className="text-muted-foreground">水平旋转角度</span>
              <span className="font-mono">{Math.round(yawDeg)}°</span>
            </label>
            <input
              type="range"
              min={-180}
              max={180}
              value={yawDeg}
              onChange={(e) => setYawDeg(Number(e.target.value))}
              className="w-full"
            />
            <label className="flex items-center justify-between">
              <span className="text-muted-foreground">俯仰角度</span>
              <span className="font-mono">{Math.round(pitchDeg)}°</span>
            </label>
            <input
              type="range"
              min={10}
              max={82}
              value={pitchDeg}
              onChange={(e) => setPitchDeg(Number(e.target.value))}
              className="w-full"
            />
          </div>
          <div className="grid grid-cols-2 gap-2 pt-1">
            <label className="flex cursor-pointer items-center gap-1.5">
              <input type="checkbox" checked={showShell} onChange={(e) => setShowShell(e.target.checked)} />
              显示大棚骨架
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input type="checkbox" checked={showLabels} onChange={(e) => setShowLabels(e.target.checked)} />
              显示编号标注
            </label>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto text-xs">
          {selectedObj ? (
            <div className="space-y-2.5">
              <div>
                <div className="font-mono text-sm font-bold text-primary">{selectedObj.object_id}</div>
                <div className="mt-0.5 text-sm font-medium">{selectedObj.name}</div>
              </div>
              <div className="space-y-1 rounded-lg border border-border bg-background/60 p-2.5">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">三维位置</span>
                  <span className="font-mono">
                    X {selectedObj.pose.x_m}m · Y {selectedObj.pose.y_m ?? 0}m · Z {selectedObj.pose.z_m}m
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">状态</span>
                  <span>{selectedObj.pose.status === "confirmed" ? "已实测" : "待确定"}</span>
                </div>
              </div>
              {selectedObj.kind === "camera_mount" && onSelectCamera && (
                <button
                  type="button"
                  onClick={() => onSelectCamera(selectedObj.cam_id)}
                  className="w-full rounded-lg bg-sky-600 px-3 py-2 text-xs font-medium text-white hover:bg-sky-500"
                >
                  查看摄像头实时画面 ({selectedObj.cam_id})
                </button>
              )}
              {selectedAsset && onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate(`/a/${selectedAsset.asset_id}`)}
                  className="w-full rounded-lg bg-primary px-3 py-2 text-xs font-medium text-primary-foreground hover:opacity-90"
                >
                  打开资产详情 ({selectedAsset.asset_id})
                </button>
              )}
            </div>
          ) : selectedBuilding ? (
            <div className="space-y-2">
              <div className="font-mono text-sm font-bold text-primary">{selectedBuilding.building_id}</div>
              <div className="text-sm font-medium">{selectedBuilding.name}</div>
              <div className="space-y-1 rounded-lg border border-border bg-background/60 p-2.5">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">长 × 宽</span>
                  <span className="font-mono">
                    {selectedBuilding.length_x_m.value_m ?? "?"}m × {selectedBuilding.width_z_m.value_m ?? "?"}m
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">檐高 / 脊高</span>
                  <span className="font-mono">
                    {selectedBuilding.eave_height_m.value_m ?? "?"}m / {selectedBuilding.ridge_height_m.value_m ?? "?"}m
                  </span>
                </div>
              </div>
            </div>
          ) : (
            <div className="text-muted-foreground">
              在左侧三维视图中点击任意区域、鱼池、种植槽或摄像头，即可在此查看详细信息。
            </div>
          )}
        </div>
        </aside>
      )}
    </div>
  );
}
