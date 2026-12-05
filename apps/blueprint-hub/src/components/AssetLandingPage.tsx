import { ArrowLeft, Cable, MapPin, Printer, QrCode, ShieldCheck } from "lucide-react";
import { useState } from "react";
import type { AuthState } from "../lib/auth";
import {
  assetRegistry,
  CATEGORY_LABELS,
  findAssetById,
  findSpatialById,
  getAssetStatus,
  getEquipmentsByLocation,
  panelsById,
  SURFACE_LABELS,
} from "../lib/ssot";
import { CabinetDetailView } from "./CabinetDetailView";
import { LoginGate } from "./LoginGate";
import { QrCodeSvg } from "./QrCodeSvg";

interface AssetLandingPageProps {
  assetId: string;
  auth: AuthState;
  onNavigate: (path: string) => void;
}

export function AssetLandingPage({ assetId, auth, onNavigate }: AssetLandingPageProps) {
  const asset = findAssetById(assetId);
  const [tab, setTab] = useState<"spatial" | "cabinet" | "print">("spatial");

  if (!asset) {
    return (
      <div className="mx-auto max-w-xl rounded-xl border border-border bg-card p-6 text-center">
        <p className="font-mono text-lg font-bold text-destructive">{assetId}</p>
        <p className="mt-2 text-sm text-muted-foreground">
          在 {assetRegistry.site_id} 唯一资产台账（SSOT）中未找到该编码。
        </p>
        <button
          type="button"
          onClick={() => onNavigate("/")}
          className="mt-4 rounded-lg bg-primary px-4 py-2 text-xs font-medium text-primary-foreground"
        >
          返回资产总览
        </button>
      </div>
    );
  }

  const spatialObj = findSpatialById(asset.spatial_object_id);
  const status = getAssetStatus(asset);
  const panel = asset.panel_id ? panelsById[asset.panel_id] : undefined;
  const buildingCode = asset.asset_id.startsWith("B2-") ? "B2 扩建棚" : "B3 主生产棚";
  const permanentUrl = `${window.location.origin}/a/${asset.asset_id}`;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="no-print flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => onNavigate("/")}
          className="flex items-center gap-1 rounded-lg border border-border px-3 py-1.5 text-xs hover:bg-secondary"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          全部资产
        </button>
        <span className="font-mono text-[11px] text-muted-foreground">
          SSOT v{assetRegistry.registry_version} · {assetRegistry.site_id}
        </span>
      </div>

      {/* 公开基础名片（未登录扫码可见，不含内部接线、IP 与拓扑细节） */}
      <section className="no-print rounded-xl border border-border bg-card p-5 shadow-sm">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md bg-sky-500/15 px-2.5 py-1 font-mono text-base font-bold text-sky-400">
                {asset.asset_id}
              </span>
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                  status === "confirmed"
                    ? "bg-emerald-500/15 text-emerald-400"
                    : "bg-amber-500/15 text-amber-400"
                }`}
              >
                {status === "confirmed" ? "已实测" : "待确定"}
              </span>
              <span className="rounded-full border border-border px-2.5 py-0.5 text-xs text-muted-foreground">
                {buildingCode} · {CATEGORY_LABELS[asset.category] || asset.category}
              </span>
            </div>
            <h1 className="text-lg font-semibold">{asset.name_zh}</h1>
            <p className="text-xs text-muted-foreground">{assetRegistry.site_name}</p>
            {asset.drawing_status === "missing_legacy" && (
              <div className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                <strong>⚠️ 原有遗留设备 · 暂无内部接线图纸：</strong>
                {asset.note || "该设备为大棚原有资产，目前尚无内部接线拓扑图纸，后续需现场开箱测绘补齐。"}
              </div>
            )}
            {asset.feishu_aliases && asset.feishu_aliases.length > 0 && (
              <p className="text-xs text-muted-foreground">
                现场简称 / 飞书别名：{asset.feishu_aliases.join("、")}
              </p>
            )}
          </div>

          <div className="flex items-center gap-3 rounded-lg border border-border bg-background/60 p-2.5">
            <QrCodeSvg value={permanentUrl} size={76} />
            <div className="text-[11px] text-muted-foreground">
              <div className="flex items-center gap-1 font-medium text-foreground">
                <ShieldCheck className="h-3.5 w-3.5 text-primary" />
                永久资产名片
              </div>
              <div className="mt-0.5 font-mono">{asset.asset_id}</div>
              <div className="mt-1">扫码直达本页</div>
            </div>
          </div>
        </div>
      </section>

      {/* 未登录门禁：仅展示公开基础名片 + 登录入口 */}
      {!auth.isAuthenticated ? (
        <div className="no-print py-2">
          {auth.checking ? (
            <div className="rounded-xl border border-border bg-card p-6 text-center text-xs text-muted-foreground">
              正在校验登录状态...
            </div>
          ) : (
            <LoginGate
              auth={auth}
              title="登录后查看内部工程详图与接线"
              description="当前为扫码公开基础名片；内部空间定位、控制柜端子接线、A4 保命卡与监控画面需内部账号登录后查看。"
            />
          )}
        </div>
      ) : (
        <>
          {/* 已登录工程详图标签页 */}
          <div className="no-print flex flex-wrap gap-2 border-b border-border pb-3">
            <button
              type="button"
              onClick={() => setTab("spatial")}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                tab === "spatial" ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground"
              }`}
            >
              <MapPin className="h-3.5 w-3.5" />
              空间坐标与位置
            </button>
            {panel && (
              <button
                type="button"
                onClick={() => setTab("cabinet")}
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                  tab === "cabinet" ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground"
                }`}
              >
                <Cable className="h-3.5 w-3.5" />
                控制柜导轨与接线 ({panel.panel_id})
              </button>
            )}
            <button
              type="button"
              onClick={() => setTab("print")}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                tab === "print" ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground"
              }`}
            >
              <QrCode className="h-3.5 w-3.5" />
              二维码贴纸与 A4 保命卡打印
            </button>
          </div>

          {tab === "spatial" && spatialObj && (
            <div className="no-print rounded-xl border border-border bg-card p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold">空间几何定位（来自 SSOT 空间模型）</h2>
                  <p className="text-xs text-muted-foreground">
                    对象 ID：<span className="font-mono">{spatialObj.object_id}</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate(`/plan-2d?asset=${encodeURIComponent(spatialObj.object_id)}`)}
                  className="rounded-lg bg-sky-500/20 px-3 py-1.5 text-xs font-medium text-sky-300 hover:bg-sky-500/30"
                >
                  在 2D 平面图中定位查看 →
                </button>
              </div>
              <dl className="grid gap-3 rounded-lg border border-border bg-background/60 p-4 text-xs sm:grid-cols-3">
                <div>
                  <dt className="text-muted-foreground">X（东西向）</dt>
                  <dd className="mt-0.5 font-mono text-sm">{spatialObj.pose.x_m ?? "-"} m</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Z（南北向）</dt>
                  <dd className="mt-0.5 font-mono text-sm">{spatialObj.pose.z_m ?? "-"} m</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Y（高度 / 朝向）</dt>
                  <dd className="mt-0.5 font-mono text-sm">
                    {spatialObj.pose.y_m ?? 0} m / {spatialObj.pose.yaw_deg ?? 0}°
                  </dd>
                </div>
                {(("surface" in spatialObj && spatialObj.surface) || asset.material) && (
                  <div>
                    <dt className="text-muted-foreground">设施材质</dt>
                    <dd className="mt-0.5 text-sm">
                      {asset.material ||
                        ("surface" in spatialObj && spatialObj.surface
                          ? SURFACE_LABELS[spatialObj.surface] || spatialObj.surface
                          : "-")}
                    </dd>
                  </div>
                )}
              </dl>
              {(() => {
                const eqs = getEquipmentsByLocation(asset.asset_id);
                return (
                  <div className="rounded-lg border border-border bg-background/40 p-3 text-xs">
                    <div className="font-semibold text-foreground">
                      挂靠动设备与易损配件台账 ({eqs.length})
                    </div>
                    {eqs.length === 0 ? (
                      <p className="mt-1 text-muted-foreground">
                        暂未录入电机/水泵等动设备数据，后续可在{" "}
                        <span className="font-mono">packages/schema/data/equipment_ledger_guangming_01.json</span>{" "}
                        中逐步补充型号、功率与购买时间。
                      </p>
                    ) : (
                      <div className="mt-2 space-y-2">
                        {eqs.map((eq) => (
                          <div key={eq.equipment_id} className="rounded border border-border bg-card p-2.5 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono font-bold text-sky-400">{eq.equipment_id}</span>
                              <span className="font-mono text-amber-300">
                                {eq.rated_power_kw != null ? `${eq.rated_power_kw} kW` : "功率：未知待确认"}
                              </span>
                            </div>
                            <div className="font-medium">
                              {eq.name_zh} · 型号：{eq.brand_model}
                            </div>
                            <div className="grid grid-cols-2 gap-1 text-[11px] text-muted-foreground sm:grid-cols-3">
                              <span>电压：{eq.voltage_v != null ? `${eq.voltage_v}V` : "未知待确认"}</span>
                              <span>
                                风量：{eq.rated_airflow_m3_min != null ? `${eq.rated_airflow_m3_min} m³/min` : "未知待确认"}
                              </span>
                              <span>
                                风压：{eq.rated_pressure_kpa != null ? `${eq.rated_pressure_kpa} kPa` : "未知待确认"}
                              </span>
                              <span>
                                购买：{eq.purchased_at_utc ? eq.purchased_at_utc.slice(0, 10) : "未知待确认"}
                              </span>
                              <span>
                                投运：{eq.commissioned_at_utc ? eq.commissioned_at_utc.slice(0, 10) : "未知待确认"}
                              </span>
                              <span>
                                关注周期：{eq.expected_life_months != null ? `${eq.expected_life_months} 个月` : "未知待确认"}
                              </span>
                            </div>
                            {eq.spare_parts.length > 0 && (
                              <div className="text-[11px] text-muted-foreground">
                                备件清单：{eq.spare_parts.join("、")}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}
              {spatialObj.pose.note && (
                <p className="rounded-lg border border-border bg-background/40 p-3 text-xs leading-relaxed text-muted-foreground">
                  实测备注：{spatialObj.pose.note}
                </p>
              )}
            </div>
          )}

          {tab === "cabinet" && panel && (
            <div className="no-print">
              <CabinetDetailView panelId={panel.panel_id} onNavigate={onNavigate} embedded />
            </div>
          )}

          {tab === "print" && (
            <div className="space-y-4">
              <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4">
                <div className="text-xs text-muted-foreground">
                  点击右侧按钮即可直接调用浏览器打印为 **A4 塑封保命卡**（建议贴于控制柜门内侧）及 **防水平板二维码铭牌**。
                </div>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-medium text-primary-foreground hover:opacity-90"
                >
                  <Printer className="h-4 w-4" />
                  打印 A4 保命卡 / 二维码贴纸
                </button>
              </div>

              {/* 打印专用排版区（打印时自动白底黑字，其余页面隐藏） */}
              <div className="print-sheet rounded-xl border border-border bg-white p-6 text-slate-900">
                <div className="flex items-start justify-between border-b-2 border-slate-900 pb-4">
                  <div>
                    <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      {assetRegistry.site_name} · 现场离线保命速查卡
                    </div>
                    <h2 className="mt-1 font-mono text-2xl font-black text-slate-950">{asset.asset_id}</h2>
                    <div className="text-base font-semibold text-slate-800">{asset.name_zh}</div>
                    {asset.panel_id && (
                      <div className="mt-1 font-mono text-xs text-slate-600">
                        电气盘柜主键: {asset.panel_id} · 位置: {panel?.physical_location}
                      </div>
                    )}
                  </div>
                  <div className="text-center">
                    <QrCodeSvg value={permanentUrl} size={96} className="border border-slate-300" />
                    <div className="mt-1 font-mono text-[10px] text-slate-600">扫码查完整数字图纸</div>
                  </div>
                </div>

                {panel ? (
                  <div className="mt-4 space-y-4">
                    <div>
                      <h3 className="mb-2 text-sm font-bold">一、核心元件与断路器清单（断电/跳闸速查）</h3>
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-400 bg-slate-100">
                            <th className="border border-slate-300 px-2 py-1">代号</th>
                            <th className="border border-slate-300 px-2 py-1">名称</th>
                            <th className="border border-slate-300 px-2 py-1">规格型号</th>
                          </tr>
                        </thead>
                        <tbody>
                          {panel.din_rails.flatMap((rail) =>
                            rail.items.map((it) => (
                              <tr key={it.component_ref}>
                                <td className="border border-slate-300 px-2 py-1 font-mono font-bold">
                                  {it.component_ref}
                                </td>
                                <td className="border border-slate-300 px-2 py-1">{it.name}</td>
                                <td className="border border-slate-300 px-2 py-1 font-mono">{it.model}</td>
                              </tr>
                            )),
                          )}
                        </tbody>
                      </table>
                    </div>

                    {panel.wiring_connections.length > 0 && (
                      <div>
                        <h3 className="mb-2 text-sm font-bold">二、关键线号与端口对照</h3>
                        <table className="w-full border-collapse text-left text-xs">
                          <thead>
                            <tr className="border-b border-slate-400 bg-slate-100">
                              <th className="border border-slate-300 px-2 py-1">线号</th>
                              <th className="border border-slate-300 px-2 py-1">起点</th>
                              <th className="border border-slate-300 px-2 py-1">终点</th>
                              <th className="border border-slate-300 px-2 py-1">线规</th>
                            </tr>
                          </thead>
                          <tbody>
                            {panel.wiring_connections.map((w) => (
                              <tr key={w.cable_tag}>
                                <td className="border border-slate-300 px-2 py-1 font-mono font-bold">
                                  {w.cable_tag}
                                </td>
                                <td className="border border-slate-300 px-2 py-1 font-mono">
                                  {w.from.cabinet_or_zone}:{w.from.component_ref} ({w.from.terminal_or_port})
                                </td>
                                <td className="border border-slate-300 px-2 py-1 font-mono">
                                  {w.to.cabinet_or_zone}:{w.to.component_ref} ({w.to.terminal_or_port})
                                </td>
                                <td className="border border-slate-300 px-2 py-1 font-mono">
                                  {w.wire_spec || w.cable_type}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="mt-4 space-y-2 text-xs">
                    <p>
                      <strong>空间坐标：</strong>X={spatialObj?.pose.x_m ?? "-"}m, Z={spatialObj?.pose.z_m ?? "-"}m
                    </p>
                    {asset.feishu_aliases?.length && (
                      <p>
                        <strong>现场简称：</strong>{asset.feishu_aliases.join("、")}
                      </p>
                    )}
                    {spatialObj?.pose.note && (
                      <p>
                        <strong>实测备注：</strong>{spatialObj.pose.note}
                      </p>
                    )}
                  </div>
                )}

                <div className="mt-6 border-t border-slate-300 pt-2 text-[10px] text-slate-500">
                  来源：@aquaponics/schema SSOT · 校准时间 {assetRegistry.calibrated_at_utc} · 严禁手工涂改，变更后请重新打印本卡
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
