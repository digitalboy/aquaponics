import type {
  HydroRacewayAsset,
  VegBatchRow,
  VegContainerRow,
  VegCultivationMode,
  VegEventRow,
  VegEventType,
  VegProcurementRow,
} from "../../veg-types";

export interface VegVisionReportItem {
  id: string;
  reportDate: string;
  prevDate: string;
  summaryMd: string;
  feishuStatus: string;
  feishuDetail: string;
  updatedAtUtc: string;
}

export interface VegOverviewResponse {
  raceways: HydroRacewayAsset[];
  containers: VegContainerRow[];
  procurements: VegProcurementRow[];
  batches: VegBatchRow[];
  events: VegEventRow[];
}

export const CULTIVATION_LABELS: Record<VegCultivationMode, string> = {
  nursery_pot: "育苗花盆",
  floating_board: "水培浮板",
  brush_bed: "水培毛刷压根",
  substrate: "基质栽培",
  unknown: "暂不确定",
};

export const EVENT_TYPE_LABELS: Record<VegEventType, string> = {
  pest: "发现虫害",
  disease_wilt: "枯萎 / 病害",
  dead: "死苗损耗",
  count_check: "现场盘点",
  sow: "播种育苗",
  transplant: "移栽上床",
  harvest: "采收出货",
  clear: "清池 / 清盆",
  note: "普通备注",
};

export const COMPLETENESS_META: Record<
  VegBatchRow["completenessStatus"],
  { label: string; variant: "default" | "secondary" | "destructive" | "outline" }
> = {
  complete: { label: "信息完整", variant: "default" },
  partial: { label: "部分缺失", variant: "secondary" },
  unlinked: { label: "待补全来源", variant: "destructive" },
};
