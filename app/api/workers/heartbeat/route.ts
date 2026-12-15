import { json, workerAuth, workerSchema } from "../session";
export async function POST(request: Request) {
  const owner = await workerAuth(request);
  if (!owner) return json({error:"连接已失效，请重新配对"},401);
  const body = await request.json().catch(() => ({}));
  const DB = await workerSchema();
  const result = await DB.prepare("UPDATE worker_connection SET last_seen=?,chrome_ready=?,ai_state=?,busy=?,ack_version=? WHERE owner_id=? AND worker_id=?").bind(Date.now(),body.chromeReady===true?1:0,["ready","unconfigured","failed","untested"].includes(body.aiState)?body.aiState:"untested",body.busy===true?1:0,typeof body.ackVersion==="string"?body.ackVersion:null,owner.id,body.workerId||"").run();
  if (!result.meta.changes) return json({error:"设备不匹配"},401);
  const config = await DB.prepare("SELECT config_cipher,config_version FROM worker_connection WHERE owner_id=?").bind(owner.id).first();
  return json(config);
}
