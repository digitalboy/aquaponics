import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
} from "@aquaponics/ui";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import type { VegItemType } from "../../veg-types";
import type { VegOverviewResponse } from "./vegLabels";

interface VegProcurementsTabProps {
  today: string;
  data: VegOverviewResponse | null;
  saving: boolean;
  setSaving: (v: boolean) => void;
  setErrorMsg: (msg: string) => void;
  onSuccess: (msg: string) => Promise<void>;
  onSoftDelete: (kind: "procurements", id: string, label: string) => Promise<void>;
}

export function VegProcurementsTab({
  today,
  data,
  saving,
  setSaving,
  setErrorMsg,
  onSuccess,
  onSoftDelete,
}: VegProcurementsTabProps) {
  const [supplierName, setSupplierName] = useState("");
  const [itemName, setItemName] = useState("");
  const [itemType, setItemType] = useState<VegItemType>("seed");
  const [procQty, setProcQty] = useState("");
  const [procUnit, setProcUnit] = useState("袋");
  const [procDate, setProcDate] = useState(today || "");

  const handleCreateProcurement = async () => {
    setSaving(true);
    setErrorMsg("");
    try {
      const res = await fetch("/api/veg/procurements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          supplierName,
          itemName,
          itemType,
          cropName: itemName,
          quantity: procQty ? Number(procQty) : null,
          unit: procUnit,
          arrivedDateApprox: procDate || null,
          datePrecision: procDate ? "exact" : "unknown",
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "保存进货记录失败");
      setSupplierName("");
      setItemName("");
      setProcQty("");
      await onSuccess("已记下一笔进货账");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">记一笔种子 / 种苗进货</CardTitle>
          <CardDescription>买了什么先记下来，以后定植时再关联过来即可</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <Label>供应商 *</Label>
            <Input
              placeholder="如：老张苗圃 / 某农资店"
              value={supplierName}
              onChange={(e) => setSupplierName(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label>买了什么 *</Label>
            <Input
              placeholder="如：西洋菜种苗 / 奶油生菜种子"
              value={itemName}
              onChange={(e) => setItemName(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label>类型</Label>
            <select
              className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={itemType}
              onChange={(e) => setItemType(e.target.value as VegItemType)}
            >
              <option value="seed">种子</option>
              <option value="seedling">种苗</option>
              <option value="substrate">育苗基质</option>
              <option value="other">其他</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label>数量</Label>
              <Input
                type="number"
                placeholder="如 2000"
                value={procQty}
                onChange={(e) => setProcQty(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label>单位</Label>
              <Input
                placeholder="株 / 袋 / 克"
                value={procUnit}
                onChange={(e) => setProcUnit(e.target.value)}
              />
            </div>
          </div>
          <div className="space-y-1">
            <Label>到货日期</Label>
            <Input type="date" value={procDate} onChange={(e) => setProcDate(e.target.value)} />
          </div>
          <div className="flex items-end">
            <Button
              type="button"
              disabled={saving || !supplierName.trim() || !itemName.trim()}
              onClick={() => void handleCreateProcurement()}
              className="w-full"
            >
              记入进货账
            </Button>
          </div>
        </CardContent>
      </Card>

      <div className="space-y-2">
        {(data?.procurements ?? []).map((p) => (
          <Card key={p.id}>
            <CardContent className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
              <div>
                <span className="font-medium">{p.itemName}</span>
                <span className="mx-2 text-muted-foreground">·</span>
                <span className="text-muted-foreground">供应商：{p.supplierName}</span>
              </div>
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span>
                  {p.quantity ?? "-"} {p.unit} · {p.arrivedDateApprox || "日期未填"}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-1.5 text-muted-foreground hover:text-destructive"
                  disabled={saving}
                  onClick={() =>
                    void onSoftDelete("procurements", p.id, `${p.supplierName} ${p.itemName}`)
                  }
                  title="作废该条进货账"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
