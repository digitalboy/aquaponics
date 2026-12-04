import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Separator } from "@aquaponics/ui";
import { CheckCircle2, Edit3, Plus, RefreshCw, Trash2, Users, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

interface LaborRecordItem {
  record_id: string;
  reporter: string;
  workers: string[];
  newWorkerName: string;
  newWorkerPhone: string;
  newWorkerIdCard: string;
  newWorkerSkills: string[];
  headcount: number;
  duration: string;
  hours: number | null;
  area: string;
  otherArea: string;
  workTags: string[];
  otherWork: string;
  workDetail: string;
  tomorrowPeople: number | null;
  tomorrowPlan: string;
  manDays: number | null;
  date: string;
}

interface LaborOptions {
  reporters: string[];
  workers: string[];
  skills: string[];
  durations: string[];
  areas: string[];
  workTags: string[];
}

interface TodayApiResponse {
  ok: boolean;
  today: string;
  options: LaborOptions;
  records: LaborRecordItem[];
  error?: string;
  needPasscode?: boolean;
}

const EMPTY_FORM = {
  record_id: "",
  reporter: "",
  workers: [] as string[],
  newWorkerName: "",
  newWorkerPhone: "",
  newWorkerIdCard: "",
  newWorkerSkills: [] as string[],
  headcount: "",
  duration: "全天(1工)",
  hours: "",
  area: "",
  otherArea: "",
  workTags: [] as string[],
  otherWork: "",
  workDetail: "",
  tomorrowPeople: "",
  tomorrowPlan: "",
};

const PASSCODE_STORAGE_KEY = "gm01_labor_key";

export function LaborTodayPage() {
  const formTopRef = useRef<HTMLDivElement>(null);
  const [today, setToday] = useState("");
  const [options, setOptions] = useState<LaborOptions>({
    reporters: [],
    workers: [],
    skills: [],
    durations: ["全天(1工)", "半天(0.5工)", "按小时/加班"],
    areas: ["B3大棚", "B2大棚", "鱼池区", "其他区域"],
    workTags: [],
  });
  const [records, setRecords] = useState<LaborRecordItem[]>([]);
  const [form, setForm] = useState(EMPTY_FORM);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [needPasscode, setNeedPasscode] = useState(false);
  const [passcodeInput, setPasscodeInput] = useState("");

  const getLaborKey = useCallback(() => {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get("k")?.trim();
    if (fromUrl) {
      localStorage.setItem(PASSCODE_STORAGE_KEY, fromUrl);
      return fromUrl;
    }
    return localStorage.getItem(PASSCODE_STORAGE_KEY) ?? "";
  }, []);

  const loadToday = useCallback(async () => {
    setLoading(true);
    setErrorMsg("");
    try {
      const key = getLaborKey();
      const res = await fetch("/api/gm01-labor/today", {
        headers: key ? { "X-Labor-Key": key } : {},
      });
      const data = (await res.json()) as TodayApiResponse;
      if (res.status === 401 || data.needPasscode) {
        setNeedPasscode(true);
        setErrorMsg(data.error || "请输入访问口令");
        return;
      }
      if (!data.ok) {
        setErrorMsg(data.error || "加载失败");
        return;
      }
      setNeedPasscode(false);
      setToday(data.today);
      setOptions(data.options);
      setRecords(data.records);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "网络请求失败");
    } finally {
      setLoading(false);
    }
  }, [getLaborKey]);

  useEffect(() => {
    void loadToday();
  }, [loadToday]);

  const totals = useMemo(() => {
    let headcount = 0;
    let manDays = 0;
    for (const r of records) {
      headcount += r.headcount || 0;
      if (typeof r.manDays === "number") {
        manDays += r.manDays;
      } else if (r.duration === "全天(1工)") {
        manDays += r.headcount;
      } else if (r.duration === "半天(0.5工)") {
        manDays += r.headcount * 0.5;
      } else if (r.duration === "按小时/加班" && typeof r.hours === "number") {
        manDays += (r.headcount * r.hours) / 8;
      }
    }
    return { headcount, manDays: Number(manDays.toFixed(3)) };
  }, [records]);

  const toggleArrayItem = (arr: string[], item: string) =>
    arr.includes(item) ? arr.filter((x) => x !== item) : [...arr, item];

  const handleEditRecord = (r: LaborRecordItem) => {
    setSuccessMsg("");
    setErrorMsg("");
    setForm({
      record_id: r.record_id,
      reporter: r.reporter,
      workers: r.workers,
      newWorkerName: r.newWorkerName,
      newWorkerPhone: r.newWorkerPhone,
      newWorkerIdCard: r.newWorkerIdCard,
      newWorkerSkills: r.newWorkerSkills,
      headcount: String(r.headcount ?? ""),
      duration: r.duration || "全天(1工)",
      hours: r.hours !== null ? String(r.hours) : "",
      area: r.area,
      otherArea: r.otherArea,
      workTags: r.workTags,
      otherWork: r.otherWork,
      workDetail: r.workDetail,
      tomorrowPeople: r.tomorrowPeople !== null ? String(r.tomorrowPeople) : "",
      tomorrowPlan: r.tomorrowPlan,
    });
    formTopRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  const handleCancelEdit = () => {
    setForm(EMPTY_FORM);
    setErrorMsg("");
  };

  const handleDeleteRecord = async (r: LaborRecordItem) => {
    if (!window.confirm(`确定要删除这条记录吗？\n人员：${r.workers.join("、") || `${r.headcount}人`}\n内容：${r.workDetail}`)) {
      return;
    }
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const key = getLaborKey();
      const res = await fetch(`/api/gm01-labor/record?id=${encodeURIComponent(r.record_id)}`, {
        method: "DELETE",
        headers: key ? { "X-Labor-Key": key } : {},
      });
      const data = (await res.json()) as { ok: boolean; error?: string };
      if (!data.ok) {
        setErrorMsg(data.error || "删除失败");
        return;
      }
      if (form.record_id === r.record_id) {
        setForm(EMPTY_FORM);
      }
      setSuccessMsg("已删除该条当日记录");
      await loadToday();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "删除失败");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");
    setSuccessMsg("");

    if (!form.reporter) return setErrorMsg("请选择填写人");
    const hc = Number(form.headcount);
    if (!form.headcount || Number.isNaN(hc) || hc < 0) return setErrorMsg("请填写有效的实际出勤人数");
    if (!form.duration) return setErrorMsg("请选择用工时长");
    let hrs: number | null = null;
    if (form.duration === "按小时/加班") {
      hrs = Number(form.hours);
      if (!form.hours || Number.isNaN(hrs) || hrs <= 0) return setErrorMsg("请填写有效的小时数（可带小数）");
    }
    if (!form.area) return setErrorMsg("请选择工作区域");
    if (form.area === "其他区域" && !form.otherArea.trim()) return setErrorMsg("请填写其他工作区域说明");
    if (!form.workDetail.trim()) return setErrorMsg("请填写工作内容详细说明");

    const tPeople = form.tomorrowPeople.trim() === "" ? null : Number(form.tomorrowPeople);
    if (tPeople !== null && (Number.isNaN(tPeople) || tPeople < 0)) {
      return setErrorMsg("明日预计需要人数格式不正确");
    }

    setSaving(true);
    try {
      const key = getLaborKey();
      const res = await fetch("/api/gm01-labor/save", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(key ? { "X-Labor-Key": key } : {}),
        },
        body: JSON.stringify({
          record_id: form.record_id || undefined,
          reporter: form.reporter,
          workers: form.workers,
          newWorkerName: form.newWorkerName,
          newWorkerPhone: form.newWorkerPhone,
          newWorkerIdCard: form.newWorkerIdCard,
          newWorkerSkills: form.newWorkerSkills,
          headcount: hc,
          duration: form.duration,
          hours: hrs,
          area: form.area,
          otherArea: form.otherArea,
          workTags: form.workTags,
          otherWork: form.otherWork,
          workDetail: form.workDetail,
          tomorrowPeople: tPeople,
          tomorrowPlan: form.tomorrowPlan,
        }),
      });
      const data = (await res.json()) as { ok: boolean; mode?: string; error?: string };
      if (!data.ok) {
        setErrorMsg(data.error || "保存失败");
        return;
      }
      setSuccessMsg(data.mode === "updated" ? "已覆盖更新原记录！" : "已提交新增今日用工记录！");
      setForm(EMPTY_FORM);
      await loadToday();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "提交失败");
    } finally {
      setSaving(false);
    }
  };

  const lightInputCls =
    "bg-white text-slate-900 border-slate-300 placeholder:text-slate-400 focus-visible:ring-emerald-500";
  const lightOutlineBtnCls =
    "bg-white text-slate-800 border-slate-300 hover:bg-slate-100 hover:text-slate-900";

  if (needPasscode) {
    return (
      <div className="min-h-screen bg-slate-100 text-slate-900 flex items-center justify-center p-4">
        <Card className="w-full max-w-sm bg-white text-slate-900 border-slate-200 shadow-sm">
          <CardHeader>
            <CardTitle className="text-lg text-slate-900">光明基地(GM01) · 今日用工填报</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-slate-600">请输入基地访问口令以查看和修改今日用工记录：</p>
            <Input
              type="password"
              placeholder="输入口令"
              className={lightInputCls}
              value={passcodeInput}
              onChange={(e) => setPasscodeInput(e.target.value)}
            />
            {errorMsg && <p className="text-xs text-red-600">{errorMsg}</p>}
            <Button
              className="w-full bg-emerald-600 hover:bg-emerald-700 text-white"
              onClick={() => {
                localStorage.setItem(PASSCODE_STORAGE_KEY, passcodeInput.trim());
                void loadToday();
              }}
            >
              进入
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const showNewWorker = form.workers.includes("其他临时工");
  const showHours = form.duration === "按小时/加班";
  const showOtherArea = form.area === "其他区域";
  const showOtherWork = form.workTags.includes("其他");

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 pb-16">
      <div className="max-w-2xl mx-auto p-3 sm:p-5 space-y-4">
        {/* 顶部状态栏 */}
        <Card className="border-emerald-200 bg-white text-slate-900 shadow-sm">
          <CardContent className="p-4 flex items-center justify-between gap-2">
            <div>
              <h1 className="text-base sm:text-lg font-bold text-slate-900">
                👷 光明基地(GM01) · 今日用工填报与修改
              </h1>
              <p className="text-xs text-slate-500 mt-0.5">
                业务日期：<span className="font-semibold text-slate-700">{today || "加载中..."}</span>（今晚 24:00 前可随时修改覆盖）
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              className={lightOutlineBtnCls}
              onClick={() => void loadToday()}
              disabled={loading}
            >
              <RefreshCw className={`w-4 h-4 mr-1 ${loading ? "animate-spin" : ""}`} />
              刷新
            </Button>
          </CardContent>
        </Card>

        {errorMsg && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {errorMsg}
          </div>
        )}
        {successMsg && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700 flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}

        {/* 上半区：今日已填记录（可直接修改或删除） */}
        <Card className="bg-white text-slate-900 border-slate-200 shadow-sm">
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <CardTitle className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
              <Users className="w-4 h-4 text-emerald-600" />
              今日已提交记录（{records.length} 条 · 共 {totals.headcount} 人次 / {totals.manDays} 人天）
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {loading && records.length === 0 ? (
              <p className="text-xs text-slate-500 py-3 text-center">正在读取今日记录...</p>
            ) : records.length === 0 ? (
              <p className="text-xs text-slate-500 py-3 text-center">今天还没有提交过用工记录，请在下方新增。</p>
            ) : (
              records.map((r) => {
                const isEditingThis = form.record_id === r.record_id;
                const areaDisplay = r.area === "其他区域" && r.otherArea ? r.otherArea : r.area;
                const durDisplay =
                  r.duration === "按小时/加班" && r.hours !== null ? `${r.duration} (${r.hours}小时)` : r.duration;
                return (
                  <div
                    key={r.record_id}
                    className={`rounded-lg border p-3 text-xs space-y-1.5 transition ${
                      isEditingThis ? "border-blue-400 bg-blue-50/70" : "border-slate-200 bg-slate-50"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 hover:bg-emerald-100">
                            {r.reporter || "未注明"}
                          </Badge>
                          <Badge variant="outline" className="bg-white text-slate-700 border-slate-300">
                            {areaDisplay || "未选区域"}
                          </Badge>
                          <Badge variant="outline" className="bg-white text-slate-700 border-slate-300">
                            {durDisplay}
                          </Badge>
                          <span className="font-semibold text-slate-800">{r.headcount} 人</span>
                        </div>
                        <p className="text-slate-700 font-medium">
                          人员：{r.workers.join("、") || "未点选"}
                          {r.newWorkerName ? ` + ${r.newWorkerName}(新)` : ""}
                        </p>
                        <p className="text-slate-600">工作内容：{r.workDetail || r.otherWork || "无"}</p>
                        {(r.tomorrowPeople !== null || r.tomorrowPlan) && (
                          <p className="text-emerald-700">
                            明日计划：{r.tomorrowPeople ?? "?"} 人 — {r.tomorrowPlan || "未写内容"}
                          </p>
                        )}
                      </div>
                      <div className="flex flex-col gap-1.5 shrink-0">
                        <Button
                          type="button"
                          size="sm"
                          variant={isEditingThis ? "default" : "outline"}
                          className={`h-7 px-2 text-xs ${
                            isEditingThis
                              ? "bg-blue-600 hover:bg-blue-700 text-white"
                              : lightOutlineBtnCls
                          }`}
                          onClick={() => handleEditRecord(r)}
                        >
                          <Edit3 className="w-3 h-3 mr-1" />
                          修改
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs text-red-600 hover:text-red-700 hover:bg-red-50"
                          onClick={() => void handleDeleteRecord(r)}
                        >
                          <Trash2 className="w-3 h-3 mr-1" />
                          删除
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        {/* 下半区：新增 / 修改表单 */}
        <div ref={formTopRef} />
        <Card className="bg-white text-slate-900 border-slate-200 shadow-sm">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base font-bold text-slate-900 flex items-center gap-1.5">
                {form.record_id ? (
                  <>
                    <Edit3 className="w-4 h-4 text-blue-600" />
                    <span className="text-blue-700">修改今日已填记录（保存将直接覆盖原行）</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4 text-emerald-600" />
                    <span>新增今日临时工用工记录</span>
                  </>
                )}
              </CardTitle>
              {form.record_id && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="text-slate-600 hover:text-slate-900 hover:bg-slate-100"
                  onClick={handleCancelEdit}
                >
                  <X className="w-4 h-4 mr-1" />
                  取消修改
                </Button>
              )}
            </div>
          </CardHeader>

          <CardContent>
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              {/* 1. 填写人 */}
              <div className="space-y-1.5">
                <label className="text-sm font-medium">
                  1. 填写人 <span className="text-red-500">*</span>
                </label>
                <div className="flex flex-wrap gap-2">
                  {options.reporters.map((name) => (
                    <button
                      key={name}
                      type="button"
                      onClick={() => setForm((f) => ({ ...f, reporter: name }))}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium border transition ${
                        form.reporter === name
                          ? "bg-slate-900 text-white border-slate-900"
                          : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                      }`}
                    >
                      {name}
                    </button>
                  ))}
                </div>
              </div>

              {/* 2. 出勤临时工姓名 */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-sm font-medium">2. 出勤临时工姓名（可多选）</label>
                  <span className="text-xs text-slate-500">已选 {form.workers.length} 项</span>
                </div>
                <div className="flex flex-wrap gap-1.5 max-h-56 overflow-y-auto p-2 rounded-lg border border-slate-200 bg-slate-50/50">
                  {options.workers.map((w) => {
                    const active = form.workers.includes(w);
                    return (
                      <button
                        key={w}
                        type="button"
                        onClick={() =>
                          setForm((f) => ({ ...f, workers: toggleArrayItem(f.workers, w) }))
                        }
                        className={`px-2.5 py-1 rounded-md text-xs border transition ${
                          active
                            ? "bg-emerald-600 text-white border-emerald-600"
                            : "bg-white text-slate-700 border-slate-200 hover:bg-slate-100"
                        }`}
                      >
                        {w}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 条件展开：新增临时工 */}
              {showNewWorker && (
                <div className="p-3 rounded-lg border border-amber-200 bg-amber-50/60 space-y-2.5">
                  <p className="text-xs font-semibold text-amber-800">新临时工信息（提交后自动进入花名册）</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <Input
                      className={lightInputCls}
                      placeholder="新增临时工姓名"
                      value={form.newWorkerName}
                      onChange={(e) => setForm((f) => ({ ...f, newWorkerName: e.target.value }))}
                    />
                    <Input
                      className={lightInputCls}
                      placeholder="联系电话"
                      value={form.newWorkerPhone}
                      onChange={(e) => setForm((f) => ({ ...f, newWorkerPhone: e.target.value }))}
                    />
                  </div>
                  <Input
                    className={lightInputCls}
                    placeholder="身份证号"
                    value={form.newWorkerIdCard}
                    onChange={(e) => setForm((f) => ({ ...f, newWorkerIdCard: e.target.value }))}
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {options.skills.map((s) => {
                      const active = form.newWorkerSkills.includes(s);
                      return (
                        <button
                          key={s}
                          type="button"
                          onClick={() =>
                            setForm((f) => ({
                              ...f,
                              newWorkerSkills: toggleArrayItem(f.newWorkerSkills, s),
                            }))
                          }
                          className={`px-2 py-1 rounded text-xs border ${
                            active ? "bg-amber-600 text-white border-amber-600" : "bg-white text-slate-700 border-slate-200"
                          }`}
                        >
                          {s}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 3. 实际出勤人数 */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-sm font-medium">
                    3. 实际出勤人数 <span className="text-red-500">*</span>
                  </label>
                  <button
                    type="button"
                    className="text-xs text-blue-600 hover:underline"
                    onClick={() => {
                      const count =
                        form.workers.filter((w) => w !== "其他临时工").length +
                        (showNewWorker && form.newWorkerName.trim() ? 1 : 0);
                      setForm((f) => ({ ...f, headcount: String(count) }));
                    }}
                  >
                    一键填入已选人数
                  </button>
                </div>
                <Input
                  type="number"
                  min={0}
                  step={1}
                  className={lightInputCls}
                  placeholder="输入总人数"
                  value={form.headcount}
                  onChange={(e) => setForm((f) => ({ ...f, headcount: e.target.value }))}
                />
              </div>

              {/* 4. 用工时长 & 条件小数小时数 */}
              <div className="space-y-1.5">
                <label className="text-sm font-medium">
                  4. 用工时长 <span className="text-red-500">*</span>
                </label>
                <div className="flex flex-wrap gap-2">
                  {options.durations.map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setForm((f) => ({ ...f, duration: d }))}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium border transition ${
                        form.duration === d
                          ? "bg-slate-900 text-white border-slate-900"
                          : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                      }`}
                    >
                      {d}
                    </button>
                  ))}
                </div>
                {showHours && (
                  <div className="pt-1">
                    <Input
                      type="number"
                      min={0.5}
                      step={0.5}
                      className={lightInputCls}
                      placeholder="输入具体小时数（支持小数，如 4.5、6）"
                      value={form.hours}
                      onChange={(e) => setForm((f) => ({ ...f, hours: e.target.value }))}
                    />
                  </div>
                )}
              </div>

              {/* 5. 工作区域 */}
              <div className="space-y-1.5">
                <label className="text-sm font-medium">
                  5. 工作区域 <span className="text-red-500">*</span>
                </label>
                <div className="flex flex-wrap gap-2">
                  {options.areas.map((a) => (
                    <button
                      key={a}
                      type="button"
                      onClick={() => setForm((f) => ({ ...f, area: a }))}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium border transition ${
                        form.area === a
                          ? "bg-slate-900 text-white border-slate-900"
                          : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                      }`}
                    >
                      {a}
                    </button>
                  ))}
                </div>
                {showOtherArea && (
                  <Input
                    className={lightInputCls}
                    placeholder="请手工填写具体作业地点/区域"
                    value={form.otherArea}
                    onChange={(e) => setForm((f) => ({ ...f, otherArea: e.target.value }))}
                  />
                )}
              </div>

              {/* 6. 工作内容标签 */}
              <div className="space-y-1.5">
                <label className="text-sm font-medium">6. 工作内容标签（可多选）</label>
                <div className="flex flex-wrap gap-2">
                  {options.workTags.map((t) => {
                    const active = form.workTags.includes(t);
                    return (
                      <button
                        key={t}
                        type="button"
                        onClick={() =>
                          setForm((f) => ({ ...f, workTags: toggleArrayItem(f.workTags, t) }))
                        }
                        className={`px-3 py-1.5 rounded-md text-xs border transition ${
                          active
                            ? "bg-emerald-600 text-white border-emerald-600"
                            : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                        }`}
                      >
                        {t}
                      </button>
                    );
                  })}
                </div>
                {showOtherWork && (
                  <Input
                    className={lightInputCls}
                    placeholder="请手工输入其他具体工作内容"
                    value={form.otherWork}
                    onChange={(e) => setForm((f) => ({ ...f, otherWork: e.target.value }))}
                  />
                )}
              </div>

              {/* 7. 工作内容详细说明 */}
              <div className="space-y-1.5">
                <label className="text-sm font-medium">
                  7. 工作内容详细说明 <span className="text-red-500">*</span>
                </label>
                <textarea
                  rows={3}
                  className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400"
                  placeholder="自由填写今日具体做了什么工作"
                  value={form.workDetail}
                  onChange={(e) => setForm((f) => ({ ...f, workDetail: e.target.value }))}
                />
              </div>

              <Separator />

              {/* 8. 明日计划 */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <label className="text-sm font-medium">8. 明日预计人数</label>
                  <Input
                    type="number"
                    min={0}
                    step={1}
                    className={lightInputCls}
                    placeholder="不用工填 0"
                    value={form.tomorrowPeople}
                    onChange={(e) => setForm((f) => ({ ...f, tomorrowPeople: e.target.value }))}
                  />
                </div>
                <div className="sm:col-span-2 space-y-1.5">
                  <label className="text-sm font-medium">9. 明日大概工作内容</label>
                  <Input
                    className={lightInputCls}
                    placeholder="明日具体分工或工作安排"
                    value={form.tomorrowPlan}
                    onChange={(e) => setForm((f) => ({ ...f, tomorrowPlan: e.target.value }))}
                  />
                </div>
              </div>

              <Button
                type="submit"
                className="w-full h-11 text-base bg-emerald-600 hover:bg-emerald-700 text-white"
                disabled={saving}
              >
                {saving
                  ? "正在提交..."
                  : form.record_id
                    ? "保存修改（覆盖原记录）"
                    : "提交新增今日记录"}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
