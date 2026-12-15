import { taskAccess } from "../../taskAccess";
import { ensureResearchSchema, researchEnv, taskRow } from "../../store";
import { uniqueCandidates } from "../../candidate-dedupe";
import { researchOwner } from "../../identity";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  await ensureResearchSchema();
  const { id } = await context.params;
  if (!await taskAccess(request, id)) return Response.json({error:"任务不存在或无访问权限"},{status:404});
  const row = await researchEnv().DB.prepare("SELECT * FROM research_tasks WHERE id = ?")
    .bind(id).first<Record<string, unknown>>();
  if (!row) return Response.json({ error: "Task not found" }, { status: 404 });
  const count = await researchEnv().DB.prepare(
    "SELECT COUNT(*) AS count FROM research_evidence WHERE task_id = ?"
  ).bind(id).first<{ count: number }>();
  const candidateRows = await researchEnv().DB.prepare(
    "SELECT * FROM research_candidates WHERE task_id = ? AND excluded = 0 ORDER BY relevance DESC, captured_at DESC"
  ).bind(id).all<Record<string, unknown>>();
  const candidateCount = uniqueCandidates(candidateRows.results || []).length;
  return Response.json({
    task: taskRow(row),
    evidenceCount: count?.count || 0,
    candidateCount,
  });
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  await ensureResearchSchema();
  const { id } = await context.params;
  if (!await taskAccess(request, id)) return Response.json({error:"任务不存在或无访问权限"},{status:404});
  const { status, error = null, blockedSource = null, actionUrl = null, activity = null } = await request.json();
  if (!["queued", "running", "awaiting_competitor_confirmation", "awaiting_visual_confirmation", "completed", "failed", "needs_login"].includes(status)) {
    return Response.json({ error: "Invalid status" }, { status: 400 });
  }
  const pauseRequested = activity?.pauseRequested === true;
  const result = await researchEnv().DB.prepare(
    "UPDATE research_tasks SET status = ?, error = ?, blocked_source = ?, action_url = ?, activity = ?, worker_id = CASE WHEN ? = 'queued' OR ? = 1 THEN NULL ELSE worker_id END, updated_at = ? WHERE id = ? AND status != 'cancelled' AND NOT (status = 'awaiting_visual_confirmation' AND json_extract(activity, '$.pauseRequested') = 1 AND NOT (? = 'queued' AND json_extract(?, '$.executionRequested') = 1) AND NOT (? = 'awaiting_visual_confirmation' AND json_extract(?, '$.pauseRequested') = 1))"
  ).bind(status, error, blockedSource, actionUrl, activity ? JSON.stringify(activity) : null, status, pauseRequested ? 1 : 0, new Date().toISOString(), id, status, activity ? JSON.stringify(activity) : "{}", status, activity ? JSON.stringify(activity) : "{}").run();
  if (!result.meta.changes) return Response.json({ error: "Task cancelled" }, { status: 409 });
  return Response.json({ id, status, error, blockedSource, actionUrl, activity });
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  await ensureResearchSchema();
  const { id } = await context.params;
  if (!await taskAccess(request, id)) return Response.json({ error: "任务不存在或无访问权限" }, { status: 404 });
  let owner;
  try { owner = await researchOwner(request); } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "无法识别当前使用者" }, { status: 401 });
  }
  const { action } = await request.json().catch(() => ({}));
  if (action !== "resume" && action !== "restart") return Response.json({ error: "无效的采集操作" }, { status: 400 });
  const { DB } = researchEnv();
  const stopped = "id = ? AND owner_id = ? AND status = 'cancelled' AND error = '用户已取消采集'";
  const now = new Date().toISOString();
  const reset = action === "restart";
  const updates = reset ? ["research_candidates", "research_evidence", "research_visual_samples"].map((table) =>
    DB.prepare(`DELETE FROM ${table} WHERE task_id = ? AND EXISTS (SELECT 1 FROM research_tasks WHERE ${stopped})`).bind(id, id, owner.id)
  ) : [];
  const results = await DB.batch([...updates, DB.prepare(`UPDATE research_tasks SET status = 'queued', error = NULL,
    activity = json_set(CASE WHEN ? = 1 THEN '{}' ELSE COALESCE(activity, '{}') END,
      '$.executionRequested', json('true'), '$.pauseRequested', json('false'),
      '$.resumeCollection', json(?), '$.executionRequestedAt', ?), updated_at = ?
    WHERE ${stopped}`).bind(reset ? 1 : 0, reset ? "false" : "true", now, now, id, owner.id)]);
  if (!results.at(-1)?.meta.changes) return Response.json({ error: "任务已更新或无法重新启动" }, { status: 409 });
  return Response.json({ status: "queued" });
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  await ensureResearchSchema();
  const { id } = await context.params;
  if (!await taskAccess(request, id)) return Response.json({error:"任务不存在或无访问权限"},{status:404});
  let owner;
  try { owner = await researchOwner(request); } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "无法识别当前使用者" }, { status: 401 });
  }
  const result = await researchEnv().DB.prepare(`UPDATE research_tasks
    SET status = 'cancelled', error = '用户已取消采集', blocked_source = NULL, action_url = NULL,
        worker_id = NULL, updated_at = ?
    WHERE id = ? AND owner_id = ? AND status IN ('queued', 'running', 'awaiting_competitor_confirmation', 'awaiting_visual_confirmation', 'needs_login')`)
    .bind(new Date().toISOString(), id, owner.id).run();
  if (!result.meta.changes) return Response.json({ error: "任务不存在或已结束" }, { status: 409 });
  return Response.json({ id, status: "cancelled" });
}
