import { researchEnv } from "../research/store";
import { requestAgentRuntime } from "../../lib/agentRuntime";

const criteria = ["目标用户匹配度", "体验与信息表达", "业务目标与规则", "方案可落地性", "证据与风险完整度"];
export async function POST(request: Request) {
  try {
    const body = await request.json() as { project?: Record<string, unknown>; summary?: unknown; opinions?: unknown; reviewResults?: unknown; messages?: unknown };
    const runtime = requestAgentRuntime(request, researchEnv(), { timeoutMs: 90000 });
    const response = await runtime.chatCompletions({ messages: [{ role: "system", content: `根据多角色评审记录给出以下标准的1至5分评分：${criteria.join("、")}。每项单独评分，不计算或输出总分。分数必须有本轮评审中的具体依据；资料不足时给低分并指出缺口。只返回JSON：{"scores":[{"name":"标准名","score":1,"reason":"明确评分依据"}]}。` }, { role: "user", content: JSON.stringify(body) }], response_format: { type: "json_object" }, stream: false });
    if (!response.ok) throw new Error(`Agent 返回 ${response.status}`);
    const payload = await response.json() as { choices?: Array<{ message?: { content?: string } }>; output_text?: string };
    const parsed = JSON.parse((payload.choices?.[0]?.message?.content || payload.output_text || "").replace(/^```json\s*|\s*```$/g, ""));
    if (!Array.isArray(parsed.scores)) throw new Error("评分格式异常");
    const scores = criteria.map((name) => { const item = parsed.scores.find((score: { name?: string }) => score.name === name); const score = Number(item?.score); return { name, score: Number.isFinite(score) ? Math.max(1, Math.min(5, Math.round(score))) : 3, reason: typeof item?.reason === "string" ? item.reason : "本项信息不足，建议人工确认" }; });
    return Response.json({ scores });
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "评分生成失败" }, { status: 400 }); }
}
