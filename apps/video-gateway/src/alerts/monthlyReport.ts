import { type Env, nowIsoUtc } from "../types";
import { ensureFactoryCalendarDay } from "./factoryCalendar";
import { getAlertState, upsertAlertState } from "./healthCheck";

const WEEKDAY_CN = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

const PUNCH_LABEL: Record<string, string> = {
  am_in: "上午上班",
  am_out: "上午下班",
  pm_in: "下午上班",
  pm_out: "下午下班",
  overtime_in: "晚间开始",
  overtime_out: "晚间结束",
};

const LEAVE_LABEL: Record<string, string> = {
  other: "基础月休",
  comp_off: "往期调休",
  personal: "事假",
  sick: "病假",
  annual: "年假",
};

function toCst(isoUtc: string): { dateStr: string; hhmm: string; minsOfDay: number; ms: number } {
  const ms = Date.parse(isoUtc);
  const cst = new Date(ms + 8 * 3600_000);
  const h = cst.getUTCHours();
  const m = cst.getUTCMinutes();
  return {
    dateStr: cst.toISOString().slice(0, 10),
    hhmm: `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`,
    minsOfDay: h * 60 + m,
    ms,
  };
}

function csvCell(val: string | number | null | undefined): string {
  const s = val === null || val === undefined ? "" : String(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export interface MonthlyEmployeeSummary {
  personId: string;
  personName: string;
  joinedAt: string;
  yearMonth: string;
  daysInMonth: number;
  baseRestDays: number;
  actualRestHours: number;
  usedCompHours: number;
  leaveHours: number;
  normalWorkHours: number;
  extraWorkHours: number;
  totalWorkHours: number;
  monthDeltaHours: number;
  cumulativeCompHours: number;
  lateCount: number;
  earlyCount: number;
}

export function reportR2Key(yearMonth: string): string {
  return `attendance-reports/${yearMonth}/attendance_report_${yearMonth}.csv`;
}

/**
 * 生成指定月份 (YYYY-MM) 的财务核对用考勤 CSV 报表（UTF-8 BOM，Excel 直接打开不乱码），
 * 仅客观记录出勤、迟到、早退、休息/调休与事由，不计算工资；并上传至 R2。
 */
export async function buildAndStoreMonthlyReport(
  env: Env,
  siteId: string,
  yearMonth: string,
): Promise<{ r2Key: string; summaries: MonthlyEmployeeSummary[] }> {
  if (!/^\d{4}-\d{2}$/.test(yearMonth)) {
    throw new Error(`无效月份: ${yearMonth}`);
  }
  const [yStr, mStr] = yearMonth.split("-");
  const daysInMonth = new Date(Date.UTC(Number(yStr), Number(mStr), 0)).getUTCDate();
  const monthStart = `${yearMonth}-01`;
  const monthEnd = `${yearMonth}-${String(daysInMonth).padStart(2, "0")}`;

  const { results: staffRows } = await env.VIDEO_DB.prepare(
    `SELECT person_id, name, joined_at, monthly_rest_days
     FROM staff_faces
     WHERE site_id = ?1
       AND attendance_enabled = 1
       AND joined_at IS NOT NULL
       AND COALESCE(status, 'active') = 'active'
     ORDER BY name ASC`,
  )
    .bind(siteId)
    .all<{ person_id: string; name: string; joined_at: string; monthly_rest_days: number | null }>();

  const summaries: MonthlyEmployeeSummary[] = [];
  const detailRows: string[][] = [];
  const punchRows: string[][] = [];

  for (const s of staffRows ?? []) {
    const baseRestDays = Math.max(0, Number(s.monthly_rest_days ?? 4));
    const startUtc = new Date(Date.parse(`${monthStart}T00:00:00.000+08:00`)).toISOString();
    const endUtc = new Date(Date.parse(`${monthEnd}T23:59:59.999+08:00`)).toISOString();

    const [recRes, leaveRes, sightRes, prevBalRow, compUsedSinceStartRow, confirmedMonthRow] = await Promise.all([
      env.VIDEO_DB.prepare(
        `SELECT work_date, punch_type, punch_at, punch_source, note
         FROM attendance_records
         WHERE site_id = ?1 AND person_id = ?2 AND work_date >= ?3 AND work_date <= ?4
         ORDER BY work_date ASC, punch_at ASC`,
      )
        .bind(siteId, s.person_id, monthStart, monthEnd)
        .all<{ work_date: string; punch_type: string; punch_at: string; punch_source: string; note: string | null }>(),
      env.VIDEO_DB.prepare(
        `SELECT leave_date, period, hours, leave_type, reason
         FROM attendance_leaves
         WHERE site_id = ?1 AND person_id = ?2 AND leave_date >= ?3 AND leave_date <= ?4
         ORDER BY leave_date ASC`,
      )
        .bind(siteId, s.person_id, monthStart, monthEnd)
        .all<{ leave_date: string; period: string; hours: number; leave_type: string; reason: string | null }>(),
      env.VIDEO_DB.prepare(
        `SELECT detected_at
         FROM face_sightings
         WHERE site_id = ?1 AND person_id = ?2 AND is_known = 1 AND detected_at >= ?3 AND detected_at <= ?4
         ORDER BY detected_at ASC`,
      )
        .bind(siteId, s.person_id, startUtc, endUtc)
        .all<{ detected_at: string }>(),
      env.VIDEO_DB.prepare(
        `SELECT COALESCE(SUM(delta_hours), 0) AS total_delta
         FROM attendance_monthly_balances
         WHERE site_id = ?1 AND person_id = ?2 AND year_month <= ?3 AND status = 'confirmed'`,
      )
        .bind(siteId, s.person_id, yearMonth)
        .first<{ total_delta: number }>(),
      env.VIDEO_DB.prepare(
        `SELECT COALESCE(SUM(hours), 0) AS used_hours
         FROM attendance_leaves
         WHERE site_id = ?1 AND person_id = ?2 AND leave_type = 'comp_off' AND leave_date <= ?3`,
      )
        .bind(siteId, s.person_id, monthEnd)
        .first<{ used_hours: number }>(),
      env.VIDEO_DB.prepare(
        `SELECT standard_work_hours, actual_work_hours, delta_hours
         FROM attendance_monthly_balances
         WHERE site_id = ?1 AND person_id = ?2 AND year_month = ?3 AND status = 'confirmed'
         LIMIT 1`,
      )
        .bind(siteId, s.person_id, yearMonth)
        .first<{ standard_work_hours: number; actual_work_hours: number; delta_hours: number }>(),
    ]);

    const recs = recRes.results ?? [];
    const leaves = leaveRes.results ?? [];
    const sightings = sightRes.results ?? [];

    let actualRestHours = 0;
    let usedCompHours = 0;
    let leaveHours = 0;
    for (const lv of leaves) {
      const h = Number(lv.hours || 0);
      if (lv.leave_type === "other") actualRestHours += h;
      else if (lv.leave_type === "comp_off") usedCompHours += h;
      else leaveHours += h;

      const wd = WEEKDAY_CN[new Date(Date.parse(`${lv.leave_date}T00:00:00.000Z`)).getUTCDay()] ?? "";
      const periodTxt = lv.period === "full_day" ? "全天" : lv.period === "am" ? "上午" : lv.period === "pm" ? "下午" : "时段";
      detailRows.push([
        lv.leave_date,
        wd,
        s.name,
        LEAVE_LABEL[lv.leave_type] || "休息",
        periodTxt,
        String(h),
        lv.reason || "",
      ]);
    }

    const recsByDate = new Map<string, typeof recs>();
    for (const r of recs) {
      const arr = recsByDate.get(r.work_date) ?? [];
      arr.push(r);
      recsByDate.set(r.work_date, arr);
      const t = toCst(r.punch_at);
      punchRows.push([
        r.work_date,
        s.name,
        PUNCH_LABEL[r.punch_type] || r.punch_type,
        t.hhmm,
        r.punch_source === "manual_makeup" ? "人工补卡" : "视频自动",
        r.note || "",
      ]);
    }

    const leavesByDate = new Map<string, typeof leaves>();
    for (const lv of leaves) {
      const arr = leavesByDate.get(lv.leave_date) ?? [];
      arr.push(lv);
      leavesByDate.set(lv.leave_date, arr);
    }

    const sightByDate = new Map<string, number[]>();
    for (const sg of sightings) {
      const t = toCst(sg.detected_at);
      const arr = sightByDate.get(t.dateStr) ?? [];
      arr.push(t.ms);
      sightByDate.set(t.dateStr, arr);
    }

    let normalHours = 0;
    let extraHours = 0;
    let lateCount = 0;
    let earlyCount = 0;

    for (let day = 1; day <= daysInMonth; day += 1) {
      const dStr = `${yearMonth}-${String(day).padStart(2, "0")}`;
      if (dStr < s.joined_at) continue;
      const wd = WEEKDAY_CN[new Date(Date.parse(`${dStr}T00:00:00.000Z`)).getUTCDay()] ?? "";
      const dayRecs = recsByDate.get(dStr) ?? [];
      const dayLeaves = leavesByDate.get(dStr) ?? [];
      const daySights = sightByDate.get(dStr) ?? [];

      const hasFullLeave = dayLeaves.some((l) => l.period === "full_day");
      const hasAmLeave = hasFullLeave || dayLeaves.some((l) => l.period === "am");
      const hasPmLeave = hasFullLeave || dayLeaves.some((l) => l.period === "pm");

      let amIn: { mins: number; hhmm: string } | null = null;
      let amOut: { mins: number; hhmm: string } | null = null;
      let pmIn: { mins: number; hhmm: string } | null = null;
      let pmOut: { mins: number; hhmm: string } | null = null;
      const otIns: number[] = [];
      const otOuts: number[] = [];
      const otNotes = new Set<string>();

      for (const r of dayRecs) {
        const t = toCst(r.punch_at);
        if (r.punch_type === "am_in" && (!amIn || t.minsOfDay < amIn.mins)) amIn = { mins: t.minsOfDay, hhmm: t.hhmm };
        if (r.punch_type === "am_out" && (!amOut || t.minsOfDay > amOut.mins)) amOut = { mins: t.minsOfDay, hhmm: t.hhmm };
        if (r.punch_type === "pm_in" && (!pmIn || t.minsOfDay < pmIn.mins)) pmIn = { mins: t.minsOfDay, hhmm: t.hhmm };
        if (r.punch_type === "pm_out" && (!pmOut || t.minsOfDay > pmOut.mins)) pmOut = { mins: t.minsOfDay, hhmm: t.hhmm };
        if (r.punch_type === "overtime_in") {
          otIns.push(t.ms);
          if (r.note) otNotes.add(r.note);
        }
        if (r.punch_type === "overtime_out") {
          otOuts.push(t.ms);
          if (r.note) otNotes.add(r.note);
        }
      }

      if (!hasAmLeave && (amIn || amOut)) normalHours += 4.5;
      if (!hasPmLeave && (pmIn || pmOut)) normalHours += 3.5;

      // 兜底早退
      if (!amOut && !hasAmLeave && amIn) {
        const amPts = daySights.map((ms) => toCst(new Date(ms).toISOString())).filter((p) => p.minsOfDay >= 270 && p.minsOfDay < 700);
        const lastAm = amPts[amPts.length - 1];
        if (lastAm && lastAm.minsOfDay - amIn.mins >= 10) amOut = { mins: lastAm.minsOfDay, hhmm: lastAm.hhmm };
      }
      if (!pmOut && !hasPmLeave && pmIn) {
        const pmPts = daySights.map((ms) => toCst(new Date(ms).toISOString())).filter((p) => p.minsOfDay >= 780 && p.minsOfDay < 1060);
        const lastPm = pmPts[pmPts.length - 1];
        if (lastPm && lastPm.minsOfDay - pmIn.mins >= 10) pmOut = { mins: lastPm.minsOfDay, hhmm: lastPm.hhmm };
      }

      let amLateAllow = 0;
      let amEarlyAllow = 0;
      let pmLateAllow = 0;
      let pmEarlyAllow = 0;
      for (const lv of dayLeaves) {
        if (lv.period !== "hours") continue;
        const m = Math.round(Number(lv.hours || 0) * 60);
        const r = lv.reason || "";
        if (r.includes("上午晚来")) amLateAllow += m;
        else if (r.includes("上午早走")) amEarlyAllow += m;
        else if (r.includes("下午晚来")) pmLateAllow += m;
        else if (r.includes("下午早走")) pmEarlyAllow += m;
      }

      if (!hasAmLeave && amIn && amIn.mins > 7 * 60 + 10 + amLateAllow) {
        lateCount += 1;
        detailRows.push([dStr, wd, s.name, "迟到", `上午 ${amIn.hhmm}`, "", "超出 07:10 弹性窗口"]);
      }
      if (!hasAmLeave && amOut && amOut.mins < 11 * 60 + 20 - amEarlyAllow) {
        earlyCount += 1;
        detailRows.push([dStr, wd, s.name, "早退", `上午 ${amOut.hhmm}`, "", "早于 11:20 下班窗口"]);
      }
      if (!hasPmLeave && pmIn && pmIn.mins > 14 * 60 + 10 + pmLateAllow) {
        lateCount += 1;
        detailRows.push([dStr, wd, s.name, "迟到", `下午 ${pmIn.hhmm}`, "", "超出 14:10 弹性窗口"]);
      }
      if (!hasPmLeave && pmOut && pmOut.mins < 17 * 60 + 20 - pmEarlyAllow) {
        earlyCount += 1;
        detailRows.push([dStr, wd, s.name, "早退", `下午 ${pmOut.hhmm}`, "", "早于 17:20 下班窗口"]);
      }

      const otPairs = Math.min(otIns.length, otOuts.length);
      for (let i = 0; i < otPairs; i += 1) {
        const durH = Math.round(((otOuts[i]! - otIns[i]!) / 3600_000) * 10) / 10;
        if (durH > 0) {
          extraHours += durH;
          const sHhmm = toCst(new Date(otIns[i]!).toISOString()).hhmm;
          const eHhmm = toCst(new Date(otOuts[i]!).toISOString()).hhmm;
          detailRows.push([dStr, wd, s.name, "晚间工作", `${sHhmm}~${eHhmm}`, String(durH), Array.from(otNotes).join("；")]);
        }
      }
    }

    const totalWorkHours = confirmedMonthRow ? Number(confirmedMonthRow.actual_work_hours) : Math.round((normalHours + extraHours) * 10) / 10;
    const stdHours = confirmedMonthRow ? Number(confirmedMonthRow.standard_work_hours) : Math.round((daysInMonth - baseRestDays) * 8 * 10) / 10;
    const monthDeltaHours = confirmedMonthRow ? Number(confirmedMonthRow.delta_hours) : Math.round((totalWorkHours - stdHours) * 10) / 10;
    const cumulativeCompHours = Math.max(
      0,
      Math.round((Number(prevBalRow?.total_delta ?? 0) - Number(compUsedSinceStartRow?.used_hours ?? 0)) * 10) / 10,
    );

    summaries.push({
      personId: s.person_id,
      personName: s.name,
      joinedAt: s.joined_at,
      yearMonth,
      daysInMonth,
      baseRestDays,
      actualRestHours: Math.round(actualRestHours * 10) / 10,
      usedCompHours: Math.round(usedCompHours * 10) / 10,
      leaveHours: Math.round(leaveHours * 10) / 10,
      normalWorkHours: Math.round(normalHours * 10) / 10,
      extraWorkHours: Math.round(extraHours * 10) / 10,
      totalWorkHours,
      monthDeltaHours,
      cumulativeCompHours,
      lateCount,
      earlyCount,
    });
  }

  detailRows.sort((a, b) => (a[0] ?? "").localeCompare(b[0] ?? ""));

  const lines: string[] = [];
  lines.push(`光明基地考勤月度核算明细表 (${yearMonth})（注：本表仅客观记录出勤与休息情况，不计算工资）`);
  lines.push("");
  lines.push("【一、月度考勤汇总表】");
  lines.push(
    [
      "姓名",
      "入职日期",
      "统计月份",
      "当月天数",
      "基础月休额度(天)",
      "实际月休(小时)",
      "使用调休(小时)",
      "请假(小时)",
      "白天出勤(小时)",
      "晚间工作(小时)",
      "总在厂工时(小时)",
      "当月结余(小时)",
      "累计可调休余额(小时)",
      "迟到(次)",
      "早退(次)",
    ].join(","),
  );
  for (const row of summaries) {
    lines.push(
      [
        row.personName,
        row.joinedAt,
        row.yearMonth,
        row.daysInMonth,
        row.baseRestDays,
        row.actualRestHours,
        row.usedCompHours,
        row.leaveHours,
        row.normalWorkHours,
        row.extraWorkHours,
        row.totalWorkHours,
        row.monthDeltaHours,
        row.cumulativeCompHours,
        row.lateCount,
        row.earlyCount,
      ]
        .map(csvCell)
        .join(","),
    );
  }

  lines.push("");
  lines.push("【二、休息 / 调休 / 请假 / 晚间工作 / 迟到早退明细】");
  lines.push(["日期", "星期", "姓名", "类型", "时段/时间", "时长(小时)", "具体事由与备注"].join(","));
  for (const d of detailRows) {
    lines.push(d.map(csvCell).join(","));
  }

  lines.push("");
  lines.push("【三、每日考勤打卡流水】");
  lines.push(["日期", "姓名", "班次", "北京时间", "来源", "备注"].join(","));
  for (const p of punchRows) {
    lines.push(p.map(csvCell).join(","));
  }

  // 加 UTF-8 BOM 确保 Windows Excel 直接双击打开不乱码
  const csvContent = `\uFEFF${lines.join("\r\n")}`;
  const key = reportR2Key(yearMonth);
  await env.VIDEO_R2.put(key, csvContent, {
    httpMetadata: {
      contentType: "text/csv; charset=utf-8",
    },
  });

  return { r2Key: key, summaries };
}

/** 生成指定月份报表存入 R2，并向财务群机器人发送一次月度考勤卡片（受 alert_states 幂等保护，每月不重复发送） */
export async function sendFinanceMonthlyReportCard(
  env: Env,
  siteId: string,
  yearMonth: string,
  nowIso: string,
): Promise<{ sent: boolean; r2Key: string; reason?: string }> {
  const webhookUrl = (env.FINANCE_ATTENDANCE_WEBHOOK_URL || "").trim();
  if (!webhookUrl) {
    return { sent: false, r2Key: reportR2Key(yearMonth), reason: "missing FINANCE_ATTENDANCE_WEBHOOK_URL" };
  }

  const reportKey = `attendance_finance_monthly_report:${siteId}:${yearMonth}`;
  const prev = await getAlertState(env.VIDEO_DB, reportKey);
  if (prev?.status === "firing") {
    return { sent: false, r2Key: reportR2Key(yearMonth), reason: "already_sent" };
  }

  const { r2Key, summaries } = await buildAndStoreMonthlyReport(env, siteId, yearMonth);
  const downloadUrl = `https://ops.guoshu.dev/report?month=${encodeURIComponent(yearMonth)}`;

  const summaryLines = summaries.map(
    (s) =>
      `- **${s.personName}**：在厂 ${s.totalWorkHours}h（月休 ${s.actualRestHours}h / 请假 ${s.leaveHours}h / 迟到 ${s.lateCount} 次 / 早退 ${s.earlyCount} 次 / 累计可调休 ${s.cumulativeCompHours}h）`,
  );

  const res = await fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({
      msg_type: "interactive",
      card: {
        config: { wide_screen_mode: true },
        header: {
          template: "blue",
          title: { tag: "plain_text", content: `📊 ${yearMonth} 月度考勤明细表已生成（供财务核算）` },
        },
        elements: [
          {
            tag: "markdown",
            content: [
              `**${yearMonth}** 正式员工考勤报表已生成并存档：`,
              ...summaryLines,
              `> 说明：本报表仅客观记录出勤、迟到、早退与休息/调休事由，不计算工资。仅限正式员工登录后下载。`,
            ].join("\n"),
          },
          {
            tag: "action",
            actions: [
              {
                tag: "button",
                text: { tag: "plain_text", content: `📥 下载 ${yearMonth} 考勤明细表 (CSV)` },
                type: "primary",
                url: downloadUrl,
              },
            ],
          },
        ],
      },
    }),
    signal: AbortSignal.timeout(5000),
  });

  if (res.ok) {
    await upsertAlertState(env.VIDEO_DB, {
      alertKey: reportKey,
      siteId,
      alertType: "attendance_finance_monthly_report",
      status: "firing",
      lastTriggeredAt: nowIso,
      lastNotifiedAt: nowIso,
      lastResolvedAt: null,
      lastMessage: `sent ${r2Key}`,
      updatedAt: nowIso,
    });
    return { sent: true, r2Key };
  }
  return { sent: false, r2Key, reason: `webhook status ${res.status}` };
}

/** 每月第一个工作日 09:00~09:20（东八区北京时间）自动生成上月考勤报表存入 R2 并推送给财务群机器人 */
export async function maybeSendFinanceMonthlyReport(
  env: Env,
  siteId: string,
  dateStr: string,
  minsOfDay: number,
  nowIso: string,
): Promise<void> {
  if (minsOfDay < 9 * 60 || minsOfDay > 9 * 60 + 20) return;

  const [yStr, mStr, dStr] = dateStr.split("-");
  const year = Number(yStr);
  const month = Number(mStr);
  const dayNum = Number(dStr);

  // 检查今天是否为本月第一个工作日（月休4天灵活排班，排除法定节假日/厂休即可）
  const todayCal = await ensureFactoryCalendarDay(env.VIDEO_DB, dateStr);
  if (todayCal.day_type === "statutory_holiday" || todayCal.day_type === "company_holiday") return;

  for (let d = 1; d < dayNum; d += 1) {
    const prevDate = `${yStr}-${mStr}-${String(d).padStart(2, "0")}`;
    const cal = await ensureFactoryCalendarDay(env.VIDEO_DB, prevDate);
    if (cal.day_type !== "statutory_holiday" && cal.day_type !== "company_holiday") {
      return;
    }
  }

  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevYm = `${prevYear}-${String(prevMonth).padStart(2, "0")}`;

  await sendFinanceMonthlyReportCard(env, siteId, prevYm, nowIso);
}
