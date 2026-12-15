import { researchOwner } from "../../research/identity";
import { json, workerSchema } from "../session";
export async function POST(request: Request) {
  let owner;
  try { owner = await researchOwner(request); } catch { return json({error:"身份验证失败"},401); }
  const {cipher, version} = await request.json().catch(() => ({}));
  if (typeof cipher !== "string" || cipher.length > 20000 || !/^[a-f0-9-]{36}$/.test(version || "")) return json({error:"配置格式无效"},400);
  const DB = await workerSchema();
  await DB.prepare("INSERT INTO worker_connection(owner_id,worker_id,config_cipher,config_version) VALUES (?,'pending',?,?) ON CONFLICT(owner_id) DO UPDATE SET config_cipher=excluded.config_cipher,config_version=excluded.config_version").bind(owner.id,cipher,version).run();
  return json({version});
}
