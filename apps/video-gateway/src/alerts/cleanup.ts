import { type Env } from "../types";

async function pruneExpiredRows(
  env: Env,
  table: "snapshots" | "hls_segments",
  whereClause: string,
  bindings: string[],
): Promise<void> {
  const { results } = await env.VIDEO_DB.prepare(
    `SELECT id, r2_key FROM ${table} WHERE ${whereClause} LIMIT 200`,
  )
    .bind(...bindings)
    .all<{ id: number; r2_key: string }>();

  if (results.length === 0) return;
  await env.VIDEO_R2.delete(results.map((r) => r.r2_key));
  const placeholders = results.map(() => "?").join(",");
  await env.VIDEO_DB.prepare(`DELETE FROM ${table} WHERE id IN (${placeholders})`)
    .bind(...results.map((r) => r.id))
    .run();
}

/**
 * 定期清理过期低价值媒体，防止 R2 与 D1 无限膨胀：
 * - 实时刷新图 (live-snapshots/*)：24 小时
 * - HLS 视频分片：7 天
 * - 无人空镜头快照 (person_count = 0)：3 天
 * - 有人作业快照 (person_count > 0)：30 天
 * - 熟人打卡/轨迹抓拍图：14 天（仅删 R2 图片并置空 r2_key，D1 考勤文字记录永久保留）
 * - 陌生人/门禁拦截图：30 天
 */
export async function cleanupExpiredMediaRows(env: Env): Promise<void> {
  const liveCutoff = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const emptySnapCutoff = new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString();
  const hlsCutoff = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
  const knownFaceCutoff = new Date(Date.now() - 14 * 24 * 3600 * 1000).toISOString();
  const archiveCutoff = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();

  try {
    await pruneExpiredRows(env, "snapshots", "r2_key LIKE 'live-snapshots/%' AND captured_at < ?", [liveCutoff]);
    await pruneExpiredRows(env, "hls_segments", "start_at < ?", [hlsCutoff]);
    await pruneExpiredRows(env, "snapshots", "r2_key LIKE 'snapshots/%' AND person_count = 0 AND captured_at < ?", [emptySnapCutoff]);
    await pruneExpiredRows(env, "snapshots", "r2_key LIKE 'snapshots/%' AND person_count > 0 AND captured_at < ?", [archiveCutoff]);

    // 清理过期熟人打卡抓拍图（保留 D1 文字记录用于考勤与轨迹追溯）
    const { results: expiredSightings } = await env.VIDEO_DB.prepare(
      `SELECT sighting_id, r2_key FROM face_sightings
       WHERE r2_key IS NOT NULL AND (
         (is_known = 1 AND detected_at < ?1) OR
         (is_known = 0 AND detected_at < ?2)
       ) LIMIT 200`,
    )
      .bind(knownFaceCutoff, archiveCutoff)
      .all<{ sighting_id: string; r2_key: string }>();

    if (expiredSightings.length > 0) {
      await env.VIDEO_R2.delete(expiredSightings.map((r) => r.r2_key));
      const placeholders = expiredSightings.map(() => "?").join(",");
      await env.VIDEO_DB.prepare(`UPDATE face_sightings SET r2_key = NULL WHERE sighting_id IN (${placeholders})`)
        .bind(...expiredSightings.map((r) => r.sighting_id))
        .run();
    }

    await env.VIDEO_DB.prepare(
      "DELETE FROM agent_commands WHERE status IN ('completed', 'expired', 'failed') AND created_at < ?",
    )
      .bind(liveCutoff)
      .run();
  } catch (err) {
    console.warn("cleanupExpiredMediaRows failed:", err);
  }
}
