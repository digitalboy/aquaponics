import type { ProcurementCategory } from "./types";

export interface EngineeringContextBundle {
  category: ProcurementCategory;
  title: string;
  summary: string;
  defaultExcludeKeywords: string[];
}

const COMMON_RED_LINES = [
  "【全厂通用红线与环境约束】",
  "1. 基地环境（facility_guangming_jingkou.json）：深圳光明科学城迳口 1 号基地，南亚热带季风气候、山谷微盆地，高湿易结露、夏长无霜，所有进棚电子/机电设备必须考虑防潮/防水等级（建议 IP65+）。",
  "2. 生物安全红线（10_全厂实物资产台账 / 05_供应链）：鱼菜共生系统对高铜、高硫及有毒化学药剂极度敏感（墨瑞鳕/加州鲈最佳水温 20~24℃），严禁采购含高铜或对鱼类有毒的农药/杀菌剂进水培区。",
  "3. 标签与标识红线（10_全厂实物资产台账）：严禁普通热敏纸或普通不干胶标签进温室大棚（1~2周卷边脱落），必须采购耐候聚酯（PET）或乙烯基覆膜耐撕标签。",
  "4. 资产分级原则：动力/自控/精密仪器/大宗设施需明确型号、质保与发票要求，以便未来归档至财务折旧台账；低值易耗品注明数量与单位即可。",
  "5. 淘宝工业品排雷常识：淘宝工业品常存在“多型号混卖、列表标 1 元/低价引流、维修/拆机/外壳/定金链接”，规格书必须明确具体子型号并配置排除词。",
].join("\n");

const CATEGORY_CONTEXT_MAP: Record<ProcurementCategory, EngineeringContextBundle> = {
  electrical_plc: {
    category: "electrical_plc",
    title: "电气控制柜与 PLC 自控规范摘要",
    defaultExcludeKeywords: ["二手", "拆机", "维修", "外壳", "定金", "专拍", "补差价", "运费"],
    summary: [
      COMMON_RED_LINES,
      "",
      "【电气与控制柜核心架构决策（SSOT）】",
      "- ADR-0005（主柜供电红线）：中央主控制柜（B3-AP-CTRL）已定型倍控 N100 工控机与 220V 交流直插供电，**已正式取消 12V 导轨开关电源**，弱电控制统一采用 24V DC。若同事要求购买 12V 导轨电源或 12V 继电器放主柜，必须发出工程冲突警告并建议改选 24V DC。",
      "- ADR-0004（边缘箱供电与通讯）：现场边缘控制箱采用 PoE+ 转 24V 隔离供电 + 卓岚 ZLAN6808-3 四合一架构（以太网转 RS485/DO/DI），新增现场模块需确认是否支持 24V DC 与 RS485 Modbus RTU / TCP。",
      "- 常见 PLC 选型（汇川 Easy 系列）：如汇川 Easy301/302/320/521-0808TN/GL20 扩展模块，必须澄清具体完整型号、输出类型（晶体管 TN vs 继电器 R）、是否需要全新原装及增值税专票。",
    ].join("\n"),
  },
  hydraulic_pump_pipe: {
    category: "hydraulic_pump_pipe",
    title: "水动力循环与管路泵阀规范摘要",
    defaultExcludeKeywords: ["二手", "维修", "配件单拍", "定金", "专拍", "补差价"],
    summary: [
      COMMON_RED_LINES,
      "",
      "【水动力与管路核心约束（SSOT）】",
      "- 鱼菜生物安全隔离：水产养殖区（AQ）与水培种植区（HP）工器具及关键涉水件需区分材质与耐腐蚀性，禁止使用易锈蚀普通铁件长期浸泡在微酸营养液（pH 5.8~6.2）或鱼池水中，优先 304/316 不锈钢或 UPVC/PPR 食品级管件。",
      "- 水泵与阀门必填技术规格：必须明确供电电压（24V DC / 220V AC / 380V 三相）、额定扬程（m）、额定流量（m³/h 或 L/min）、进出口管径（如 DN25/DN32/DN50）及安装方式（潜水/陆用自吸）。",
      "- 数据缺口提醒：spatial_guangming_b3_b2.json 中部分池体液位差与支管长度仍处于 estimated / pending_measurement 状态，涉及精确扬程或管长时严禁编造，必须提醒现场实测确认。",
    ].join("\n"),
  },
  sensor_iot: {
    category: "sensor_iot",
    title: "传感器与物联网采集规范摘要",
    defaultExcludeKeywords: ["二手", "拆机", "维修", "定金", "专拍", "单拍探头线"],
    summary: [
      COMMON_RED_LINES,
      "",
      "【传感器与物联网采集约束（SSOT）】",
      "- 供电与协议标准：基地统一优先 24V DC 供电（兼容 ADR-0004 PoE 转 24V 隔离）与工业标准 RS485 Modbus RTU 协议（或 4-20mA）；若同事选购纯 WiFi 消费级/5V USB 供电传感器用于温室长期监测，需提示稳定性与防潮风险。",
      "- 高湿结露防护：光明基地温室高湿易结露，传感器探头与变送器外壳须明确防水等级（IP65/IP68）及线缆长度。",
      "- 水质探头注意：溶氧（DO）、pH、EC、水温传感器需明确是否含变送器主机、电极是否属于易耗品及是否需要校准液。",
    ].join("\n"),
  },
  greenhouse_structure: {
    category: "greenhouse_structure",
    title: "大棚空间结构与农资设施规范摘要",
    defaultExcludeKeywords: ["定金", "专拍", "样品", "运费补差"],
    summary: [
      COMMON_RED_LINES,
      "",
      "【光明基地 B3/B2 空间几何与温区摘要（spatial_guangming_b3_b2.json & facility_guangming_jingkou.json）】",
      "- B3 主生产大棚：长 72.0m (confirmed)、宽 36.0m (confirmed)，东西向立柱间距 8.0m (confirmed)，四周矮墙厚 0.12m (confirmed)。",
      "- 待精准实测项（必须显式提醒）：B3 横梁肩高 eave_height_m=6.0m (status: estimated)、屋脊高 ridge_height_m=8.1m (status: estimated)、南北向立柱间距约 8.025m (status: estimated)。任何强依赖高程或精确跨度的采购，必须提醒现场复尺。",
      "- 温区划分：ZONE-COOL-01（冷凉温区，外遮阳 75%，带水冷机）与 ZONE-WARM-02（喜温高光区，外遮阳 50%）；棚膜标准为 15 丝 PO 高抗撕裂防滴消雾膜。",
    ].join("\n"),
  },
  consumable_general: {
    category: "consumable_general",
    title: "通用五金与低值易耗品采购摘要",
    defaultExcludeKeywords: ["定金", "专拍", "补差价"],
    summary: [
      COMMON_RED_LINES,
      "",
      "【通用耗材与 5S 工器具约束】",
      "- 属于 C 类 5S 工器具或 D 类低值易耗品，需明确规格尺寸、材质、数量/包装单位及使用区域（水培区蓝色 / 水产区黄色 / 检验室白色，严禁跨区混用）。",
      "- 若为大棚标识、扎带、防水胶带等，须确认具备耐紫外线与防潮耐候特性。",
    ].join("\n"),
  },
  unclear: {
    category: "unclear",
    title: "待定品类通用工程约束摘要",
    defaultExcludeKeywords: ["二手", "拆机", "维修", "定金", "专拍", "补差价"],
    summary: [
      COMMON_RED_LINES,
      "",
      "【当前品类尚未明确】",
      "- 请优先澄清该采购物品的具体用途、所属大棚/子系统（电气控制柜 / 水循环 / 传感器 / 大棚结构 / 通用耗材）以及核心型号或技术参数。",
    ].join("\n"),
  },
};

export function getEngineeringContext(category: ProcurementCategory): EngineeringContextBundle {
  return CATEGORY_CONTEXT_MAP[category] ?? CATEGORY_CONTEXT_MAP.unclear;
}
