import { researchOwner, tokenHash } from "../../research/identity";
import { json, workerSchema } from "../session";

export async function POST(request: Request) {
  try {
    const owner = await researchOwner(request);
    const DB = await workerSchema();
    const existing=await DB.prepare("SELECT worker_id FROM worker_connection WHERE owner_id=?").bind(owner.id).first<{worker_id:string}>();
    if(existing && existing.worker_id!=="pending")return json({error:"请先解除现有设备绑定"},409);
    const code = crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");
    await DB.prepare("DELETE FROM worker_connect_codes WHERE expires_at < ? OR owner_id = ?").bind(Date.now(), owner.id).run();
    await DB.prepare("INSERT INTO worker_connect_codes VALUES (?, ?, ?, ?)").bind(await tokenHash(code), owner.id, owner.name, Date.now() + 300000).run();
    return json({ code, expiresIn: 300 });
  } catch { return json({ error: "无法生成连接码，请确认当前身份" }, 401); }
}
