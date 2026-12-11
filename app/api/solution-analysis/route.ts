import { researchEnv } from "../research/store";
import { requestAgentRuntime } from "../../lib/agentRuntime";

type AnalysisInput = { images?: string[]; projectName?: string; solutionName?: string; projectContext?: Record<string, unknown>; supplemental?: string; businessGoals?: string[] };

function modelText(payload: { choices?: Array<{ message?: { content?: unknown } }>; output_text?: string }) {
  if (typeof payload.output_text === "string") return payload.output_text;
  const content = payload.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((part) => typeof part === "object" && part && "text" in part ? String((part as { text?: unknown }).text || "") : "").join("\n");
  return "";
}

function parseJson(text: string) {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try { return JSON.parse(cleaned) as Record<string, unknown>; } catch { /* Try to recover a JSON object wrapped in a short preamble. */ }
  const start = cleaned.indexOf("{");
  if (start < 0) throw new Error("识别结果格式异常，请重试");
  let depth = 0; let quoted = false; let escaped = false;
  for (let index = start; index < cleaned.length; index += 1) {
    const char = cleaned[index];
    if (quoted) { if (escaped) escaped = false; else if (char === "\\") escaped = true; else if (char === '"') quoted = false; continue; }
    if (char === '"') quoted = true;
    else if (char === "{") depth += 1;
    else if (char === "}" && --depth === 0) return JSON.parse(cleaned.slice(start, index + 1)) as Record<string, unknown>;
  }
  throw new Error("识别结果不完整，请重试");
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({})) as AnalysisInput;
    const images = (body.images || []).filter((value) => /^data:image\/(?:png|jpeg|webp);base64,/.test(value)).slice(0, 5);
    if (!images.length) return Response.json({ error: "请至少上传一张方案截图" }, { status: 400 });
    const byteLength = images.reduce((sum, image) => sum + Math.floor((image.split(",")[1]?.length || 0) * 3 / 4), 0);
    if (byteLength > 25 * 1024 * 1024) return Response.json({ error: "方案图片总大小不能超过 25 MB" }, { status: 413 });
    const agent = requestAgentRuntime(request, researchEnv(), { timeoutMs: 90000 });
    const prompt = `你是设计评审中的方案结构化识别助手。只根据截图中可见内容，提取 2 至 6 个具体、可评估的关键设计点；不要把推测写成事实，不要补造不可见页面或规则。每个设计点必须有：简短名称、所在页面/区域、截图中观察到的变化及可能影响的用户行为、一个最匹配的设计策略、1 至 3 个可验证的业务指标、来源图片序号（从0开始）和相对裁切区域。指标必须是清楚简短的业务指标名，例如“任务完成率”“活动参与率”“按钮点击率”“奖励领取率”，不得用长句。若截图不足以确认指标因果关系，给出合理的待验证指标，并在描述中说明需要验证。设计策略可选：突出核心利益、降低参与门槛、简化任务流程、强化即时反馈、增强奖励感知、建立连续目标、促进社交传播、提升信任感。\n项目：${body.projectName || "未命名"}\n方案：${body.solutionName || "未命名"}\n项目背景与目标：${JSON.stringify(body.projectContext || {})}\n本轮补充信息：${body.supplemental || "无"}\n严格只返回 JSON：{"designPoints":[{"title":"简短名称","location":"页面或流程位置","description":"截图中可观察到的内容及其可能影响","strategy":"从给定策略中选择一项","metrics":["任务完成率"],"sourceImageIndex":0,"crop":{"x":0.1,"y":0.1,"width":0.5,"height":0.4}}]}。`;
    const content = [{ type: "text", text: prompt }, ...images.map((url) => ({ type: "image_url", image_url: { url } }))];
    const response = await agent.chatCompletions({ messages: [{ role: "user", content }], response_format: { type: "json_object" }, stream: false });
    if (!response.ok) {
      const detail = (await response.text()).replace(/\s+/g, " ").trim().slice(0, 600);
      throw new Error(`Agent 返回 ${response.status}${detail ? `：${detail}` : ""}`);
    }
    const payload = await response.json() as { choices?: Array<{ message?: { content?: unknown } }>; output_text?: string };
    const parsed = parseJson(modelText(payload));
    const points = (Array.isArray(parsed.designPoints) ? parsed.designPoints : Array.isArray(parsed.points) ? parsed.points : []).slice(0, 6);
    const normalized = points.filter((point) => point && typeof point === "object").map((point, index) => {
      const item = point as Record<string, unknown>;
      const metrics = Array.isArray(item.metrics) ? item.metrics : typeof item.metric === "string" ? [item.metric] : [];
      const metricList = metrics.map(String).filter(Boolean).slice(0, 3);
      return { id: `recognized-${Date.now()}-${index}`, title: String(item.title || ""), location: String(item.location || ""), description: String(item.description || ""), strategy: String(item.strategy || ""), metrics: metricList, metric: metricList.join("、"), sourceImageIndex: Number(item.sourceImageIndex || 0), crop: item.crop };
    });
    if (!normalized.length) return Response.json({ error: "没有识别到可确认的设计点，请补充清晰截图或手动添加" }, { status: 422 });
    return Response.json({ designPoints: normalized });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "方案识别失败" }, { status: 400 });
  }
}
