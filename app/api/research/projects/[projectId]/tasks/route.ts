import { ensureResearchSchema, researchEnv } from "../../../store";
import { researchOwner } from "../../../identity";

export async function GET(request: Request, context: { params: Promise<{ projectId: string }> }) {
  await ensureResearchSchema();
  const { projectId } = await context.params;
  let owner;
  try { owner = await researchOwner(request); } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "无法识别当前使用者" }, { status: 401 });
  }
  const { DB } = researchEnv();
  const result = await DB.prepare(`SELECT t.id, t.created_at, t.payload, t.activity FROM research_project_tasks p
    JOIN research_tasks t ON t.id = p.task_id
    WHERE p.project_id = ? AND p.owner_id = ? AND t.owner_id = ?
    ORDER BY t.created_at DESC`).bind(projectId, owner.id, owner.id).all<{ id: string; created_at: string; payload: string; activity?: string | null }>();
  const tasks = (result.results as Array<{ id: string; created_at: string; payload: string; activity?: string | null }>).map((task) => {
    let project: Record<string, unknown> = {};
    let activity: Record<string, unknown> = {};
    try { project = JSON.parse(task.payload || "{}"); } catch { /* retain the task association */ }
    try { activity = JSON.parse(task.activity || "{}"); } catch { /* use direction labels from saved references */ }
    const activityDirections = Array.isArray(activity.visualTrendQueries) ? activity.visualTrendQueries : [];
    const projectDirections = Array.isArray(project.visualDirections) ? project.visualDirections : [];
    const directions = activityDirections.length ? activityDirections : projectDirections;
    return {
      id: task.id,
      createdAt: task.created_at,
      mode: String(project.researchMode || ""),
      directions: directions.map((item: unknown) => typeof item === "string" ? item : String((item as { label?: unknown })?.label || "")).filter(Boolean),
      officialTrendReport: activity.officialTrendReport && typeof activity.officialTrendReport === "object"
        ? activity.officialTrendReport
        : null,
    };
  });
  return Response.json({ taskIds: tasks.map((task: ProjectTaskSummary) => task.id), tasks });
}

export async function DELETE(request: Request, context: { params: Promise<{ projectId: string }> }) {
  await ensureResearchSchema();
  const { projectId } = await context.params;
  let owner;
  try { owner = await researchOwner(request); } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "无法识别当前使用者" }, { status: 401 });
  }
  const { DB } = researchEnv();
  const body = await request.json().catch(() => ({}));
  const taskIds = [...new Set((Array.isArray(body.taskIds) ? body.taskIds : []).map((id: unknown) => String(id).trim()).filter(Boolean))].slice(0, 100);
  const linkedTasks = "id IN (SELECT task_id FROM research_project_tasks WHERE project_id = ? AND owner_id = ?)";
  const suppliedTasks = taskIds.length ? ` OR id IN (${taskIds.map(() => "?").join(",")})` : "";
  const now = new Date().toISOString();
  const result = await DB.prepare(`UPDATE research_tasks
    SET status = 'cancelled', error = '项目已删除，采集已停止', blocked_source = NULL, action_url = NULL,
        worker_id = NULL, updated_at = ?
    WHERE (${linkedTasks}${suppliedTasks})
      AND owner_id = ? AND status IN ('queued', 'running', 'awaiting_competitor_confirmation', 'awaiting_visual_confirmation', 'needs_login')`)
    .bind(now, projectId, owner.id, ...taskIds, owner.id).run();
  // A removed project must no longer own research runs. Keep completed research
  // records in storage, but detach them from this project so a future project
  // with the same display name cannot inherit them.
  await DB.prepare("DELETE FROM research_project_tasks WHERE project_id = ? AND owner_id = ?")
    .bind(projectId, owner.id).run();
  return Response.json({ projectId, cancelledCount: result.meta.changes || 0 });
}

type ProjectTaskSummary = { id: string; createdAt: string; mode: string; directions: string[] };
