import { researchOwner } from "../../research/identity";
import { json, workerSchema } from "../session";
export async function GET(request: Request) {
  let owner;
  try { owner = await researchOwner(request); } catch { return json({error:"身份验证失败"},401); }
  const DB = await workerSchema();
  const row = await DB.prepare("SELECT worker_id,last_seen,chrome_ready,ai_state,busy,config_version,ack_version FROM worker_connection WHERE owner_id=?").bind(owner.id).first<{worker_id:string;last_seen:number|null;chrome_ready:number;ai_state:string;busy:number;config_version:string;ack_version:string}>();
  return json({ ownerId:owner.id, paired: Boolean(row && row.worker_id !== "pending"), online: Boolean(row?.last_seen && Date.now()-row.last_seen<20000), chromeReady: Boolean(row?.chrome_ready), aiState: row?.ai_state||"unconfigured", busy: Boolean(row?.busy), synced: Boolean(row?.config_version && row.config_version===row.ack_version) });
}
export async function DELETE(request: Request) {
  let owner;
  try { owner = await researchOwner(request); } catch { return json({error:"身份验证失败"},401); }
  const DB = await workerSchema();
  await DB.batch([DB.prepare("UPDATE research_tasks SET status='failed',error='采集助手已解除绑定，请重新连接后重试',worker_id=NULL,updated_at=? WHERE owner_id=? AND status='running'").bind(new Date().toISOString(),owner.id),DB.prepare("DELETE FROM research_worker_pairs WHERE owner_id=?").bind(owner.id),DB.prepare("DELETE FROM worker_connection WHERE owner_id=?").bind(owner.id),DB.prepare("DELETE FROM worker_connect_codes WHERE owner_id=?").bind(owner.id)]);
  return json({ok:true});
}
