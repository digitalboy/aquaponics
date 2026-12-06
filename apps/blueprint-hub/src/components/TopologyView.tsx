import { Badge, Card, CardContent, CardHeader, CardTitle } from "@aquaponics/ui";
import { Cpu, Network, Radio, Video, Zap } from "lucide-react";
import { useState } from "react";
import { panelsById, weakTopology } from "../lib/ssot";

interface TopologyViewProps {
  onNavigate: (path: string) => void;
}

interface HoverCardData {
  x: number;
  y: number;
  title: string;
  badge: string;
  items: { label: string; value: string }[];
}

export function TopologyView({ onNavigate }: TopologyViewProps) {
  const [tab, setTab] = useState<"weak" | "power">("weak");
  const [hover, setHover] = useState<HoverCardData | null>(null);

  const showTip = (e: React.MouseEvent, data: Omit<HoverCardData, "x" | "y">) => {
    setHover({ ...data, x: e.clientX, y: e.clientY });
  };

  const { central_cabinet, trough_channel, edge_cabinets, camera_cluster, access_control } = weakTopology;
  const gatewayDev = central_cabinet.devices.find((d) => d.role === "gateway");
  const wifiDev = central_cabinet.devices.find((d) => d.role === "wifi_ap");
  const nvrDev = central_cabinet.devices.find((d) => d.role === "nvr");
  const ipcDev = central_cabinet.devices.find((d) => d.role === "edge_ipc");
  const plcDev = central_cabinet.devices.find((d) => d.role === "plc");
  const hubDev = central_cabinet.devices.find((d) => d.role === "rs485_hub");

  // 底部 5 列卡片 X 中心坐标 (宽 256，间距 34，画布总宽 1460)
  const colCenters = [152, 442, 732, 1022, 1312];
  // 交换机底部 5 个独立出线口 X 坐标（互不重叠，对应下方的 5 组独立网线）
  const switchOutX = [500, 565, 630, 695, 760];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-semibold tracking-tight">全厂网络与电气拓扑图</h1>
          <p className="text-xs text-muted-foreground">
            {weakTopology.phase_note}
          </p>
        </div>

        <div className="flex items-center gap-1.5 rounded-lg border border-border bg-card p-1 text-xs">
          <button
            type="button"
            onClick={() => setTab("weak")}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition ${
              tab === "weak" ? "bg-sky-500/20 text-sky-300" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Network className="h-3.5 w-3.5" />
            一期 · 全厂弱电拓扑图
          </button>
          <button
            type="button"
            onClick={() => setTab("power")}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition ${
              tab === "power" ? "bg-amber-500/20 text-amber-300" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Zap className="h-3.5 w-3.5" />
            二期 · 全厂强电拓扑 (预留)
          </button>
        </div>
      </div>

      {tab === "weak" ? (
        <>
          <Card className="overflow-hidden border-slate-800 bg-slate-950/90">
            <CardContent className="p-2 sm:p-4">
              <div className="w-full overflow-x-auto">
                <svg
                  viewBox="0 0 1460 950"
                  className="mx-auto h-auto min-w-[1100px] w-full select-none"
                  role="img"
                  aria-label="第一期全厂弱电网络与控制拓扑图"
                >
                  <defs>
                    <pattern id="topo-grid" width="24" height="24" patternUnits="userSpaceOnUse">
                      <path d="M 24 0 L 0 0 0 24" fill="none" stroke="rgba(51, 65, 85, 0.25)" strokeWidth="0.7" />
                    </pattern>
                  </defs>
                  <rect width="1460" height="950" fill="url(#topo-grid)" rx="8" />

                  {/* ================= 箱 1：AP-CTRL 中央主控制柜 (Y: 20 ~ 335) ================= */}
                  <rect
                    x="24"
                    y="20"
                    width="1412"
                    height="315"
                    rx="12"
                    fill="rgba(15, 23, 42, 0.72)"
                    stroke="#ec4899"
                    strokeWidth="2"
                    strokeDasharray="6 4"
                  />
                  <g
                    className="cursor-pointer"
                    onClick={() => onNavigate(`/cabinets/${central_cabinet.panel_id}`)}
                    onMouseEnter={(e) =>
                      showTip(e, {
                        title: `${central_cabinet.panel_id} · ${central_cabinet.name} (第 1 座)`,
                        badge: "一期主控中枢",
                        items: [
                          { label: "位置", value: central_cabinet.location },
                          { label: "供电", value: central_cabinet.power_supply },
                          { label: "操作", value: "点击查看控制柜内部导轨与接线表" },
                        ],
                      })
                    }
                    onMouseLeave={() => setHover(null)}
                  >
                    <rect x="44" y="34" width="365" height="28" rx="6" fill="rgba(236, 72, 153, 0.18)" stroke="#f472b6" />
                    <text x="58" y="53" fill="#fbcfe8" fontSize="13" fontWeight="bold">
                      箱 1：{central_cabinet.panel_id} {central_cabinet.name} (点击查看柜内)
                    </text>
                  </g>

                  {/* 左侧：光猫 + 4G 路由器 */}
                  {gatewayDev && (
                    <g
                      className="cursor-pointer"
                      onMouseEnter={(e) =>
                        showTip(e, {
                          title: `${gatewayDev.name} (${gatewayDev.component_ref})`,
                          badge: gatewayDev.port_or_link,
                          items: [
                            { label: "型号", value: gatewayDev.model },
                            { label: "IP 地址", value: gatewayDev.ip_address || "-" },
                            { label: "说明", value: gatewayDev.note },
                          ],
                        })
                      }
                      onMouseLeave={() => setHover(null)}
                    >
                      <rect x="64" y="88" width="250" height="72" rx="8" fill="#0f172a" stroke="#38bdf8" strokeWidth="1.5" />
                      <text x="189" y="112" fill="#7dd3fc" fontSize="12.5" fontWeight="bold" textAnchor="middle">
                        {gatewayDev.name} ({gatewayDev.component_ref})
                      </text>
                      <text x="189" y="132" fill="#cbd5e1" fontSize="11" textAnchor="middle">
                        {gatewayDev.model} · {gatewayDev.ip_address}
                      </text>
                      <text x="189" y="150" fill="#94a3b8" fontSize="10.5" textAnchor="middle">
                        {gatewayDev.port_or_link} · 宽带主网关
                      </text>
                    </g>
                  )}

                  {wifiDev && (
                    <g
                      className="cursor-pointer"
                      onMouseEnter={(e) =>
                        showTip(e, {
                          title: `${wifiDev.name} (${wifiDev.component_ref})`,
                          badge: wifiDev.port_or_link,
                          items: [
                            { label: "型号", value: wifiDev.model },
                            { label: "IP 地址", value: wifiDev.ip_address || "-" },
                            { label: "说明", value: wifiDev.note },
                          ],
                        })
                      }
                      onMouseLeave={() => setHover(null)}
                    >
                      <rect x="64" y="182" width="250" height="72" rx="8" fill="#0f172a" stroke="#38bdf8" strokeWidth="1.5" />
                      <text x="189" y="206" fill="#7dd3fc" fontSize="12.5" fontWeight="bold" textAnchor="middle">
                        {wifiDev.name} ({wifiDev.component_ref})
                      </text>
                      <text x="189" y="226" fill="#cbd5e1" fontSize="11" textAnchor="middle">
                        {wifiDev.model} · {wifiDev.ip_address}
                      </text>
                      <text x="189" y="244" fill="#94a3b8" fontSize="10.5" textAnchor="middle">
                        {wifiDev.port_or_link} · 无线 AP 覆盖
                      </text>
                    </g>
                  )}

                  {/* 独立跳线：光猫 & 4G路由 -> 交换机 */}
                  <path d="M 314 124 H 380 V 150 H 435" fill="none" stroke="#38bdf8" strokeWidth="2" />
                  <path d="M 314 218 H 380 V 188 H 435" fill="none" stroke="#38bdf8" strokeWidth="2" />

                  {/* 中部：核心交换机 GPS424 V3 */}
                  <g
                    className="cursor-pointer"
                    onClick={() => onNavigate(`/cabinets/${central_cabinet.panel_id}`)}
                    onMouseEnter={(e) =>
                      showTip(e, {
                        title: `核心 PoE+ 交换机 (${central_cabinet.switch.component_ref})`,
                        badge: `${central_cabinet.switch.poe_budget_w}W`,
                        items: [
                          { label: "型号", value: central_cabinet.switch.model },
                          { label: "拨码状态", value: central_cabinet.switch.dip_mode },
                          { label: "说明", value: central_cabinet.switch.summary },
                        ],
                      })
                    }
                    onMouseLeave={() => setHover(null)}
                  >
                    <rect x="435" y="108" width="445" height="122" rx="10" fill="#172554" stroke="#60a5fa" strokeWidth="2.4" />
                    <text x="657" y="138" fill="#ffffff" fontSize="14.5" fontWeight="bold" textAnchor="middle">
                      深桑科 GPS424 V3 · 24口全千兆 PoE+ 交换机 ({central_cabinet.switch.component_ref})
                    </text>
                    <text x="657" y="162" fill="#bfdbfe" fontSize="11.5" textAnchor="middle">
                      整机 PoE 预算 {central_cabinet.switch.poe_budget_w}W · {central_cabinet.switch.dip_mode}
                    </text>
                    <text x="657" y="186" fill="#93c5fd" fontSize="11" textAnchor="middle">
                      柜内跳线：Port 01 PLC · Port 02 工控机 · Port 03 光猫 · Port 04 路由 · Uplink G1 NVR
                    </text>
                    <text x="657" y="212" fill="#fde047" fontSize="11" fontWeight="bold" textAnchor="middle">
                      ▼ 底部共引出 {trough_channel.total_independent_cables} 根独立屏蔽网线进入地面 PVC 线槽（各端直连，绝不串联）
                    </text>
                  </g>

                  {/* 右侧：NVR / N100 / Easy320 PLC + 485 Hub */}
                  <path d="M 880 132 H 970 V 74 H 1040" fill="none" stroke="#a855f7" strokeWidth="2" />
                  <path d="M 880 166 H 1040" fill="none" stroke="#34d399" strokeWidth="2" />
                  <path d="M 880 202 H 970 V 226 H 1040" fill="none" stroke="#f59e0b" strokeWidth="2" />

                  {nvrDev && (
                    <g
                      className="cursor-pointer"
                      onMouseEnter={(e) =>
                        showTip(e, {
                          title: `${nvrDev.name} (${nvrDev.component_ref})`,
                          badge: nvrDev.port_or_link,
                          items: [
                            { label: "型号", value: nvrDev.model },
                            { label: "IP 地址", value: nvrDev.ip_address || "-" },
                            { label: "说明", value: nvrDev.note },
                          ],
                        })
                      }
                      onMouseLeave={() => setHover(null)}
                    >
                      <rect x="1040" y="42" width="350" height="58" rx="8" fill="#1e1b4b" stroke="#a855f7" strokeWidth="1.5" />
                      <text x="1215" y="66" fill="#e9d5ff" fontSize="12.5" fontWeight="bold" textAnchor="middle">
                        {nvrDev.name} ({nvrDev.component_ref})
                      </text>
                      <text x="1215" y="86" fill="#c4b5fd" fontSize="11" textAnchor="middle">
                        {nvrDev.port_or_link} · {nvrDev.ip_address} · {nvrDev.model}
                      </text>
                    </g>
                  )}

                  {ipcDev && (
                    <g
                      className="cursor-pointer"
                      onMouseEnter={(e) =>
                        showTip(e, {
                          title: `${ipcDev.name} (${ipcDev.component_ref})`,
                          badge: ipcDev.port_or_link,
                          items: [
                            { label: "型号", value: ipcDev.model },
                            { label: "IP 地址", value: ipcDev.ip_address || "-" },
                            { label: "说明", value: ipcDev.note },
                          ],
                        })
                      }
                      onMouseLeave={() => setHover(null)}
                    >
                      <rect x="1040" y="116" width="350" height="58" rx="8" fill="#064e3b" stroke="#34d399" strokeWidth="1.5" />
                      <text x="1215" y="140" fill="#a7f3d0" fontSize="12.5" fontWeight="bold" textAnchor="middle">
                        {ipcDev.name} ({ipcDev.component_ref})
                      </text>
                      <text x="1215" y="160" fill="#6ee7b7" fontSize="11" textAnchor="middle">
                        {ipcDev.port_or_link} · {ipcDev.ip_address}
                      </text>
                    </g>
                  )}

                  {plcDev && (
                    <g
                      className="cursor-pointer"
                      onMouseEnter={(e) =>
                        showTip(e, {
                          title: `${plcDev.name} (${plcDev.component_ref})`,
                          badge: plcDev.port_or_link,
                          items: [
                            { label: "型号", value: plcDev.model },
                            { label: "IP 地址", value: plcDev.ip_address || "-" },
                            { label: "说明", value: plcDev.note },
                          ],
                        })
                      }
                      onMouseLeave={() => setHover(null)}
                    >
                      <rect x="1040" y="190" width="350" height="58" rx="8" fill="#451a03" stroke="#f59e0b" strokeWidth="1.5" />
                      <text x="1215" y="214" fill="#fde68a" fontSize="12.5" fontWeight="bold" textAnchor="middle">
                        {plcDev.name} ({plcDev.component_ref})
                      </text>
                      <text x="1215" y="234" fill="#fcd34d" fontSize="11" textAnchor="middle">
                        {plcDev.port_or_link} · {plcDev.ip_address} · {plcDev.model}
                      </text>
                    </g>
                  )}

                  {hubDev && (
                    <g
                      className="cursor-pointer"
                      onMouseEnter={(e) =>
                        showTip(e, {
                          title: `${hubDev.name} (${hubDev.component_ref})`,
                          badge: hubDev.port_or_link,
                          items: [
                            { label: "型号", value: hubDev.model },
                            { label: "说明", value: hubDev.note },
                          ],
                        })
                      }
                      onMouseLeave={() => setHover(null)}
                    >
                      <line x1="1215" y1="248" x2="1215" y2="266" stroke="#f59e0b" strokeWidth="1.8" />
                      <rect x="1040" y="266" width="350" height="52" rx="8" fill="#1e293b" stroke="#fbbf24" strokeWidth="1.3" />
                      <text x="1215" y="288" fill="#fde68a" fontSize="12" fontWeight="bold" textAnchor="middle">
                        {hubDev.name} ({hubDev.component_ref})
                      </text>
                      <text x="1215" y="306" fill="#94a3b8" fontSize="10.5" textAnchor="middle">
                        {hubDev.model} · {hubDev.note}
                      </text>
                    </g>
                  )}

                  {/* ================= 地面 10×6cm PVC 线槽共槽通道 (Y: 382 ~ 462) ================= */}
                  <rect
                    x="54"
                    y="386"
                    width="1352"
                    height="72"
                    rx="10"
                    fill="rgba(234, 179, 8, 0.08)"
                    stroke="#eab308"
                    strokeWidth="1.6"
                    strokeDasharray="8 5"
                  />
                  <rect x="70" y="374" width="445" height="24" rx="12" fill="#0f172a" stroke="#eab308" strokeWidth="1.2" />
                  <text x="292" y="390" fill="#fde047" fontSize="11" fontWeight="bold" textAnchor="middle">
                    {trough_channel.spec}
                  </text>
                  <text x="1390" y="406" fill="#94a3b8" fontSize="10.5" textAnchor="end">
                    {trough_channel.shielding_rule}
                  </text>

                  {/* ================= 5 组独立物理走线（各端直连交换机，绝不合并分叉） ================= */}
                  {/* 线 1：Port 21 -> AP-EDGE-01 (单根 Cat6 屏蔽线) */}
                  <path
                    d={`M ${switchOutX[0]} 230 V 412 H ${colCenters[0]} V 536`}
                    fill="none"
                    stroke="#10b981"
                    strokeWidth="2.2"
                  />
                  <rect x={colCenters[0] - 88} y="484" width="176" height="24" rx="5" fill="#064e3b" stroke="#10b981" strokeWidth="0.9" />
                  <text x={colCenters[0]} y="500" fill="#a7f3d0" fontSize="10.5" fontWeight="bold" textAnchor="middle">
                    1根 Cat6 · {edge_cabinets[0].switch_port} · {edge_cabinets[0].distance_m}m
                  </text>

                  {/* 线 2：Port 22 -> AP-EDGE-02 (单根 Cat6 屏蔽线) */}
                  <path
                    d={`M ${switchOutX[1]} 230 V 426 H ${colCenters[1]} V 536`}
                    fill="none"
                    stroke="#10b981"
                    strokeWidth="2.2"
                  />
                  <rect x={colCenters[1] - 88} y="484" width="176" height="24" rx="5" fill="#064e3b" stroke="#10b981" strokeWidth="0.9" />
                  <text x={colCenters[1]} y="500" fill="#a7f3d0" fontSize="10.5" fontWeight="bold" textAnchor="middle">
                    1根 Cat6 · {edge_cabinets[1].switch_port} · {edge_cabinets[1].distance_m}m
                  </text>

                  {/* 线 3：Port 19 -> AP-EDGE-03 (单根 Cat6 屏蔽线) */}
                  <path
                    d={`M ${switchOutX[2]} 230 V 440 H ${colCenters[2]} V 536`}
                    fill="none"
                    stroke="#06b6d4"
                    strokeWidth="2.2"
                  />
                  <rect x={colCenters[2] - 88} y="484" width="176" height="24" rx="5" fill="#164e63" stroke="#06b6d4" strokeWidth="0.9" />
                  <text x={colCenters[2]} y="500" fill="#a5f3fc" fontSize="10.5" fontWeight="bold" textAnchor="middle">
                    1根 Cat6 · {edge_cabinets[2].switch_port} · {edge_cabinets[2].distance_m}m
                  </text>

                  {/* 线束 4：10 根独立 Cat5e 网线束 -> 监控摄像机群（用 3 条平行线束表达多根独立网线） */}
                  {[-6, 0, 6].map((offset) => (
                    <path
                      key={offset}
                      d={`M ${switchOutX[3] + offset} 230 V ${448 + offset * 0.7} H ${colCenters[3] + offset} V 536`}
                      fill="none"
                      stroke="#facc15"
                      strokeWidth="1.6"
                      opacity={offset === 0 ? 1 : 0.7}
                    />
                  ))}
                  <rect x={colCenters[3] - 114} y="484" width="228" height="24" rx="5" fill="#422006" stroke="#eab308" strokeWidth="0.9" />
                  <text x={colCenters[3]} y="500" fill="#fef08a" fontSize="10.5" fontWeight="bold" textAnchor="middle">
                    {camera_cluster.total_planned_cables}根独立 Cat5e · Port 05~15,17,20,24
                  </text>

                  {/* 线 5：Port 18 -> 正门 PoE 电磁门禁 (单根 Cat5e 屏蔽线) */}
                  <path
                    d={`M ${switchOutX[4]} 230 V 422 H ${colCenters[4]} V 536`}
                    fill="none"
                    stroke="#f472b6"
                    strokeWidth="2.2"
                  />
                  <rect x={colCenters[4] - 88} y="484" width="176" height="24" rx="5" fill="#500724" stroke="#f472b6" strokeWidth="0.9" />
                  <text x={colCenters[4]} y="500" fill="#fbcfe8" fontSize="10.5" fontWeight="bold" textAnchor="middle">
                    1根 Cat5e · {access_control.switch_port} · {access_control.distance_m}m
                  </text>

                  {/* ================= 底部 5 列：3 座边缘控制箱 + 监控群 + 门禁 (Y: 536 ~ 920) ================= */}
                  {edge_cabinets.map((box, idx) => {
                    const cx = colCenters[idx];
                    const bx = cx - 128;
                    const isWater = box.zone_role === "water_quality";
                    const borderColor = isWater ? "#10b981" : "#06b6d4";
                    const titleBg = isWater ? "rgba(16, 185, 129, 0.18)" : "rgba(6, 182, 212, 0.18)";
                    const titleFill = isWater ? "#6ee7b7" : "#67e8f9";
                    const hasDetail = Boolean(panelsById[box.panel_id]);

                    return (
                      <g
                        key={box.panel_id}
                        className={hasDetail ? "cursor-pointer" : undefined}
                        onClick={() => {
                          if (hasDetail) onNavigate(`/cabinets/${box.panel_id}`);
                        }}
                        onMouseEnter={(e) =>
                          showTip(e, {
                            title: `${box.panel_id} · ${box.name} (第 ${box.box_index} 座)`,
                            badge: box.switch_port,
                            items: [
                              { label: "位置", value: `${box.location} (距主柜 ${box.distance_m}m)` },
                              { label: "IP / 端口", value: `${box.ip_address}:${box.tcp_port}` },
                              { label: "供电", value: box.power_supply },
                              { label: "控制器", value: `${box.splitter_model} + ${box.controller_model}` },
                            ],
                          })
                        }
                        onMouseLeave={() => setHover(null)}
                      >
                        <rect
                          x={bx}
                          y="536"
                          width="256"
                          height="384"
                          rx="10"
                          fill="rgba(15, 23, 42, 0.9)"
                          stroke={borderColor}
                          strokeWidth="2"
                        />
                        <rect x={bx} y="536" width="256" height="44" rx="10" fill={titleBg} />
                        <text x={cx} y="556" fill={titleFill} fontSize="13" fontWeight="bold" textAnchor="middle">
                          箱 {box.box_index}：{box.panel_id}
                        </text>
                        <text x={cx} y="572" fill="#cbd5e1" fontSize="10.5" textAnchor="middle">
                          {box.name}
                        </text>

                        <rect x={bx + 14} y="592" width="228" height="66" rx="6" fill="#0f172a" stroke="#475569" />
                        <text x={cx} y="611" fill="#f8fafc" fontSize="11.5" fontWeight="bold" textAnchor="middle">
                          {box.splitter_model} (PoE+ 转 24V)
                        </text>
                        <text x={cx} y="630" fill="#93c5fd" fontSize="11" textAnchor="middle">
                          卓岚 ZLAN6808-3 · {box.ip_address}:{box.tcp_port}
                        </text>
                        <text x={cx} y="647" fill="#94a3b8" fontSize="10" textAnchor="middle">
                          {box.power_supply}
                        </text>

                        <line x1={cx} y1="658" x2={cx} y2="678" stroke={borderColor} strokeWidth="1.6" />
                        <text x={cx} y="692" fill="#94a3b8" fontSize="10.5" textAnchor="middle">
                          ▼ 485-4G 接传感器 (9600-8-N-1)
                        </text>

                        {box.sensors.map((s, sIdx) => {
                          const sy = 702 + sIdx * 52;
                          return (
                            <g key={s.slave_id}>
                              <rect x={bx + 14} y={sy} width="228" height="44" rx="6" fill="#1e293b" stroke="#334155" />
                              <text x={bx + 24} y={sy + 19} fill={titleFill} fontSize="11" fontWeight="bold">
                                站号 0{s.slave_id} · {s.name}
                              </text>
                              <text x={bx + 24} y={sy + 35} fill="#cbd5e1" fontSize="10">
                                {s.spec}
                              </text>
                            </g>
                          );
                        })}
                      </g>
                    );
                  })}

                  {/* 第 4 列：海康 400万 PoE 枪机群 */}
                  {(() => {
                    const cx = colCenters[3];
                    const bx = cx - 128;
                    return (
                      <g
                        className="cursor-pointer"
                        onMouseEnter={(e) =>
                          showTip(e, {
                            title: camera_cluster.name,
                            badge: `${camera_cluster.online_count} 台已在线`,
                            items: [
                              { label: "实测型号", value: camera_cluster.model },
                              { label: "拉线根数", value: `规划 ${camera_cluster.total_planned_cables} 根独立 Cat5e STP` },
                              { label: "交换机端口", value: camera_cluster.ports_summary },
                            ],
                          })
                        }
                        onMouseLeave={() => setHover(null)}
                      >
                        <rect x={bx} y="536" width="256" height="384" rx="10" fill="rgba(15, 23, 42, 0.9)" stroke="#eab308" strokeWidth="2" />
                        <rect x={bx} y="536" width="256" height="44" rx="10" fill="rgba(234, 179, 8, 0.16)" />
                        <text x={cx} y="556" fill="#fde047" fontSize="13" fontWeight="bold" textAnchor="middle">
                          {camera_cluster.name}
                        </text>
                        <text x={cx} y="572" fill="#cbd5e1" fontSize="10" textAnchor="middle">
                          {camera_cluster.model}
                        </text>

                        <rect x={bx + 14} y="592" width="228" height="122" rx="6" fill="#1e293b" stroke="#ca8a04" />
                        <text x={bx + 24} y="612" fill="#fef08a" fontSize="11" fontWeight="bold">
                          已上线 {camera_cluster.online_count} 台 (实测在线)
                        </text>
                        {camera_cluster.online_devices.map((cam, cIdx) => (
                          <text key={cam.ip} x={bx + 24} y={630 + cIdx * 15} fill="#e2e8f0" fontSize="9.8">
                            • {cam.ip} ({cam.port_note})
                          </text>
                        ))}

                        <rect x={bx + 14} y="726" width="228" height="74" rx="6" fill="#0f172a" stroke="#475569" />
                        <text x={bx + 24} y="746" fill="#cbd5e1" fontSize="11" fontWeight="bold">
                          规划扩展与级联口
                        </text>
                        <text x={bx + 24} y="766" fill="#94a3b8" fontSize="9.8">
                          • Port 05~15, 17：后门/鱼池/菜池/检验室
                        </text>
                        <text x={bx + 24} y="784" fill="#94a3b8" fontSize="9.8">
                          • Port 16：可选分支交换机 · Uplink G2：包装区
                        </text>

                        <rect x={bx + 14} y="812" width="228" height="94" rx="6" fill="#0f172a" stroke="#334155" />
                        <text x={bx + 24} y="832" fill="#93c5fd" fontSize="10.5" fontWeight="bold">
                          走线与双码流
                        </text>
                        {camera_cluster.dual_stream_note.map((line, lIdx) => (
                          <text key={lIdx} x={bx + 24} y={850 + lIdx * 17} fill="#cbd5e1" fontSize="9.8">
                            • {line}
                          </text>
                        ))}
                      </g>
                    );
                  })()}

                  {/* 第 5 列：正门 PoE 电磁门禁 + 一期运行边界 */}
                  {(() => {
                    const cx = colCenters[4];
                    const bx = cx - 128;
                    return (
                      <g>
                        <g
                          className="cursor-pointer"
                          onMouseEnter={(e) =>
                            showTip(e, {
                              title: `${access_control.name} (${access_control.id})`,
                              badge: access_control.switch_port,
                              items: [
                                { label: "IP 地址", value: access_control.ip_address },
                                { label: "距离", value: `距主柜 ${access_control.distance_m}m` },
                                { label: "供电", value: access_control.power_supply },
                              ],
                            })
                          }
                          onMouseLeave={() => setHover(null)}
                        >
                          <rect x={bx} y="536" width="256" height="196" rx="10" fill="rgba(15, 23, 42, 0.9)" stroke="#f472b6" strokeWidth="2" />
                          <rect x={bx} y="536" width="256" height="44" rx="10" fill="rgba(244, 114, 182, 0.16)" />
                          <text x={cx} y="556" fill="#fbcfe8" fontSize="12.5" fontWeight="bold" textAnchor="middle">
                            {access_control.name}
                          </text>
                          <text x={cx} y="572" fill="#cbd5e1" fontSize="10.5" textAnchor="middle">
                            {access_control.id} · {access_control.ip_address}
                          </text>
                          {access_control.notes.map((n, nIdx) => (
                            <text key={nIdx} x={bx + 18} y={608 + nIdx * 24} fill="#e2e8f0" fontSize="10.5">
                              • {n}
                            </text>
                          ))}
                          <text x={bx + 18} y="688" fill="#94a3b8" fontSize="10">
                            供电：{access_control.power_supply}
                          </text>
                        </g>

                        <rect x={bx} y="752" width="256" height="168" rx="10" fill="rgba(30, 41, 59, 0.7)" stroke="#334155" />
                        <text x={bx + 18} y="778" fill="#f8fafc" fontSize="12" fontWeight="bold">
                          一期弱电施工纪律
                        </text>
                        <text x={bx + 18} y="802" fill="#cbd5e1" fontSize="10.5">
                          • 仅传数据与 PoE，不控强电水泵
                        </text>
                        <text x={bx + 18} y="824" fill="#cbd5e1" fontSize="10.5">
                          • 3 座边缘箱免拉 220V 强电线
                        </text>
                        <text x={bx + 18} y="846" fill="#cbd5e1" fontSize="10.5">
                          • 14 根独立网线共槽穿 PVC 线槽
                        </text>
                        <text x={bx + 18} y="868" fill="#cbd5e1" fontSize="10.5">
                          • 继电器干触点悬空留作二期
                        </text>
                        <text x={bx + 18} y="892" fill="#93c5fd" fontSize="10">
                          • 悬停看参数，点击控制箱进详情
                        </text>
                      </g>
                    );
                  })()}
                </svg>
              </div>
            </CardContent>
          </Card>

          {/* 4 座控制箱速查汇总卡片 */}
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
            <Card
              className="cursor-pointer border-pink-500/40 transition hover:border-pink-400"
              onClick={() => onNavigate(`/cabinets/${central_cabinet.panel_id}`)}
            >
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center justify-between text-sm">
                  <span className="flex items-center gap-1.5">
                    <Cpu className="h-4 w-4 text-pink-400" />
                    {central_cabinet.panel_id}
                  </span>
                  <Badge variant="outline" className="border-pink-500/40 text-pink-300">
                    第 1 座 · 主控
                  </Badge>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-1 text-xs text-muted-foreground">
                <div className="font-medium text-foreground">{central_cabinet.name}</div>
                <div>交换机 / NVR / N100 / Easy320 / 485Hub</div>
                <div className="text-[11px] text-pink-300">点击进入盘内导轨与接线表 →</div>
              </CardContent>
            </Card>

            {edge_cabinets.map((box) => (
              <Card
                key={box.panel_id}
                className={`border-emerald-500/30 ${
                  panelsById[box.panel_id] ? "cursor-pointer transition hover:border-emerald-400" : ""
                }`}
                onClick={() => {
                  if (panelsById[box.panel_id]) onNavigate(`/cabinets/${box.panel_id}`);
                }}
              >
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center justify-between text-sm">
                    <span className="flex items-center gap-1.5">
                      {box.zone_role === "water_quality" ? (
                        <Radio className="h-4 w-4 text-emerald-400" />
                      ) : (
                        <Video className="h-4 w-4 text-cyan-400" />
                      )}
                      {box.panel_id}
                    </span>
                    <Badge variant="outline" className="border-emerald-500/40 text-emerald-300">
                      第 {box.box_index} 座 · {box.switch_port}
                    </Badge>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-1 text-xs text-muted-foreground">
                  <div className="font-medium text-foreground">{box.name}</div>
                  <div>
                    {box.ip_address}:{box.tcp_port} · {box.sensors.length} 支传感器
                  </div>
                  <div className="text-[11px] text-emerald-300">
                    {panelsById[box.panel_id] ? "点击进入控制箱详情 →" : "与 AP-EDGE-01 同型配置"}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </>
      ) : (
        <Card className="border-amber-500/30 bg-card/80">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Zap className="h-5 w-5 text-amber-400" />
              第二期 · 全厂强电动力拓扑图（建设预留）
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm text-muted-foreground">
            <p>
              第一期工程聚焦传感器数据采集与视频监控，**主控制柜及 3 座边缘控制箱均未接入 380V/220V 强电水泵或风机负载**，所有控制继电器触点均处于无源悬空就绪状态。
            </p>
            <div className="rounded-lg border border-border bg-background/60 p-3 text-xs space-y-1.5">
              <div className="font-semibold text-foreground">第二期强电规划接入范围：</div>
              <div>1. 全厂总配电柜（AP-MAIN）及水产动力箱（水循环泵、罗茨鼓风机、微滤机）</div>
              <div>2. 8 米主立柱环流风机强电回路（由边缘控制箱 ZLAN6808-3 无源干触点联动启停）</div>
              <div>3. 大棚旧有电表控制柜能耗监测改造（威胜 DTSD342-P5 三相电表 + 开口 CT，经 485 拉回主柜集线器）</div>
              <div>4. 中央控制柜外置 1kVA 在线式 UPS（山特 C1K）断电续航接入</div>
            </div>
          </CardContent>
        </Card>
      )}

      {hover && (
        <div
          className="pointer-events-none fixed z-50 w-72 rounded-lg border border-sky-500/50 bg-slate-950/95 p-3 text-xs shadow-2xl"
          style={{
            left: Math.min(window.innerWidth - 300, hover.x + 14),
            top: Math.min(window.innerHeight - 180, hover.y + 14),
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-sky-300">{hover.title}</span>
            <span className="shrink-0 rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-medium text-sky-200">
              {hover.badge}
            </span>
          </div>
          <div className="mt-2 space-y-1 border-t border-slate-800 pt-2">
            {hover.items.map((item) => (
              <div key={item.label} className="flex justify-between gap-2 text-[11px]">
                <span className="text-slate-400">{item.label}</span>
                <span className="text-right text-slate-200">{item.value}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
