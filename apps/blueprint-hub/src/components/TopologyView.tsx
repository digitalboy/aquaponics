import { Badge, Card, CardContent, CardHeader, CardTitle } from "@aquaponics/ui";
import { Cpu, Network, Radio, Video, Zap } from "lucide-react";
import { useState } from "react";
import { panelsById } from "../lib/ssot";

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

const EDGE_BOXES = [
  {
    id: "AP-EDGE-01",
    name: "进水调理池边缘控制箱",
    location: "进鱼池前调理池旁 (距主柜约 40m)",
    port: "Port 21",
    cable: "Cat6 屏蔽网线 (仅主柜端接屏蔽)",
    ip: "192.168.1.11:502",
    power: "PoE+ (802.3at) 转 24V · ~10W",
    controller: "企鸥 PS2403BG + 卓岚 ZLAN6808-3",
    sensors: [
      { id: "站号 02", name: "一体式 pH 探头", spec: "0~14 pH + 水温" },
      { id: "站号 03", name: "宽量程 EC 探头", spec: "1~10000 μS/cm" },
      { id: "站号 04", name: "荧光法溶氧 DO", spec: "0~20 mg/L" },
      { id: "站号 05", name: "在线氨氮三合一", spec: "TAN / pH / 水温" },
    ],
  },
  {
    id: "AP-EDGE-02",
    name: "出水调理池边缘控制箱",
    location: "鱼池出水调理池旁 (距主柜约 20m)",
    port: "Port 22",
    cable: "Cat6 屏蔽网线 (仅主柜端接屏蔽)",
    ip: "192.168.1.12:502",
    power: "PoE+ (802.3at) 转 24V · ~10W",
    controller: "企鸥 PS2403BG + 卓岚 ZLAN6808-3",
    sensors: [
      { id: "站号 02", name: "一体式 pH 探头", spec: "0~14 pH + 水温" },
      { id: "站号 03", name: "宽量程 EC 探头", spec: "1~10000 μS/cm" },
      { id: "站号 04", name: "荧光法溶氧 DO", spec: "0~20 mg/L (预留)" },
      { id: "站号 05", name: "在线氨氮三合一", spec: "TAN / pH / 水温" },
    ],
  },
  {
    id: "AP-EDGE-03",
    name: "温室 8 米主立柱微气候箱",
    location: "大棚 8 米主立柱 (距主柜约 30m)",
    port: "Port 19",
    cable: "Cat6 屏蔽网线 (仅主柜端接屏蔽)",
    ip: "192.168.1.15:502",
    power: "PoE+ (802.3at) 转 24V · ~7.5W",
    controller: "企鸥 PS2403BG + 卓岚 ZLAN6808-3",
    sensors: [
      { id: "站号 02", name: "1.0m 冠层四合一", spec: "CO2 / 温湿度 / 光照" },
      { id: "站号 03", name: "4.0m 中层温湿度", spec: "高精度 ±0.2℃" },
      { id: "站号 04", name: "7.5m 顶层温湿度", spec: "高精度 ±0.2℃" },
    ],
  },
];

export function TopologyView({ onNavigate }: TopologyViewProps) {
  const [tab, setTab] = useState<"weak" | "power">("weak");
  const [hover, setHover] = useState<HoverCardData | null>(null);

  const showTip = (e: React.MouseEvent, data: Omit<HoverCardData, "x" | "y">) => {
    setHover({ ...data, x: e.clientX, y: e.clientY });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-semibold tracking-tight">全厂网络与电气拓扑图</h1>
          <p className="text-xs text-muted-foreground">
            第一期全厂弱电共 4 座控制箱（1 座中央控制主柜 + 2 座水质控制箱 + 1 座立柱气象控制箱），鼠标移到设备可查看端口与 IP，点击箱体可查看内部配置。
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
          {/* 4 座控制箱与视频网络主干 SVG 拓扑画布 */}
          <Card className="overflow-hidden border-slate-800 bg-slate-950/90">
            <CardContent className="p-2 sm:p-4">
              <div className="w-full overflow-x-auto">
                <svg
                  viewBox="0 0 1240 760"
                  className="mx-auto h-auto min-w-[980px] w-full select-none"
                  role="img"
                  aria-label="第一期全厂弱电网络与控制拓扑图"
                >
                  <defs>
                    <pattern id="topo-grid" width="24" height="24" patternUnits="userSpaceOnUse">
                      <path d="M 24 0 L 0 0 0 24" fill="none" stroke="rgba(51, 65, 85, 0.25)" strokeWidth="0.7" />
                    </pattern>
                  </defs>
                  <rect width="1240" height="760" fill="url(#topo-grid)" rx="8" />

                  {/* 箱 1：中央 PLC 智能主控制柜 (AP-CTRL) 外框 */}
                  <rect
                    x="24"
                    y="18"
                    width="1192"
                    height="295"
                    rx="12"
                    fill="rgba(15, 23, 42, 0.72)"
                    stroke="#ec4899"
                    strokeWidth="2"
                    strokeDasharray="6 4"
                  />
                  <g
                    className="cursor-pointer"
                    onClick={() => onNavigate("/cabinets/AP-CTRL")}
                    onMouseEnter={(e) =>
                      showTip(e, {
                        title: "AP-CTRL · 中央 PLC 智能主控制柜 (第 1 座)",
                        badge: "一期主控中枢",
                        items: [
                          { label: "位置", value: "大棚透水砖区冷库南侧" },
                          { label: "供电", value: "市电 220VAC 直供 (二期接山特 C1K UPS)" },
                          { label: "操作", value: "点击查看控制柜内部导轨与接线表" },
                        ],
                      })
                    }
                    onMouseMove={(e) =>
                      showTip(e, {
                        title: "AP-CTRL · 中央 PLC 智能主控制柜 (第 1 座)",
                        badge: "一期主控中枢",
                        items: [
                          { label: "位置", value: "大棚透水砖区冷库南侧" },
                          { label: "供电", value: "市电 220VAC 直供 (二期接山特 C1K UPS)" },
                          { label: "操作", value: "点击查看控制柜内部导轨与接线表" },
                        ],
                      })
                    }
                    onMouseLeave={() => setHover(null)}
                  >
                    <rect x="40" y="30" width="330" height="26" rx="6" fill="rgba(236, 72, 153, 0.18)" stroke="#f472b6" />
                    <text x="52" y="47" fill="#fbcfe8" fontSize="12.5" fontWeight="bold">
                      箱 1：AP-CTRL 中央智能主控制柜 (点击查看柜内)
                    </text>
                  </g>

                  {/* 外网出口层：光猫 + 4G路由器 -> 交换机 */}
                  <g
                    className="cursor-pointer"
                    onMouseEnter={(e) =>
                      showTip(e, {
                        title: "中国电信 10G PON 光猫",
                        badge: "Port 03",
                        items: [
                          { label: "型号", value: "中兴 ZXHN G7616TV6a" },
                          { label: "IP 地址", value: "192.168.1.1 (主网关/DHCP)" },
                          { label: "安装位置", value: "主柜最下方西侧内壁贴装" },
                        ],
                      })
                    }
                    onMouseLeave={() => setHover(null)}
                  >
                    <rect x="64" y="76" width="210" height="62" rx="8" fill="#0f172a" stroke="#38bdf8" strokeWidth="1.5" />
                    <text x="169" y="98" fill="#7dd3fc" fontSize="12" fontWeight="bold" textAnchor="middle">
                      电信 10G PON 光猫 (-A9)
                    </text>
                    <text x="169" y="116" fill="#cbd5e1" fontSize="10.5" textAnchor="middle">
                      ZXHN G7616TV6a · 192.168.1.1
                    </text>
                    <text x="169" y="131" fill="#94a3b8" fontSize="10" textAnchor="middle">
                      Port 03 · 宽带主出口
                    </text>
                  </g>

                  <g
                    className="cursor-pointer"
                    onMouseEnter={(e) =>
                      showTip(e, {
                        title: "TP-LINK 工业导轨 4G 无线路由器",
                        badge: "Port 04",
                        items: [
                          { label: "型号", value: "TP-LINK TL-TR904 (Web 档纯 AP)" },
                          { label: "IP 地址", value: "192.168.1.2 (关 DHCP)" },
                          { label: "安装位置", value: "主柜导轨 4 左侧 (24VDC)" },
                        ],
                      })
                    }
                    onMouseLeave={() => setHover(null)}
                  >
                    <rect x="64" y="156" width="210" height="62" rx="8" fill="#0f172a" stroke="#38bdf8" strokeWidth="1.5" />
                    <text x="169" y="178" fill="#7dd3fc" fontSize="12" fontWeight="bold" textAnchor="middle">
                      4G 无线路由器 (-A8)
                    </text>
                    <text x="169" y="196" fill="#cbd5e1" fontSize="10.5" textAnchor="middle">
                      TL-TR904 · 192.168.1.2
                    </text>
                    <text x="169" y="211" fill="#94a3b8" fontSize="10" textAnchor="middle">
                      Port 04 · Web 档无线覆盖
                    </text>
                  </g>

                  {/* 交换机连线：光猫 & 路由器 -> 交换机 */}
                  <path d="M 274 107 H 345 V 135 H 390" fill="none" stroke="#38bdf8" strokeWidth="1.8" />
                  <path d="M 274 187 H 345 V 155 H 390" fill="none" stroke="#38bdf8" strokeWidth="1.8" />

                  {/* 核心交换机 GPS424 V3 */}
                  <g
                    className="cursor-pointer"
                    onClick={() => onNavigate("/cabinets/AP-CTRL")}
                    onMouseEnter={(e) =>
                      showTip(e, {
                        title: "24 口全千兆 PoE+ 主力交换机 (-A1)",
                        badge: "核心汇聚",
                        items: [
                          { label: "型号", value: "深桑科 GPS424 V3 (360W)" },
                          { label: "端口配置", value: "24GE PoE+ + 2GE 上行 + 2SFP" },
                          { label: "拨码开关", value: "务必拨至 D (默认互通档)" },
                        ],
                      })
                    }
                    onMouseLeave={() => setHover(null)}
                  >
                    <rect x="390" y="92" width="430" height="92" rx="10" fill="#172554" stroke="#60a5fa" strokeWidth="2.2" />
                    <text x="605" y="118" fill="#ffffff" fontSize="13.5" fontWeight="bold" textAnchor="middle">
                      深桑科 GPS424 V3 · 24口全千兆 PoE+ 交换机 (-A1)
                    </text>
                    <text x="605" y="139" fill="#bfdbfe" fontSize="11" textAnchor="middle">
                      整机 PoE 预算 360W · 拨码置 D 默认互通 · 垫散热垫置 NVR 上方
                    </text>
                    <text x="605" y="160" fill="#93c5fd" fontSize="10.5" textAnchor="middle">
                      Port 01~04 主柜设备 | Port 05~15,17,20,24 监控 | Port 18 门禁 | Port 19,21,22 边缘箱
                    </text>
                  </g>

                  {/* 右侧柜内设备：NVR / N100 / PLC + 485Hub */}
                  <path d="M 820 112 H 890 V 66 H 930" fill="none" stroke="#a855f7" strokeWidth="1.8" />
                  <path d="M 820 136 H 930" fill="none" stroke="#34d399" strokeWidth="1.8" />
                  <path d="M 820 162 H 890 V 208 H 930" fill="none" stroke="#f59e0b" strokeWidth="1.8" />

                  <g
                    className="cursor-pointer"
                    onMouseEnter={(e) =>
                      showTip(e, {
                        title: "海康 16 路双盘位 NVR 录像机 (-A2)",
                        badge: "Uplink G1",
                        items: [
                          { label: "型号", value: "DS-7816N-Q2 (双 4TB 酷鹰)" },
                          { label: "IP 地址", value: "192.168.0.201 (实测固件 V4.83.010)" },
                          { label: "存储周期", value: "主码流 H.265 本地存 20~30 天" },
                        ],
                      })
                    }
                    onMouseLeave={() => setHover(null)}
                  >
                    <rect x="930" y="38" width="260" height="54" rx="8" fill="#1e1b4b" stroke="#a855f7" strokeWidth="1.5" />
                    <text x="1060" y="60" fill="#e9d5ff" fontSize="12" fontWeight="bold" textAnchor="middle">
                      海康 NVR DS-7816N-Q2 (-A2)
                    </text>
                    <text x="1060" y="79" fill="#c4b5fd" fontSize="10.5" textAnchor="middle">
                      Uplink G1 · 192.168.0.201 · 8TB录像
                    </text>
                  </g>

                  <g
                    className="cursor-pointer"
                    onMouseEnter={(e) =>
                      showTip(e, {
                        title: "倍控 N100 工业边缘主机 (-A3)",
                        badge: "Port 02",
                        items: [
                          { label: "型号", value: "倍控 N100 (8G+128G / Ubuntu)" },
                          { label: "IP 地址", value: "192.168.1.50 / 192.168.0.50" },
                          { label: "核心任务", value: "采集传感器 + 子码流切片上传云端回放" },
                        ],
                      })
                    }
                    onMouseLeave={() => setHover(null)}
                  >
                    <rect x="930" y="108" width="260" height="54" rx="8" fill="#064e3b" stroke="#34d399" strokeWidth="1.5" />
                    <text x="1060" y="130" fill="#a7f3d0" fontSize="12" fontWeight="bold" textAnchor="middle">
                      倍控 N100 边缘主机 (-A3)
                    </text>
                    <text x="1060" y="149" fill="#6ee7b7" fontSize="10.5" textAnchor="middle">
                      Port 02 · 192.168.1.50 (.0.50)
                    </text>
                  </g>

                  <g
                    className="cursor-pointer"
                    onMouseEnter={(e) =>
                      showTip(e, {
                        title: "汇川 PLC + 8 口 485 集线器 (-A4 / -A6)",
                        badge: "Port 01",
                        items: [
                          { label: "PLC 主机", value: "汇川 Easy320-0808TN + GL20-0808ETN" },
                          { label: "IP 地址", value: "192.168.1.10 (ETH1)" },
                          { label: "RS-485 中枢", value: "中盛 ZS-RS485-HUB-8-I (8口全隔离)" },
                        ],
                      })
                    }
                    onMouseLeave={() => setHover(null)}
                  >
                    <rect x="930" y="178" width="260" height="54" rx="8" fill="#451a03" stroke="#f59e0b" strokeWidth="1.5" />
                    <text x="1060" y="200" fill="#fde68a" fontSize="12" fontWeight="bold" textAnchor="middle">
                      汇川 Easy320 PLC (-A4)
                    </text>
                    <text x="1060" y="219" fill="#fcd34d" fontSize="10.5" textAnchor="middle">
                      Port 01 · 192.168.1.10 · 连485集线器
                    </text>
                  </g>

                  {/* 485 集线器 */}
                  <line x1="1060" y1="232" x2="1060" y2="250" stroke="#f59e0b" strokeWidth="1.8" />
                  <rect x="930" y="250" width="260" height="46" rx="8" fill="#1e293b" stroke="#fbbf24" strokeWidth="1.2" />
                  <text x="1060" y="270" fill="#fde68a" fontSize="11.5" fontWeight="bold" textAnchor="middle">
                    中盛 8口全隔离 485 集线器 (-A6)
                  </text>
                  <text x="1060" y="286" fill="#94a3b8" fontSize="10" textAnchor="middle">
                    ZS-RS485-HUB-8-I · 预留二期电表/扩建支路
                  </text>

                  {/* 中央交换机向下汇聚母线 (穿过地面 PVC 线槽) */}
                  <line x1="605" y1="184" x2="605" y2="345" stroke="#38bdf8" strokeWidth="2.4" />
                  <line x1="145" y1="345" x2="1075" y2="345" stroke="#38bdf8" strokeWidth="2.4" />
                  <rect x="440" y="332" width="330" height="24" rx="12" fill="#0f172a" stroke="#eab308" strokeWidth="1.4" />
                  <text x="605" y="348" fill="#fde047" fontSize="11" fontWeight="bold" textAnchor="middle">
                    地面 10×6cm PVC 线槽弱电主干 (网线单端屏蔽)
                  </text>

                  {/* 5 条垂直分支下挂：3 个边缘箱 + 监控摄像机群 + 正门 PoE 门禁 */}
                  {/* 分支 1：AP-EDGE-01 */}
                  <line x1="145" y1="345" x2="145" y2="392" stroke="#10b981" strokeWidth="2" />
                  <rect x="85" y="356" width="120" height="20" rx="4" fill="#064e3b" />
                  <text x="145" y="370" fill="#6ee7b7" fontSize="10" textAnchor="middle">
                    Port 21 · 40m · PoE+
                  </text>

                  {/* 分支 2：AP-EDGE-02 */}
                  <line x1="395" y1="345" x2="395" y2="392" stroke="#10b981" strokeWidth="2" />
                  <rect x="335" y="356" width="120" height="20" rx="4" fill="#064e3b" />
                  <text x="395" y="370" fill="#6ee7b7" fontSize="10" textAnchor="middle">
                    Port 22 · 20m · PoE+
                  </text>

                  {/* 分支 3：AP-EDGE-03 */}
                  <line x1="645" y1="345" x2="645" y2="392" stroke="#06b6d4" strokeWidth="2" />
                  <rect x="585" y="356" width="120" height="20" rx="4" fill="#164e63" />
                  <text x="645" y="370" fill="#67e8f9" fontSize="10" textAnchor="middle">
                    Port 19 · 30m · PoE+
                  </text>

                  {/* 分支 4：监控摄像机群 */}
                  <line x1="895" y1="345" x2="895" y2="392" stroke="#facc15" strokeWidth="2" />
                  <rect x="822" y="356" width="146" height="20" rx="4" fill="#422006" />
                  <text x="895" y="370" fill="#fde047" fontSize="10" textAnchor="middle">
                    Port 05~15,17,20,24 · PoE
                  </text>

                  {/* 分支 5：正门 PoE 门禁 */}
                  <line x1="1110" y1="345" x2="1110" y2="392" stroke="#f472b6" strokeWidth="2" />
                  <rect x="1045" y="356" width="130" height="20" rx="4" fill="#500724" />
                  <text x="1110" y="370" fill="#fbcfe8" fontSize="10" textAnchor="middle">
                    Port 18 · 25m · PoE+
                  </text>

                  {/* 3 座边缘控制箱卡片 (箱2 / 箱3 / 箱4) */}
                  {EDGE_BOXES.map((box, idx) => {
                    const bx = 35 + idx * 250;
                    const isWater = idx < 2;
                    const borderColor = isWater ? "#10b981" : "#06b6d4";
                    const titleBg = isWater ? "rgba(16, 185, 129, 0.18)" : "rgba(6, 182, 212, 0.18)";
                    const titleFill = isWater ? "#6ee7b7" : "#67e8f9";
                    const hasDetail = Boolean(panelsById[box.id]);

                    return (
                      <g key={box.id}>
                        <g
                          className={hasDetail ? "cursor-pointer" : undefined}
                          onClick={() => {
                            if (hasDetail) onNavigate(`/cabinets/${box.id}`);
                          }}
                          onMouseEnter={(e) =>
                            showTip(e, {
                              title: `${box.id} · ${box.name} (第 ${idx + 2} 座)`,
                              badge: box.port,
                              items: [
                                { label: "安装位置", value: box.location },
                                { label: "IP / 端口", value: box.ip },
                                { label: "供电方式", value: box.power },
                                { label: "箱内核心", value: box.controller },
                              ],
                            })
                          }
                          onMouseLeave={() => setHover(null)}
                        >
                          <rect
                            x={bx}
                            y="392"
                            width="220"
                            height="332"
                            rx="10"
                            fill="rgba(15, 23, 42, 0.9)"
                            stroke={borderColor}
                            strokeWidth="2"
                          />
                          <rect x={bx} y="392" width="220" height="36" rx="10" fill={titleBg} />
                          <text x={bx + 110} y="410" fill={titleFill} fontSize="12" fontWeight="bold" textAnchor="middle">
                            箱 {idx + 2}：{box.id}
                          </text>
                          <text x={bx + 110} y="423" fill="#cbd5e1" fontSize="9.5" textAnchor="middle">
                            {box.name}
                          </text>

                          {/* 箱内控制器 */}
                          <rect x={bx + 12} y="438" width="196" height="58" rx="6" fill="#0f172a" stroke="#475569" />
                          <text x={bx + 110} y="456" fill="#f8fafc" fontSize="11" fontWeight="bold" textAnchor="middle">
                            企鸥 PS2403BG (PoE+转24V)
                          </text>
                          <text x={bx + 110} y="472" fill="#93c5fd" fontSize="10.5" textAnchor="middle">
                            卓岚 ZLAN6808-3 · {box.ip}
                          </text>
                          <text x={bx + 110} y="487" fill="#94a3b8" fontSize="9.5" textAnchor="middle">
                            {box.power}
                          </text>

                          {/* RS485 探头列表 */}
                          <line x1={bx + 110} y1="496" x2={bx + 110} y2="512" stroke={borderColor} strokeWidth="1.5" />
                          <text x={bx + 110} y="524" fill="#94a3b8" fontSize="10" textAnchor="middle">
                            ▼ 485-4G 串口接传感器 (9600-8-N-1)
                          </text>

                          {box.sensors.map((s, sIdx) => {
                            const sy = 532 + sIdx * 45;
                            return (
                              <g key={s.id}>
                                <rect
                                  x={bx + 12}
                                  y={sy}
                                  width="196"
                                  height="38"
                                  rx="6"
                                  fill="#1e293b"
                                  stroke="#334155"
                                />
                                <text x={bx + 20} y={sy + 16} fill={titleFill} fontSize="10.5" fontWeight="bold">
                                  {s.id} · {s.name}
                                </text>
                                <text x={bx + 20} y={sy + 31} fill="#cbd5e1" fontSize="9.5">
                                  {s.spec}
                                </text>
                              </g>
                            );
                          })}
                        </g>
                      </g>
                    );
                  })}

                  {/* 第 4 列：海康 400万 PoE 视频监控枪机群 */}
                  <g
                    className="cursor-pointer"
                    onMouseEnter={(e) =>
                      showTip(e, {
                        title: "全厂视频监控枪机群 (一期 10 台)",
                        badge: "6 台已在线",
                        items: [
                          { label: "实测型号", value: "海康 DS-2CD1245-LA (400万双光)" },
                          { label: "实测固件", value: "V5.8.0 (PoE 802.3af, ≤6.5W)" },
                          { label: "在线 IP", value: "192.168.0.205 / .214 ~ .218" },
                        ],
                      })
                    }
                    onMouseLeave={() => setHover(null)}
                  >
                    <rect x="785" y="392" width="220" height="332" rx="10" fill="rgba(15, 23, 42, 0.9)" stroke="#eab308" strokeWidth="2" />
                    <rect x="785" y="392" width="220" height="36" rx="10" fill="rgba(234, 179, 8, 0.16)" />
                    <text x="895" y="410" fill="#fde047" fontSize="12" fontWeight="bold" textAnchor="middle">
                      海康 400万 PoE 枪机群
                    </text>
                    <text x="895" y="423" fill="#cbd5e1" fontSize="9.5" textAnchor="middle">
                      DS-2CD1245-LA (双光全彩 · IP67)
                    </text>

                    <rect x="797" y="440" width="196" height="72" rx="6" fill="#1e293b" stroke="#ca8a04" />
                    <text x="805" y="458" fill="#fef08a" fontSize="10.5" fontWeight="bold">
                      已上线 6 台 (N100 实测在线)
                    </text>
                    <text x="805" y="475" fill="#e2e8f0" fontSize="9.5">
                      • Port 24 正门内 (.0.214)
                    </text>
                    <text x="805" y="490" fill="#e2e8f0" fontSize="9.5">
                      • Port 20 正门厅 (.0.217)
                    </text>
                    <text x="805" y="505" fill="#e2e8f0" fontSize="9.5">
                      • 其余 4 路 (.0.205 / .215 / .216 / .218)
                    </text>

                    <rect x="797" y="524" width="196" height="84" rx="6" fill="#0f172a" stroke="#475569" />
                    <text x="805" y="542" fill="#cbd5e1" fontSize="10.5" fontWeight="bold">
                      规划及扩展预留点位
                    </text>
                    <text x="805" y="560" fill="#94a3b8" fontSize="9.5">
                      • Port 05~15, 17：后门/鱼池/菜池/检验室
                    </text>
                    <text x="805" y="576" fill="#94a3b8" fontSize="9.5">
                      • Port 16：可选分支交换机级联口
                    </text>
                    <text x="805" y="592" fill="#94a3b8" fontSize="9.5">
                      • Uplink G2 / SFP：二期包装区扩展
                    </text>

                    <rect x="797" y="620" width="196" height="88" rx="6" fill="#0f172a" stroke="#334155" />
                    <text x="805" y="638" fill="#93c5fd" fontSize="10" fontWeight="bold">
                      双码流分工
                    </text>
                    <text x="805" y="655" fill="#cbd5e1" fontSize="9.5">
                      • 主码流 H.265 ➔ 海康 NVR 本地存 30 天
                    </text>
                    <text x="805" y="672" fill="#cbd5e1" fontSize="9.5">
                      • 子码流 720p/5fps ➔ N100 切流云端回放
                    </text>
                    <text x="805" y="689" fill="#94a3b8" fontSize="9.5">
                      • 单机功耗 ≤6.5W (802.3af)
                    </text>
                  </g>

                  {/* 第 5 列：正门 PoE 电磁门禁 */}
                  <g
                    className="cursor-pointer"
                    onMouseEnter={(e) =>
                      showTip(e, {
                        title: "正门 PoE 电磁门禁 (DOOR-GATE-01)",
                        badge: "Port 18",
                        items: [
                          { label: "位置", value: "正门内侧防水接线盒 (25m)" },
                          { label: "IP 地址", value: "192.168.1.18" },
                          { label: "供电", value: "PoE+ 转 12VDC 供 280KG 电磁锁" },
                        ],
                      })
                    }
                    onMouseLeave={() => setHover(null)}
                  >
                    <rect x="1025" y="392" width="190" height="170" rx="10" fill="rgba(15, 23, 42, 0.9)" stroke="#f472b6" strokeWidth="2" />
                    <rect x="1025" y="392" width="190" height="36" rx="10" fill="rgba(244, 114, 182, 0.16)" />
                    <text x="1120" y="410" fill="#fbcfe8" fontSize="11.5" fontWeight="bold" textAnchor="middle">
                      正门 PoE 电磁门禁
                    </text>
                    <text x="1120" y="423" fill="#cbd5e1" fontSize="9.5" textAnchor="middle">
                      DOOR-GATE-01 · Port 18
                    </text>
                    <text x="1037" y="452" fill="#e2e8f0" fontSize="10">
                      • PoE+ 转 12VDC 供电
                    </text>
                    <text x="1037" y="472" fill="#e2e8f0" fontSize="10">
                      • 280KG 电磁锁 + 出门开关
                    </text>
                    <text x="1037" y="492" fill="#e2e8f0" fontSize="10">
                      • 独立端口防摄像头干扰
                    </text>
                    <text x="1037" y="512" fill="#94a3b8" fontSize="9.5">
                      • 距主柜约 25m (Cat5e STP)
                    </text>
                    <text x="1037" y="532" fill="#94a3b8" fontSize="9.5">
                      • 断电自动释放保障安全
                    </text>
                  </g>

                  {/* 图例与一期运行边界 */}
                  <rect x="1025" y="580" width="190" height="144" rx="10" fill="rgba(30, 41, 59, 0.7)" stroke="#334155" />
                  <text x="1037" y="602" fill="#f8fafc" fontSize="11" fontWeight="bold">
                    一期运行纪律
                  </text>
                  <text x="1037" y="622" fill="#cbd5e1" fontSize="9.5">
                    • 纯传感器与视频采集
                  </text>
                  <text x="1037" y="640" fill="#cbd5e1" fontSize="9.5">
                    • 暂不控制水泵/风机强电
                  </text>
                  <text x="1037" y="658" fill="#cbd5e1" fontSize="9.5">
                    • 3 座边缘箱免拉 220V
                  </text>
                  <text x="1037" y="676" fill="#cbd5e1" fontSize="9.5">
                    • 继电器干触点悬空预留
                  </text>
                  <text x="1037" y="694" fill="#93c5fd" fontSize="9.5">
                    • 悬停看参数，点箱进详情
                  </text>
                </svg>
              </div>
            </CardContent>
          </Card>

          {/* 4 座控制箱速查汇总 */}
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
            <Card
              className="cursor-pointer border-pink-500/40 transition hover:border-pink-400"
              onClick={() => onNavigate("/cabinets/AP-CTRL")}
            >
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center justify-between text-sm">
                  <span className="flex items-center gap-1.5">
                    <Cpu className="h-4 w-4 text-pink-400" />
                    AP-CTRL
                  </span>
                  <Badge variant="outline" className="border-pink-500/40 text-pink-300">
                    第 1 座 · 主控
                  </Badge>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-1 text-xs text-muted-foreground">
                <div className="font-medium text-foreground">中央 PLC 智能主控制柜</div>
                <div>交换机 / NVR / N100 / Easy320 / 485Hub</div>
                <div className="text-[11px] text-pink-300">点击进入盘内导轨与接线表 →</div>
              </CardContent>
            </Card>

            {EDGE_BOXES.map((box, idx) => (
              <Card
                key={box.id}
                className={`border-emerald-500/30 ${
                  panelsById[box.id] ? "cursor-pointer transition hover:border-emerald-400" : ""
                }`}
                onClick={() => {
                  if (panelsById[box.id]) onNavigate(`/cabinets/${box.id}`);
                }}
              >
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center justify-between text-sm">
                    <span className="flex items-center gap-1.5">
                      {idx < 2 ? (
                        <Radio className="h-4 w-4 text-emerald-400" />
                      ) : (
                        <Video className="h-4 w-4 text-cyan-400" />
                      )}
                      {box.id}
                    </span>
                    <Badge variant="outline" className="border-emerald-500/40 text-emerald-300">
                      第 {idx + 2} 座 · {box.port}
                    </Badge>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-1 text-xs text-muted-foreground">
                  <div className="font-medium text-foreground">{box.name}</div>
                  <div>
                    {box.ip} · {box.sensors.length} 支传感器
                  </div>
                  <div className="text-[11px] text-emerald-300">
                    {panelsById[box.id] ? "点击进入控制箱详情 →" : "与 AP-EDGE-01 同型配置"}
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
              <div>2. 8 米主立柱环流风机强电回路（由边缘控制箱 `ZLAN6808-3` 无源干触点联动启停）</div>
              <div>3. 大棚旧有电表控制柜能耗监测改造（威胜 `DTSD342-P5` 三相电表 + 开口 CT，经 485 拉回主柜集线器）</div>
              <div>4. 中央控制柜外置 `1kVA` 在线式 UPS（山特 `C1K`）断电续航接入</div>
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
