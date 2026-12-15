import { researchOwner } from "../../research/identity";
import { researchEnv } from "../../research/store";
import { requestAgentRuntime } from "../../../lib/agentRuntime";
export async function POST(request:Request) {
  try {
    await researchOwner(request);
    const runtime=requestAgentRuntime(request,researchEnv(),{timeoutMs:15000});
    if(runtime.config.source!=="personal") return Response.json({error:"请填写个人 API 配置"},{status:400});
    const response=await runtime.chatCompletions({messages:[{role:"user",content:"Reply OK"}],max_tokens:8});
    if(!response.ok) return Response.json({error:`AI 服务返回 ${response.status}，请检查地址、模型和密钥`},{status:400});
    const result=await response.json() as {choices?:unknown[]};
    if(!result.choices?.length) throw new Error();
    return Response.json({ok:true});
  } catch { return Response.json({error:"无法连接 AI 服务，请检查配置和网络"},{status:400}); }
}
