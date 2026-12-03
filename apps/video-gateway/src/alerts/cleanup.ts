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

/** 定期清理过期临时刷新图（24h）、历史快照（30d）、HLS 分片（7d）及过期指令，防止 R2 与 D1 无限膨胀 */
export async function cleanupExpiredMediaRows(env: Env): Promise<void> {
  const liveCutoff = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const hlsCutoff = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
  const archiveCutoff = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();

  try {
    await pruneExpiredRows(env, "snapshots", "r2_key LIKE 'live-snapshots/%' AND captured_at < ?", [liveCutoff]);
    await pruneExpiredRows(env, "hls_segments", "start_at < ?", [hlsCutoff]);
    await pruneExpiredRows(env, "snapshots", "r2_key LIKE 'snapshots/%' AND captured_at < ?", [archiveCutoff]);
    await env.VIDEO_DB.prepare(
      "DELETE FROM agent_commands WHERE status IN ('completed', 'expired', 'failed') AND created_at < ?",
    )
      .bind(liveCutoff)
      .run();
  } catch (err) {
    console.warn("cleanupExpiredMediaRows failed:", err);
  }
}
