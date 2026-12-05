import { Cpu, Map, QrCode, Search } from "lucide-react";
import { useMemo, useState } from "react";
import {
  allPanels,
  assetRegistry,
  CATEGORY_LABELS,
  getAssetStatus,
} from "../lib/ssot";

interface OverviewPageProps {
  onNavigate: (path: string) => void;
}

export function OverviewPage({ onNavigate }: OverviewPageProps) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string>("all");

  const stats = useMemo(() => {
    let confirmed = 0;
    let estimated = 0;
    for (const a of assetRegistry.assets) {
      if (getAssetStatus(a) === "confirmed") confirmed += 1;
      else estimated += 1;
    }
    return { total: assetRegistry.assets.length, confirmed, estimated };
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return assetRegistry.assets.filter((a) => {
      if (category !== "all" && a.category !== category) return false;
      if (!q) return true;
      const inId = a.asset_id.toLowerCase().includes(q);
      const inName = a.name_zh.toLowerCase().includes(q);
      const inAlias = (a.feishu_aliases ?? []).some((al) => al.toLowerCase().includes(q));
      const inPanel = (a.panel_id ?? "").toLowerCase().includes(q);
      return inId || inName || inAlias || inPanel;
    });
  }, [query, category]);

  return (
    <div className="space-y-6">
      {/* 顶部基地摘要与快捷入口 */}
      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded-xl border border-border bg-card p-4">
          <div className="text-xs text-muted-foreground">当前基地 (SSOT)</div>
          <div className="mt-1 text-base font-semibold">{assetRegistry.site_name}</div>
          <div className="mt-2 flex items-center gap-3 text-xs">
            <span>总资产：{stats.total}</span>
            <span className="text-emerald-400">已实测：{stats.confirmed}</span>
            <span className="text-amber-400">待确定：{stats.estimated}</span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onNavigate("/plan-2d")}
          className="flex items-center gap-3 rounded-xl border border-sky-500/40 bg-sky-500/10 p-4 text-left transition hover:bg-sky-500/15"
        >
          <Map className="h-8 w-8 shrink-0 text-sky-400" />
          <div>
            <div className="text-sm font-semibold text-sky-200">打开 2D 工程平面图</div>
            <div className="mt-0.5 text-xs text-sky-300/80">
              B3 + B2 实测坐标、悬停查编码、点击钻取控制柜与监控
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate("/cabinets/AP-CTRL")}
          className="flex items-center gap-3 rounded-xl border border-primary/40 bg-primary/10 p-4 text-left transition hover:bg-primary/15"
        >
          <Cpu className="h-8 w-8 shrink-0 text-primary" />
          <div>
            <div className="text-sm font-semibold">主控制柜详图 (B3-AP-CTRL)</div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              导轨元件布局、空开与端子接线表、A4 保命卡打印
            </div>
          </div>
        </button>
      </div>

      {/* 已登记控制柜快捷栏 */}
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="mb-2.5 text-xs font-semibold text-muted-foreground">
          已接入详细配盘 JSON 的控制柜 ({allPanels.length})
        </div>
        <div className="flex flex-wrap gap-2">
          {allPanels.map((p) => (
            <button
              key={p.panel_id}
              type="button"
              onClick={() => onNavigate(`/cabinets/${p.panel_id}`)}
              className="rounded-lg border border-border bg-background/70 px-3 py-1.5 text-xs hover:border-primary"
            >
              <span className="font-mono font-bold text-primary">{p.asset_id || p.panel_id}</span>
              <span className="ml-2 text-muted-foreground">{p.name}</span>
            </button>
          ))}
        </div>
      </div>

      {/* 资产检索与二维码列表 */}
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索标准编码（如 B3-AP-CTRL / B3-FISH-8M-01）、名称或飞书别名..."
              className="w-full rounded-lg border border-input bg-background py-2 pl-9 pr-3 text-xs outline-none focus:border-ring"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {["all", ...Object.keys(CATEGORY_LABELS)].map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`rounded-md px-2.5 py-1 text-xs ${
                  category === cat
                    ? "bg-primary text-primary-foreground"
                    : "bg-secondary text-secondary-foreground hover:bg-secondary/80"
                }`}
              >
                {cat === "all" ? "全部" : CATEGORY_LABELS[cat]}
              </button>
            ))}
          </div>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((a) => {
            const st = getAssetStatus(a);
            return (
              <button
                key={a.asset_id}
                type="button"
                onClick={() => onNavigate(`/a/${a.asset_id}`)}
                className="flex items-start justify-between gap-2 rounded-lg border border-border bg-background/60 p-3 text-left transition hover:border-sky-500/60"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-mono text-xs font-bold text-sky-400">
                      {a.asset_id}
                    </span>
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] ${
                        st === "confirmed"
                          ? "bg-emerald-500/15 text-emerald-400"
                          : "bg-amber-500/15 text-amber-400"
                      }`}
                    >
                      {st === "confirmed" ? "已实测" : "待确定"}
                    </span>
                    {a.drawing_status === "missing_legacy" && (
                      <span className="shrink-0 rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-medium text-rose-300">
                        原有·缺图纸
                      </span>
                    )}
                  </div>
                  <div className="mt-1 truncate text-xs text-foreground">{a.name_zh}</div>
                  {a.feishu_aliases?.length ? (
                    <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                      飞书: {a.feishu_aliases.join(", ")}
                    </div>
                  ) : null}
                </div>
                <QrCode className="h-4 w-4 shrink-0 text-muted-foreground" />
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
