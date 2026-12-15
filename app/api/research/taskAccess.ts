import { researchOwner } from "./identity";
import { ensureResearchSchema, researchEnv } from "./store";
import { workerAuth } from "../workers/session";
export async function taskAccess(request:Request,id:string) {
  await ensureResearchSchema();
  const row=await researchEnv().DB.prepare("SELECT owner_id FROM research_tasks WHERE id=?").bind(id).first<{owner_id:string|null}>();
  if(!row)return false;
  try {
    const owner=request.headers.has("x-worker-token")?await workerAuth(request):await researchOwner(request);
    return Boolean(owner && owner.id===row.owner_id);
  } catch {return false;}
}
