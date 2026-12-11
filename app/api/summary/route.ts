import { researchEnv } from "../research/store";
import { requestAgentRuntime } from "../../lib/agentRuntime";

const summaryInstruction = `将多角色设计评审和全部追问收敛为三项：agreement（跨角色共识）、difference（角色特有问题、真实分歧或待确认）、nextStep（下一步动作）。
先按“同一底层事实”聚类语义相近的问题，不要把不同角色的近义表达并列重复。多个角色关注同一事实时，agreement 只写一次，同时保留该事实对不同角色的影响，例如用户理解、设计表达、业务链路和决策条件；不要将其拆成多个独立问题。
difference 优先保留仅由某一角色提出、且属于该角色职责的问题；也保留材料中明确出现的真实判断分歧和待确认信息。没有真实方向分歧时，明确写“暂无方向分歧”，并说明仍待确认的事项；不得为了填满栏目制造冲突或待确认项。
nextStep 将重复建议合并为有顺序、可执行的动作，优先处理跨角色共识，再处理角色特有问题；只写评审内容支持的动作，不添加新的方案事实。
严格使用以下 JSON 结构和字段名，不得改名、嵌套或省略字段：{"agreement":{"title":"共识标题","detail":"共识内容"},"difference":{"title":"分歧与待确认标题","detail":"分歧或待确认内容；没有时说明暂无方向分歧及仍待确认项"},"nextStep":{"title":"下一步标题","detail":"可执行的后续动作"}}。每个字段都必须是非空字符串。title 简洁概括，detail 使用 2 至 3 条简短要点，每条单独换行并以“• ”开头，每条尽量不超过 24 个汉字；避免长段落和重复表达。只依据提供的完整评审及追问记录，不新增事实、数据或调研结论。若某一类确实无内容，只在该类的 title 和 detail 中写“无共识内容”“无分歧与待确认内容”或“无下一步内容”。只返回合法 JSON，不要 Markdown 或解释。`;

function getModelText(payload: Record<string, unknown>) {
  if (typeof payload.output_text === "string") return payload.output_text;
  const choices = payload.choices as Array<{ message?: { content?: unknown } }> | undefined;
  const content = choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((part) => typeof part === "string" ? part : typeof part === "object" && part && "text" in part ? String((part as { text?: unknown }).text || "") : "").join("\n");
  const output = payload.output as Array<{ content?: Array<{ text?: string }> }> | undefined;
  return output?.flatMap((item) => item.content || []).map((part) => part.text || "").join("\n") || "";
}

function parseModelJson(text: string): Record<string, unknown> {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try { return JSON.parse(cleaned) as Record<string, unknown>; } catch { /* Provider may add a short preamble; locate the JSON object below. */ }
  const start = cleaned.indexOf("{");
  if (start < 0) throw new Error("模型未返回总结 JSON");
  let depth = 0; let quoted = false; let escaped = false;
  for (let index = start; index < cleaned.length; index += 1) {
    const char = cleaned[index];
    if (quoted) { if (escaped) escaped = false; else if (char === "\\") escaped = true; else if (char === '"') quoted = false; continue; }
    if (char === '"') quoted = true;
    else if (char === "{") depth += 1;
    else if (char === "}" && --depth === 0) return JSON.parse(cleaned.slice(start, index + 1)) as Record<string, unknown>;
  }
  throw new Error("模型返回的总结 JSON 不完整");
}

function normalizeItem(value: unknown): { title: string; detail: string } | null {
  if (typeof value === "string") {
    const detail = value.trim();
    return detail ? { title: Array.from(detail).slice(0, 20).join(""), detail } : null;
  }
  if (Array.isArray(value)) {
    const detail = value.map((part) => typeof part === "string" ? part.trim() : "").filter(Boolean).join("；");
    return detail ? { title: Array.from(detail).slice(0, 20).join(""), detail } : null;
  }
  if (!value || typeof value !== "object") return null;
  const item = value as Record<string, unknown>;
  const title = [item.title, item.heading, item.name, item.topic].find((part) => typeof part === "string" && part.trim());
  const detail = [item.detail, item.description, item.content, item.summary, item.text].find((part) => typeof part === "string" && part.trim());
  if (!detail && typeof title !== "string") return null;
  const detailText = String(detail || title).trim();
  const titleText = String(title || Array.from(detailText).slice(0, 20).join("")).trim();
  return { title: titleText, detail: detailText };
}

function compactReviewResult(value: unknown) {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  const candidates = Object.entries(record).filter(([, result]) => result && typeof result === "object").map(([role, result]) => {
    const item = result as Record<string, unknown>;
    return {
      role,
      summary: item.summary,
      dialogueReply: item.dialogueReply,
      findings: Array.isArray(item.findings) ? item.findings.map((finding) => {
        if (!finding || typeof finding !== "object") return finding;
        const source = finding as Record<string, unknown>;
        return Object.fromEntries(["title", "location", "severity", "judgment", "evidence", "impact", "recommendation"].filter((key) => source[key] !== undefined).map((key) => [key, source[key]]));
      }) : [],
      questions: item.questions || [],
      nextSteps: item.nextSteps || [],
      informationGaps: item.informationGaps || [],
    };
  });
  return candidates.length ? candidates : Object.fromEntries(["summary", "dialogueReply", "findings", "questions", "nextSteps", "informationGaps"].filter((key) => record[key] !== undefined).map((key) => [key, record[key]]));
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as { projectName?: string; initialOpinions?: Record<string, string>; reviewResults?: Record<string, unknown>; messages?: Array<{ role?: string; kind?: string; content?: string; replyToRole?: string; replyToContent?: string; reviewResult?: unknown }> };
    const messages = (body.messages || []).filter((item) => item.content || item.reviewResult).map((item) => ({ role: item.role, kind: item.kind, content: item.content, ...(item.replyToContent ? { replyTo: { role: item.replyToRole, content: item.replyToContent } } : {}), ...(item.reviewResult ? { reviewResult: compactReviewResult(item.reviewResult) } : {}) }));
    const source = messages.length ? JSON.stringify(messages) : JSON.stringify({ opinions: body.initialOpinions || {}, reviewResults: body.reviewResults || {} });
    if (!source.trim()) return Response.json({ error: "暂无可总结的评审内容" }, { status: 400 });
    const runtime = requestAgentRuntime(request, researchEnv(), { timeoutMs: 90000 });
    const response = await runtime.chatCompletions({ messages: [{ role: "system", content: summaryInstruction }, { role: "user", content: `项目：${body.projectName || "未提供"}\n完整评审和追问记录：\n${source}` }], response_format: { type: "json_object" }, stream: false });
    if (!response.ok) throw new Error(`Agent 返回 ${response.status}`);
    const payload = await response.json() as Record<string, unknown>;
    const parsed = parseModelJson(getModelText(payload));
    const parsedSummary = (parsed.summary && typeof parsed.summary === "object" ? parsed.summary : parsed) as Record<string, unknown>;
    const aliases = {
      agreement: ["agreement", "consensus", "commonPoints", "共识"],
      difference: ["difference", "divergence", "openQuestions", "分歧与待确认", "分歧"],
      nextStep: ["nextStep", "nextSteps", "actions", "下一步"],
    } as const;
    const emptyLabels = { agreement: "无共识内容", difference: "无分歧与待确认内容", nextStep: "无下一步内容" } as const;
    const keys = ["agreement", "difference", "nextStep"] as const;
    const values = Object.fromEntries(keys.map((key) => [key, aliases[key].map((alias) => parsedSummary[alias]).find((item) => item !== undefined)])) as Record<(typeof keys)[number], unknown>;
    const recognizedCount = keys.filter((key) => values[key] !== undefined).length;
    if (!recognizedCount) {
      console.warn("[review-summary] response structure not recognized", JSON.stringify({ responseKeys: Object.keys(payload), parsedKeys: Object.keys(parsed), summaryKeys: parsedSummary === parsed ? [] : Object.keys(parsedSummary) }));
      return Response.json({ error: "总结返回结构无法识别，请重试" }, { status: 502 });
    }
    const summary = Object.fromEntries(keys.map((key) => {
      const item = normalizeItem(values[key]);
      return [key, item || { title: emptyLabels[key], detail: emptyLabels[key] }];
    }));
    return Response.json({ summary });
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "评审总结生成失败" }, { status: 400 }); }
}
