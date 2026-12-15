import { tokenHash } from "../../research/identity";
import { json, workerSchema } from "../session";
export async function POST(request: Request) {
  const { code, workerId } = await request.json().catch(() => ({}));
  if (typeof code !== "string" || !/^[a-f0-9]{64}$/.test(code) || typeof workerId !== "string" || !/^[a-zA-Z0-9-]{8,100}$/.test(workerId)) return json({error:"连接码无效"}, 400);
  const DB = await workerSchema();
  const hash = await tokenHash(code);
  const row = await DB.prepare("DELETE FROM worker_connect_codes WHERE code_hash = ? AND expires_at > ? RETURNING owner_id, owner_name").bind(hash, Date.now()).first<{owner_id:string;owner_name:string}>();
  if (!row) return json({error:"连接码已使用或过期"}, 401);
  const token = crypto.randomUUID().replace(/-/g,"") + crypto.randomUUID().replace(/-/g,"");
  const now = new Date().toISOString();
  await DB.batch([
    DB.prepare("INSERT INTO research_worker_pairs VALUES (?, ?, ?, ?, ?) ON CONFLICT(owner_id) DO UPDATE SET token_hash=excluded.token_hash, owner_name=excluded.owner_name, updated_at=excluded.updated_at").bind(row.owner_id,row.owner_name,await tokenHash(token),now,now),
    DB.prepare("INSERT INTO worker_connection (owner_id,worker_id) VALUES (?,?) ON CONFLICT(owner_id) DO UPDATE SET worker_id=excluded.worker_id,last_seen=NULL,chrome_ready=0,ai_state='unconfigured',busy=0,ack_version=NULL").bind(row.owner_id,workerId),
  ]);
  return json({ ownerId: row.owner_id, pairToken: token });
}
