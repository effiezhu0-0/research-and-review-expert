import { taskAccess } from "../../../taskAccess";
import { ensureResearchSchema, researchEnv } from "../../../store";

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  await ensureResearchSchema();
  const { id } = await context.params;
  if (!await taskAccess(request, id)) return Response.json({ error: "任务不存在或无访问权限" }, { status: 404 });
  const body = await request.json().catch(() => null);
  if (!Array.isArray(body?.names) || !body.names.length || body.names.some((name: unknown) => typeof name !== "string")) {
    return Response.json({ error: "请选择官方趋势来源" }, { status: 400 });
  }
  const { DB } = researchEnv();
  const row = await DB.prepare("SELECT activity, status FROM research_tasks WHERE id = ?")
    .bind(id).first<{ activity: string; status: string }>();
  if (!row) return Response.json({ error: "任务不存在" }, { status: 404 });
  if (["queued", "running"].includes(row.status)) return Response.json({ error: "请等待采集结束后管理官方趋势" }, { status: 409 });
  const activity = JSON.parse(row.activity || "{}");
  const report = activity.officialTrendReport;
  if (!report || JSON.stringify(report) !== JSON.stringify(body.expectedReport)) {
    return Response.json({ error: "官方趋势已更新，请刷新后重试" }, { status: 409 });
  }
  report.sources = report.sources.filter((source: { name: string }) => !body.names.includes(source.name));
  const result = await DB.prepare("UPDATE research_tasks SET activity = ?, updated_at = ? WHERE id = ? AND activity = ? AND status = ?")
    .bind(JSON.stringify(activity), new Date().toISOString(), id, row.activity, row.status).run();
  if (!result.meta.changes) return Response.json({ error: "官方趋势已更新，请刷新后重试" }, { status: 409 });
  return Response.json({ report });
}
