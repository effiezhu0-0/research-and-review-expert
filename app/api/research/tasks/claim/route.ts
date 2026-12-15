import { ensureResearchSchema, researchEnv, taskRow } from "../../store";
import { workerSchema } from "../../../workers/session";
import { tokenHash } from "../../identity";

export async function POST(request: Request) {
  await ensureResearchSchema();
  const { workerId = "browser-agent", ownerId, pairToken } = await request.json().catch(() => ({}));
  if (!ownerId || !pairToken) return Response.json({ error: "个人 Worker 尚未配对" }, { status: 401 });
  const { DB } = researchEnv();
  const pair = await DB.prepare("SELECT token_hash FROM research_worker_pairs WHERE owner_id = ?")
    .bind(ownerId).first<{ token_hash: string }>();
  if (!pair || pair.token_hash !== await tokenHash(String(pairToken))) {
    return Response.json({ error: "Worker 配对信息无效，请在看板重新生成" }, { status: 401 });
  }
  await workerSchema();
  const connection = await DB.prepare("SELECT worker_id,last_seen,chrome_ready,ai_state,config_version,ack_version FROM worker_connection WHERE owner_id=?").bind(ownerId).first<{worker_id:string;last_seen:number;chrome_ready:number;ai_state:string;config_version:string;ack_version:string}>();
  if(connection && (connection.worker_id!==workerId || !connection.chrome_ready || connection.ai_state!=="ready" || !connection.config_version || connection.config_version!==connection.ack_version || Date.now()-connection.last_seen>20000)) return new Response(null,{status:204});
  if(connection) await DB.prepare("UPDATE research_tasks SET status='failed',error='此前采集助手中断，请重新发起采集',worker_id=NULL,updated_at=? WHERE owner_id=? AND status='running' AND updated_at < ?").bind(new Date().toISOString(),ownerId,new Date(Date.now()-90000).toISOString()).run();
  const candidate = await DB.prepare(
    `SELECT * FROM research_tasks
     WHERE status = 'queued' AND owner_id = ? AND NOT EXISTS (SELECT 1 FROM research_tasks running WHERE running.owner_id = research_tasks.owner_id AND running.status = 'running')
       AND json_extract(COALESCE(activity, '{}'), '$.executionRequested') = 1
     ORDER BY updated_at ASC LIMIT 1`
  ).bind(ownerId).first<Record<string, unknown>>();
  if (!candidate) return new Response(null, { status: 204 });

  const now = new Date().toISOString();
  const updated = await DB.prepare(
    "UPDATE research_tasks SET status = 'running', worker_id = ?, attempts = attempts + 1, updated_at = ? WHERE id = ? AND status = 'queued' AND NOT EXISTS (SELECT 1 FROM research_tasks running WHERE running.owner_id=research_tasks.owner_id AND running.status='running')"
  ).bind(workerId, now, candidate.id).run();
  if (!updated.meta.changes) return new Response(null, { status: 409 });
  return Response.json({ task: taskRow({ ...candidate, status: "running", worker_id: workerId, updated_at: now }) });
}
