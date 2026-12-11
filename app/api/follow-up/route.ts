import { researchEnv } from "../research/store";
import { requestAgentRuntime } from "../../lib/agentRuntime";
import { getReviewSkillPrompt, parseReviewResults, type AppLensKey } from "../../lib/review-runtime/review-skill-runtime";

const labels: Record<AppLensKey, string> = { experience: "体验设计专家", user: "目标用户", business: "业务产品专家", decision: "决策汇报专家" };
type Input = { question?: string; replyToContent?: string; respondingLenses?: AppLensKey[]; initialOpinions?: Record<string, string>; messages?: Array<{ role: string; content: string; replyToContent?: string; replyToRole?: string }>; projectContext?: Record<string, unknown>; coreAudience?: string; referenceAudiences?: string[]; designPoints?: Array<{ title: string; description: string; strategy: string; metrics: string[] }> };

function partialJsonString(json: string, key: string) {
  const marker = `"${key}"`;
  const keyStart = json.indexOf(marker);
  if (keyStart < 0) return "";
  const colon = json.indexOf(":", keyStart + marker.length);
  const quote = colon < 0 ? -1 : json.indexOf('"', colon + 1);
  if (quote < 0) return "";
  let value = "";
  for (let i = quote + 1; i < json.length; i++) {
    const char = json[i];
    if (char === '"') break;
    if (char !== "\\") { value += char; continue; }
    const escape = json[++i];
    if (!escape) break;
    const simple: Record<string, string> = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };
    if (escape in simple) { value += simple[escape]; continue; }
    if (escape === "u" && /^[\da-f]{4}$/i.test(json.slice(i + 1, i + 5))) { value += String.fromCharCode(parseInt(json.slice(i + 1, i + 5), 16)); i += 4; continue; }
    break;
  }
  return value;
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as Input;
    const lenses = Array.from(new Set((body.respondingLenses || []).filter((key): key is AppLensKey => key in labels)));
    if (!body.question?.trim() || !lenses.length) return Response.json({ error: "请填写追问并选择回复角色" }, { status: 400 });
    const runtime = requestAgentRuntime(request, researchEnv(), { timeoutMs: 90000 });
    const conversation = (body.messages || []).slice(-12).map((message) => `${message.role}${message.replyToRole ? `（引用回复 ${labels[message.replyToRole as AppLensKey] || message.replyToRole}：“${message.replyToContent || ""}”）` : ""}：${message.content}`).join("\n");
    const originalOpinions = Object.entries(body.initialOpinions || {}).map(([key, value]) => `${labels[key as AppLensKey] || key}：${value}`).join("\n");
    const quoteInstruction = body.replyToContent?.trim() ? `\n本次明确回复的原话（逐字引用，不要泛化）：\n${body.replyToContent}\n请先针对这段原话作答，再回应用户的最新问题。` : "\n本次没有指定引用内容，请结合完整对话直接回答最新问题。";
    const userPrompt = `共享项目背景：${JSON.stringify(body.projectContext || {})}\n核心人群：${body.coreAudience || "通用"}\n参考人群：${(body.referenceAudiences || []).join("、")}\n已确认设计点及关联业务指标：${JSON.stringify(body.designPoints || [])}\n首轮各角色原始意见：\n${originalOpinions || "（无）"}\n已有对话（含引用关系）：\n${conversation}\n\n最新追问：${body.question}${quoteInstruction}`;

    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const send = (data: unknown) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
        void (async () => {
          const results: Record<string, unknown> = {};
          const replies: Record<string, string> = {};
          const errors: Array<{ role: AppLensKey; error: string }> = [];
          await Promise.all(lenses.map(async (lens) => {
            let raw = "";
            try {
              const skills = getReviewSkillPrompt(lens, { projectText: JSON.stringify(body.projectContext || {}), coreAudience: body.coreAudience, referenceAudiences: body.referenceAudiences, includeReferenceAudiences: true, replyMode: "followup" });
              const response = await runtime.chatCompletions({ messages: [{ role: "system", content: `延续设计评审，只回答用户最新追问，保持原观点和角色边界。dialogueReply 控制在 80～180 个汉字，只写一段自然连贯中文，不分点、不加标题或字段标签；最多回答两个相互独立的本角色核心判断，同类问题合并。若提供了“明确回复的原话”，先针对原话作答；不要重做整份首轮评审。信息不足时明确待确认内容并降低确定性，不补造事实；与追问无关的内容放入 findings 或省略。只返回合法 JSON，且只包含 "${lens}"。结果对象中 dialogueReply 必须放在第一字段，便于逐字流式展示；仍需返回完整 ReviewResult，页面仅展示 speakerLabel 和 dialogueReply。\n${skills}` }, { role: "user", content: userPrompt }], response_format: { type: "json_object" }, stream: true });
              if (!response.ok || !response.body) throw new Error(`Agent 返回 ${response.status}`);
              const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = "";
              while (true) {
                const { value, done } = await reader.read(); if (done) break;
                buffer += decoder.decode(value, { stream: true });
                const lines = buffer.split("\n"); buffer = lines.pop() || "";
                for (const line of lines) {
                  if (!line.startsWith("data:")) continue;
                  const data = line.slice(5).trim(); if (!data || data === "[DONE]") continue;
                  let token = "";
                  try { const chunk = JSON.parse(data); token = chunk.choices?.[0]?.delta?.content || ""; } catch { continue; }
                  if (!token) continue;
                  raw += token;
                  const partial = partialJsonString(raw, "dialogueReply");
                  if (partial) send({ type: "delta", role: lens, content: partial });
                }
              }
              const parsed = parseReviewResults(raw, [lens])[lens];
              if (!parsed) throw new Error("评审回复格式异常");
              results[lens] = parsed; replies[lens] = parsed.dialogueReply;
            } catch (error) { errors.push({ role: lens, error: error instanceof Error ? error.message : "追问回复生成失败" }); }
          }));
          if (!Object.keys(results).length) send({ type: "error", error: errors[0]?.error || "追问回复生成失败" });
          else send({ type: "done", replies, reviewResults: results, errors });
          controller.close();
        })().catch((error) => { send({ type: "error", error: error instanceof Error ? error.message : "追问回复生成失败" }); controller.close(); });
      },
    });
    return new Response(stream, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", connection: "keep-alive" } });
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "追问回复生成失败" }, { status: 400 }); }
}
