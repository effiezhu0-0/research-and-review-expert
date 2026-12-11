import { researchEnv } from "../research/store";
import { requestAgentRuntime } from "../../lib/agentRuntime";

type ReviewRequest = { projectName?: string; solutionName?: string; businessGoals?: string[]; projectContext?: Record<string, unknown>; designPoints?: Array<{ id: string; title: string; description: string; strategy: string; metrics: string[] }> };

function modelText(payload: { choices?: Array<{ message?: { content?: unknown } }>; output_text?: string }) {
  if (typeof payload.output_text === "string") return payload.output_text;
  const content = payload.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((part) => typeof part === "object" && part && "text" in part ? String((part as { text?: unknown }).text || "") : "").join("\n");
  return "";
}

function parseJson(text: string) {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try { return JSON.parse(cleaned) as Record<string, unknown>; } catch { /* Recover a JSON object wrapped in a short preamble. */ }
  const start = cleaned.indexOf("{");
  if (start < 0) throw new Error("方案评分格式异常，请重试");
  let depth = 0; let quoted = false; let escaped = false;
  for (let index = start; index < cleaned.length; index += 1) {
    const char = cleaned[index];
    if (quoted) { if (escaped) escaped = false; else if (char === "\\") escaped = true; else if (char === '"') quoted = false; continue; }
    if (char === '"') quoted = true;
    else if (char === "{") depth += 1;
    else if (char === "}" && --depth === 0) return JSON.parse(cleaned.slice(start, index + 1)) as Record<string, unknown>;
  }
  throw new Error("方案评分结果不完整，请重试");
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({})) as ReviewRequest;
    if (!body.designPoints?.length) return Response.json({ error: "没有可评估的设计点" }, { status: 400 });
    const agent = requestAgentRuntime(request, researchEnv(), { timeoutMs: 60000 });
    const prompt = `你是资深营销产品设计评审专家。请评估设计方案能否满足业务诉求，而不是评价视觉美观。判断链必须是：业务诉求 → 研究策略 → 设计点具体变化 → 预期指标。逐项判断策略与设计动作是否有明确因果关系、指标能否验证效果，并识别缺失绑定或证据不足。\n指标绑定判定：只有当某设计点明确关联了指标，并且能说明“业务目标为何需要这项设计变化、该变化通过什么用户行为影响该指标”时，才算形成合理绑定；只列出指标名称、但没有解释设计动作到指标的作用路径，视为绑定较弱或尚未建立。区分直接指标（如入口点击、任务完成、活动参与）和间接结果指标（如DAU、留存）；设计稿通常只能支持对可见动作和流程的判断，不能单独证明间接指标会提升。\n证据充分度判定：检查当前输入是否提供与问题相匹配的用户研究或行为证据、现状基线、指标定义及验证结果（如可比实验或上线数据）。设计截图能证明界面上有什么，不能证明用户理解、行为变化或业务收益。缺少基线、目标口径、观察周期、对照或归因信息时，应明确写入缺口，降低证据相关评分；不把“尚未提供”说成“已经验证失败”，不补造数据。\n每个设计点不设总分，只对以下四个评分项分别打分，每项1–5分：业务目标关联度、研究依据充分度、体验方案清晰度、效果验证可行性。5分表示证据充分且逻辑清晰，3分表示部分成立但仍有缺口，1分表示关联弱或信息不足；不得为了好看而打高分。每项reason用一句话说明可见设计如何关联业务目标或证据，保持完整易懂；另提供conclusion作为该指标卡片最底部的短状态结论，严格不超过10个汉字，优先用“因果链较弱”“缺少行为证据”“操作路径清晰”“验证口径待补”等短语。总体核心评分也按1–5分给出，综合方案目标、各设计点四项评分、指标绑定和证据完整度；不要给单个设计点返回合计分。每个设计点增加highlights字段，概括截图或设计描述中可见的正向设计亮点，不超过20个汉字；若没有可确认亮点，返回空字符串，不编造。每个设计点的 gaps 最多一条、recommendations 最多一条，各自不超过一行，用简洁可执行表述；不要把 findings 放入页面所需内容，findings 仍可保留完整证据供内部使用。\n项目：${body.projectName || "未命名"}\n方案：${body.solutionName || "未命名"}\n业务诉求：${JSON.stringify(body.businessGoals || [])}\n项目共同背景：${JSON.stringify(body.projectContext || {})}\n设计点：${JSON.stringify(body.designPoints)}\n只返回 JSON：{"schemaVersion":3,"overallScore":1到5整数,"summary":"一句话说明方案满足业务诉求的程度","businessGoals":[{"goal":"业务诉求","score":1到5整数,"finding":"简短判断"}],"reviews":[{"id":"保持设计点原id","highlights":"不超过20个汉字；无可靠亮点时为空字符串","criteria":[{"name":"业务目标关联度","score":1到5整数,"reason":"简短评分依据","conclusion":"不超过10个汉字"},{"name":"研究依据充分度","score":1到5整数,"reason":"简短评分依据","conclusion":"不超过10个汉字"},{"name":"体验方案清晰度","score":1到5整数,"reason":"简短评分依据","conclusion":"不超过10个汉字"},{"name":"效果验证可行性","score":1到5整数,"reason":"简短评分依据","conclusion":"不超过10个汉字"}],"verdict":"不超过10个汉字的核心短结论","keywords":["因果明确","指标可验证"],"findings":["一条简短判断","另一条简短判断"],"gaps":["不超过一条简短缺口，无则空数组"],"recommendations":["不超过一条简短建议"]}]}。`;
    const response = await agent.chatCompletions({ messages: [{ role: "user", content: prompt }], response_format: { type: "json_object" }, stream: false });
    if (!response.ok) throw new Error(`Agent 返回 ${response.status}`);
    const data = await response.json() as { choices?: Array<{ message?: { content?: unknown } }>; output_text?: string };
    const parsed = parseJson(modelText(data));
    if (!Array.isArray(parsed.reviews)) throw new Error("Agent 未返回有效评价");
    return Response.json({ ...parsed, schemaVersion: 3 });
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "方案评价失败" }, { status: 400 }); }
}
