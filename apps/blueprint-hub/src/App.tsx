import { ThemeToggle } from "@aquaponics/ui";
import { Compass, Cpu, LogOut, Map, Network, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { AssetLandingPage } from "./components/AssetLandingPage";
import { CabinetDetailView } from "./components/CabinetDetailView";
import { LoginGate } from "./components/LoginGate";
import { OverviewPage } from "./components/OverviewPage";
import { Spatial2DViewer } from "@aquaponics/spatial-viewer";
import { TopologyView } from "./components/TopologyView";
import { useAuth } from "./lib/auth";

export function App() {
  const auth = useAuth();
  const [route, setRoute] = useState(() => `${window.location.pathname}${window.location.search}`);

  useEffect(() => {
    const onPop = () => setRoute(`${window.location.pathname}${window.location.search}`);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigate = useCallback((path: string) => {
    window.history.pushState({}, "", path);
    setRoute(path);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const [pathname, searchStr = ""] = route.split("?");
  const searchParams = new URLSearchParams(searchStr);

  const isAssetRoute = pathname.startsWith("/a/");
  const assetId = isAssetRoute ? decodeURIComponent(pathname.slice(3)) : "";
  const isCabinetRoute = pathname.startsWith("/cabinets/");
  const panelId = isCabinetRoute ? decodeURIComponent(pathname.slice(10)) : "";
  const isPlan2D = pathname === "/plan-2d";
  const isTopology = pathname === "/topology";

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="no-print border-b border-border bg-card/80 px-4 py-2.5 backdrop-blur">
        <div className="flex w-full flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => navigate("/")}
            className="flex items-center gap-2.5 text-left"
          >
            <Compass className="h-6 w-6 text-primary" />
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold tracking-tight">国数AI农业 · 工程图纸中心</span>
                <span className="rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                  SSOT
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground">
                光明基地 (guangming-01) · 2D 平面 / 控制柜接线 / 资产二维码
              </p>
            </div>
          </button>

          <nav className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => navigate("/")}
              className={`rounded-lg px-3 py-1.5 font-medium ${
                pathname === "/" ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              资产总览
            </button>
            <button
              type="button"
              onClick={() => navigate("/plan-2d")}
              className={`flex items-center gap-1 rounded-lg px-3 py-1.5 font-medium ${
                isPlan2D ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Map className="h-3.5 w-3.5" />
              2D 平面图
            </button>
            <button
              type="button"
              onClick={() => navigate("/topology")}
              className={`flex items-center gap-1 rounded-lg px-3 py-1.5 font-medium ${
                isTopology ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Network className="h-3.5 w-3.5" />
              电气与弱电拓扑
            </button>
            <button
              type="button"
              onClick={() => navigate("/cabinets/AP-CTRL")}
              className={`flex items-center gap-1 rounded-lg px-3 py-1.5 font-medium ${
                isCabinetRoute ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Cpu className="h-3.5 w-3.5" />
              B3-AP-CTRL
            </button>

            {auth.isAuthenticated && (
              <button
                type="button"
                onClick={auth.logout}
                className="ml-2 flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-muted-foreground hover:text-foreground"
                title="退出登录"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-primary" />
                <span>{auth.userName || "已登录"}</span>
                <LogOut className="h-3 w-3" />
              </button>
            )}
            <ThemeToggle defaultTheme="dark" />
          </nav>
        </div>
      </header>

      <main className={`w-full ${isPlan2D ? "px-2 py-2" : "px-4 py-4"}`}>
        {isAssetRoute ? (
          <AssetLandingPage assetId={assetId} auth={auth} onNavigate={navigate} />
        ) : !auth.isAuthenticated ? (
          <div className="py-8">
            {auth.checking ? (
              <div className="mx-auto max-w-md rounded-xl border border-border bg-card p-6 text-center text-xs text-muted-foreground">
                正在校验登录状态...
              </div>
            ) : (
              <LoginGate auth={auth} />
            )}
          </div>
        ) : isPlan2D ? (
          <Spatial2DViewer
            initialAssetId={searchParams.get("asset")}
            showEngineeringLayers={true}
            onNavigate={navigate}
          />
        ) : isTopology ? (
          <TopologyView onNavigate={navigate} />
        ) : isCabinetRoute ? (
          <CabinetDetailView panelId={panelId} onNavigate={navigate} />
        ) : (
          <OverviewPage onNavigate={navigate} />
        )}
      </main>
    </div>
  );
}
