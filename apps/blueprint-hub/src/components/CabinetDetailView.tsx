import { ArrowLeft, BatteryCharging, Cable, Cpu, Network, Plug, Printer, ShieldAlert, ToggleRight, Zap } from "lucide-react";
import { useState, type CSSProperties } from "react";
import { findAssetById, panelsById, type PanelAssembly } from "../lib/ssot";

type CabinetComponentItem = PanelAssembly["din_rails"][number]["items"][number];

function getComponentTheme(item: CabinetComponentItem) {
  if (item.iec_class === "F" || item.iec_class === "Q") {
    return {
      cardClass: "border-amber-500/45 bg-amber-500/10",
      badgeClass: "bg-amber-500/20 text-amber-300",
      codeClass: "text-amber-300",
      label: `${item.iec_class} · 保护/开关`,
      Icon: Zap,
    };
  }
  if (item.iec_class === "K") {
    return {
      cardClass: "border-purple-500/45 bg-purple-500/10",
      badgeClass: "bg-purple-500/20 text-purple-300",
      codeClass: "text-purple-300",
      label: "K · 继电器",
      Icon: ToggleRight,
    };
  }
  if (item.iec_class === "X") {
    return {
      cardClass: "border-teal-500/40 bg-teal-500/10",
      badgeClass: "bg-teal-500/20 text-teal-300",
      codeClass: "text-teal-300",
      label: "X · 端子/插座",
      Icon: Plug,
    };
  }
  if (item.function_aspect === "=POWER") {
    return {
      cardClass: "border-emerald-500/45 bg-emerald-500/10",
      badgeClass: "bg-emerald-500/20 text-emerald-300",
      codeClass: "text-emerald-300",
      label: "A · 电源",
      Icon: BatteryCharging,
    };
  }
  if (item.function_aspect?.includes("NET") || item.function_aspect?.includes("WAN") || item.function_aspect?.includes("4G")) {
    return {
      cardClass: "border-cyan-500/45 bg-cyan-500/10",
      badgeClass: "bg-cyan-500/20 text-cyan-300",
      codeClass: "text-cyan-300",
      label: "A · 网络/通信",
      Icon: Network,
    };
  }
  return {
    cardClass: "border-sky-500/45 bg-sky-500/10",
    badgeClass: "bg-sky-500/20 text-sky-300",
    codeClass: "text-sky-300",
    label: `${item.iec_class} · 控制/主机`,
    Icon: Cpu,
  };
}

function ComponentCard({
  item,
  showWidth = false,
  compact = false,
  style,
}: {
  item: CabinetComponentItem;
  showWidth?: boolean;
  compact?: boolean;
  style?: CSSProperties;
}) {
  const [hovered, setHovered] = useState(false);
  const { cardClass, badgeClass, codeClass, label, Icon } = getComponentTheme(item);
  return (
    <div
      style={style}
      className={`relative min-w-0 rounded-md border p-2 text-xs transition ${cardClass}`}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <div className="flex items-center justify-between gap-1.5">
        <span className={`flex min-w-0 items-center gap-1 truncate font-mono font-bold ${codeClass}`}>
          <Icon className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{item.component_ref}</span>
        </span>
        <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${badgeClass}`}>
          {compact ? item.iec_class : label}
        </span>
      </div>
      <div className={`mt-1 font-medium text-foreground ${compact ? "truncate" : ""}`}>
        {item.name}
      </div>
      <div className={`mt-0.5 font-mono text-[11px] text-muted-foreground ${compact ? "truncate" : ""}`}>
        {item.model} · {showWidth ? `${item.width_mm}mm` : item.supply_type}
      </div>
      {!compact && item.install_notes && item.install_notes.length > 0 && (
        <div className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
          {item.install_notes[0]}
        </div>
      )}

      {hovered && (
        <div className="pointer-events-none absolute bottom-full left-0 z-50 mb-1.5 w-72 rounded-lg border border-border bg-popover p-3 text-xs text-popover-foreground shadow-xl">
          <div className="flex items-center justify-between gap-2">
            <span className={`font-mono font-bold ${codeClass}`}>{item.component_ref}</span>
            <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${badgeClass}`}>
              {label}
            </span>
          </div>
          <div className="mt-1 font-semibold text-foreground">{item.name}</div>
          <div className="mt-1 font-mono text-[11px] text-muted-foreground">
            型号：{item.model}
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
            宽度：{item.width_mm} mm · 供电：{item.supply_type}
          </div>
          {item.install_notes && item.install_notes.length > 0 && (
            <ul className="mt-1.5 flex flex-col gap-0.5 border-t border-border pt-1.5 text-[11px] text-muted-foreground">
              {item.install_notes.map((note, idx) => (
                <li key={idx}>• {note}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

interface CabinetDetailViewProps {
  panelId: string;
  onNavigate: (path: string) => void;
  embedded?: boolean;
}

export function CabinetDetailView({ panelId, onNavigate, embedded = false }: CabinetDetailViewProps) {
  const panel: PanelAssembly | undefined = panelsById[panelId];

  if (!panel) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 text-sm">
        <p className="font-medium text-destructive">未找到控制柜配置：{panelId}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          目前已在 SSOT 中注册的盘柜有：{Object.keys(panelsById).join("、")}。
        </p>
      </div>
    );
  }

  const linkedAsset = panel.asset_id ? findAssetById(panel.asset_id) : null;

  return (
    <div className="space-y-6">
      {!embedded && (
        <div className="no-print flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate("/")}
              className="flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-xs hover:bg-secondary"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              返回总览
            </button>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-base font-bold text-primary">
                  {panel.asset_id || panel.panel_id}
                </span>
                <span className="rounded border border-border bg-secondary px-2 py-0.5 font-mono text-[11px]">
                  panel_id: {panel.panel_id}
                </span>
              </div>
              <h1 className="text-sm text-muted-foreground">{panel.name}</h1>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {linkedAsset && (
              <button
                type="button"
                onClick={() => onNavigate(`/a/${linkedAsset.asset_id}`)}
                className="flex items-center gap-1.5 rounded-lg border border-border bg-secondary px-3 py-1.5 text-xs font-medium hover:bg-secondary/80"
              >
                <Printer className="h-3.5 w-3.5" />
                二维码与 A4 保命卡
              </button>
            )}
          </div>
        </div>
      )}

      {/* 柜体规格与电气边界 */}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-border bg-card p-4">
          <div className="mb-3 flex items-center gap-2 text-sm font-semibold">
            <Cpu className="h-4 w-4 text-primary" />
            箱体物理参数与电气定额
          </div>
          <dl className="grid grid-cols-2 gap-y-2 text-xs">
            <dt className="text-muted-foreground">外形尺寸 (W×H×D)</dt>
            <dd className="font-mono">
              {panel.enclosure.width_mm} × {panel.enclosure.height_mm} × {panel.enclosure.depth_mm} mm
            </dd>
            <dt className="text-muted-foreground">防护等级 / 散热</dt>
            <dd>
              {panel.enclosure.ip_rating} / {panel.enclosure.cooling_type}
            </dd>
            <dt className="text-muted-foreground">额定电压 / 电流</dt>
            <dd className="font-mono">
              {panel.enclosure.rated_voltage_ue_v}V / {panel.enclosure.rated_current_ina_a}A
            </dd>
            <dt className="text-muted-foreground">物理位置</dt>
            <dd>{panel.physical_location}</dd>
          </dl>
        </div>

        <div className="rounded-xl border border-border bg-card p-4">
          <div className="mb-3 flex items-center gap-2 text-sm font-semibold">
            <ShieldAlert className="h-4 w-4 text-amber-400" />
            强弱电隔离与接地安全边界
          </div>
          <dl className="grid grid-cols-2 gap-y-2 text-xs">
            <dt className="text-muted-foreground">含交流强电 / 直流弱电</dt>
            <dd>
              {panel.safety_boundary.has_ac_power ? "是" : "否"} /{" "}
              {panel.safety_boundary.has_dc_or_poe ? "是" : "否"}
            </dd>
            <dt className="text-muted-foreground">保护接地电阻上限</dt>
            <dd className="font-mono">≤ {panel.safety_boundary.pe_grounding_max_ohm} Ω</dd>
            <dt className="text-muted-foreground">PE 线最小截面</dt>
            <dd className="font-mono">≥ {panel.safety_boundary.pe_wire_min_mm2} mm²</dd>
            <dt className="text-muted-foreground">无源干触点隔离</dt>
            <dd>{panel.safety_boundary.dry_contact_isolation_only ? "是" : "否"}</dd>
          </dl>
        </div>
      </div>

      {/* 顶部隔板托盘区（不含与导轨并排的内壁贴装区；R-TOP 短导轨停靠在 TRAY-UPPER 右侧） */}
      {(() => {
        const topZones = panel.non_rail_zones.filter((z) => !z.adjacent_rail_id);
        const rTopRail = panel.din_rails.find((r) => r.rail_id === "R-TOP");
        if (topZones.length === 0) return null;
        return (
          <div className="rounded-xl border border-border bg-card p-4">
            <h2 className="mb-3 text-sm font-semibold">顶部隔板托盘区（含同层右侧短导轨）</h2>
            <div className="space-y-3">
              {topZones.map((zone) => (
                <div key={zone.zone_id} className="flex flex-col gap-3 lg:flex-row lg:items-stretch">
                  <div className="flex-1 rounded-lg border border-border bg-background/60 p-3">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-medium">
                        <span className="font-mono text-primary">{zone.zone_id}</span> · {zone.location_label}
                      </span>
                      <span className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[10px]">
                        {zone.mount_type}
                      </span>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {zone.items.map((item) => (
                        <ComponentCard key={item.component_ref} item={item} />
                      ))}
                    </div>
                  </div>
                  {zone.zone_id === "TRAY-UPPER" && rTopRail && (
                    <div className="flex shrink-0 flex-col justify-between rounded-lg border-2 border-dashed border-teal-500/45 bg-teal-500/5 p-3 lg:w-80">
                      <div>
                        <div className="mb-2 flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-mono font-bold text-teal-300">{rTopRail.rail_id}</span>
                          <span className="rounded bg-teal-500/15 px-1.5 py-0.5 text-[10px] text-teal-300">
                            右侧(西)短导轨 · {rTopRail.usable_width_mm}mm
                          </span>
                        </div>
                        <div className="space-y-2">
                          {rTopRail.items.map((item) => (
                            <ComponentCard key={item.component_ref} item={item} showWidth />
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        );
      })()}

      {/* DIN 导轨元件布局（支持同高度侧壁贴装区左右并排） */}
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">DIN 导轨元件布局与同层侧壁贴装（IEC 81346 参照代号）</h2>
          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-amber-300">F 保护/开关</span>
            <span className="rounded bg-purple-500/20 px-1.5 py-0.5 text-purple-300">K 继电器</span>
            <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-sky-300">A 控制/主机</span>
            <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-cyan-300">A 网络/通信</span>
            <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-emerald-300">A 电源</span>
            <span className="rounded bg-teal-500/20 px-1.5 py-0.5 text-teal-300">X 端子/插座</span>
          </div>
        </div>
        <div className="space-y-4">
          {panel.din_rails
            .filter((rail) => rail.rail_id !== "R-TOP")
            .map((rail) => {
            const usedMm = rail.items.reduce(
              (sum, it) => sum + it.width_mm + (it.clearance_mm ?? 0),
              0,
            );
            const pct = Math.min(100, Math.round((usedMm / rail.usable_width_mm) * 100));
            const isRightSide = (s?: string) => s === "right" || s === "right_west" || s === "right_east";
            const leftSideZones = panel.non_rail_zones.filter(
              (z) => z.adjacent_rail_id === rail.rail_id && !isRightSide(z.wall_side),
            );
            const rightSideZones = panel.non_rail_zones.filter(
              (z) => z.adjacent_rail_id === rail.rail_id && isRightSide(z.wall_side),
            );

            const renderSideZone = (zone: (typeof panel.non_rail_zones)[number]) => (
              <div
                key={zone.zone_id}
                className="flex flex-col justify-between rounded-lg border-2 border-dashed border-sky-500/50 bg-sky-500/5 p-3 lg:w-64 shrink-0"
              >
                <div>
                  <div className="mb-2 flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-mono font-bold text-sky-400">{zone.zone_id}</span>
                    <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-300">
                      {isRightSide(zone.wall_side) ? "右侧(西)内壁 · 非导轨" : "左侧内壁 · 非导轨"}
                    </span>
                  </div>
                  <div className="space-y-2">
                    {zone.items.map((item) => (
                      <ComponentCard key={item.component_ref} item={item} />
                    ))}
                  </div>
                </div>
              </div>
            );

            return (
              <div key={rail.rail_id} className="flex flex-col gap-3 lg:flex-row lg:items-stretch">
                {leftSideZones.map(renderSideZone)}
                <div className="flex-1 rounded-lg border border-border bg-background/60 p-3">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-medium">
                      <span className="font-mono text-primary">{rail.rail_id}</span> · {rail.location_label}
                    </span>
                    <span className="font-mono text-muted-foreground">
                      占用 {usedMm} / {rail.usable_width_mm} mm ({pct}%)
                    </span>
                  </div>
                  <div className="flex flex-nowrap gap-1.5">
                    {rail.items.map((item) => (
                      <ComponentCard
                        key={item.component_ref}
                        item={item}
                        showWidth
                        compact
                        style={{ flex: `${Math.max(item.width_mm, 48)} 1 0%` }}
                      />
                    ))}
                  </div>
                </div>
                {rightSideZones.map(renderSideZone)}
              </div>
            );
          })}
        </div>
      </div>

      {/* 内部与外联线号明细 */}
      {panel.wiring_connections.length > 0 && (
        <div className="rounded-xl border border-border bg-card p-4">
          <div className="mb-3 flex items-center gap-2 text-sm font-semibold">
            <Cable className="h-4 w-4 text-sky-400" />
            盘内与对外线号接线表（ISO/IEC 14763-2）
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border text-muted-foreground">
                  <th className="py-2 pr-3">线号</th>
                  <th className="py-2 pr-3">起点</th>
                  <th className="py-2 pr-3">终点</th>
                  <th className="py-2 pr-3">线规 / 颜色</th>
                  <th className="py-2">用途</th>
                </tr>
              </thead>
              <tbody>
                {panel.wiring_connections.map((w) => (
                  <tr key={w.cable_tag} className="border-b border-border/60">
                    <td className="py-2 pr-3 font-mono font-semibold text-primary">{w.cable_tag}</td>
                    <td className="py-2 pr-3 font-mono">
                      {w.from.cabinet_or_zone}:{w.from.component_ref} ({w.from.terminal_or_port})
                    </td>
                    <td className="py-2 pr-3 font-mono">
                      {w.to.cabinet_or_zone}:{w.to.component_ref} ({w.to.terminal_or_port})
                    </td>
                    <td className="py-2 pr-3 font-mono text-muted-foreground">
                      {w.wire_spec || w.cable_type} / {w.color_code}
                    </td>
                    <td className="py-2 text-muted-foreground">{w.signal_desc}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
