import { taskAccess } from "../../../taskAccess";
import { ensureResearchSchema, researchEnv } from "../../../store";
import { requestAgentRuntime } from "../../../../../lib/agentRuntime";

type CandidateRow = {
  id: string;
  title: string;
  url: string;
  excerpt: string;
  keywords: string;
  valuable_comments: string;
};

const strategyTool = {
  type: "function",
  function: {
    name: "report_design_strategy",
    description: "根据研究案例与用户反馈，输出有证据来源的设计机会、策略和初步方向。",
    parameters: {
      type: "object",
      properties: {
        summary: { type: "string", description: "一句话概括策略推导结论。" },
        opportunities: {
          type: "array", minItems: 2, maxItems: 4,
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              detail: { type: "string" },
              metric: { type: "string" },
              evidenceCandidateIds: { type: "array", items: { type: "string" } },
            },
            required: ["title", "detail", "metric", "evidenceCandidateIds"],
            additionalProperties: false,
          },
        },
        strategies: {
          type: "array", minItems: 2, maxItems: 4,
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              action: { type: "string" },
              metric: { type: "string" },
              evidenceCandidateIds: { type: "array", items: { type: "string" } },
              evidenceQuotes: { type: "array", items: { type: "string" }, maxItems: 3 },
              risk: { type: "string" },
            },
            required: ["title", "action", "metric", "evidenceCandidateIds", "evidenceQuotes", "risk"],
            additionalProperties: false,
          },
        },
        directions: {
          type: "array", minItems: 1, maxItems: 3,
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              summary: { type: "string" },
              flow: { type: "array", items: { type: "string" }, minItems: 3, maxItems: 5 },
              points: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 4 },
              test: { type: "string" },
            },
            required: ["title", "summary", "flow", "points", "test"],
            additionalProperties: false,
          },
        },
      },
      required: ["summary", "opportunities", "strategies", "directions"],
      additionalProperties: false,
    },
  },
};

function projectStrategyInstruction(payload: string) {
  try {
    const project = JSON.parse(payload) as { decisionPosture?: number; meetingContext?: { link?: string; fileName?: string; extractedText?: string; keyPoints?: string[] } };
    const posture = Number(project.decisionPosture ?? 50);
    const postureInstruction = posture < 40
      ? "开放度：方向聚焦。优先围绕项目已有目标、项目背景和明确约束收敛策略，不额外扩展无关方向；同时清晰标注证据不足、风险和待验证指标。"
      : posture > 60
        ? "开放度：开放探索。基于研究证据主动发现多个合理机会与替代方向，不受限于单一预设解法；每个方向仍需标注证据、风险和待验证指标。"
        : "开放度：探索与聚焦并行。在已有项目方向内提出有限的替代机会，并以研究证据筛选出最值得推进的方案。";
    const meeting = project.meetingContext?.keyPoints?.length
      ? `会议要点：${project.meetingContext.keyPoints.map((point, index) => `${index + 1}. ${point}`).join("；")}`
      : project.meetingContext?.extractedText
      ? `会议纪要摘录：${project.meetingContext.extractedText.slice(0, 12000)}`
      : project.meetingContext?.link ? `会议纪要链接：${project.meetingContext.link}` : "";
    return [postureInstruction, meeting].filter(Boolean).join("\n");
  } catch { return ""; }
}

function parseStrategyResult(message: { content?: string; tool_calls?: Array<{ function?: { name?: string; arguments?: string } }> } | undefined) {
  const call = message?.tool_calls?.find((item) => item.function?.name === "report_design_strategy");
  const raw = call?.function?.arguments || message?.content?.trim().replace(/^```(?:json)?\s*|\s*```$/gi, "");
  if (!raw) throw new Error("策略模型没有返回结构化结果");
  const result = JSON.parse(raw);
  if (typeof result?.summary !== "string" || ![result.opportunities, result.strategies, result.directions].every(Array.isArray)
    || [...result.opportunities, ...result.strategies].some((item) => !Array.isArray(item?.evidenceCandidateIds))) {
    throw new Error("策略模型返回的结果格式不完整");
  }
  return result;
}

function localEvidenceFallback(sources: Array<{ id: string; title: string; summary: string; keywords: string[]; userFeedback: string[] }>) {
  const evidenceIds = sources.map((source) => source.id);
  const quotes = sources.flatMap((source) => source.userFeedback).filter(Boolean).slice(0, 3);
  const themes = [...new Set(sources.flatMap((source) => source.keywords).filter(Boolean))].slice(0, 4);
  const theme = (index: number, fallback: string) => themes[index] || fallback;
  return {
    summary: "Agent 生成失败，已基于研究案例摘要与用户反馈生成可编辑的证据归纳版本。",
    opportunities: [
      { title: `强化${theme(0, "核心利益")}`, detail: sources[0]?.summary || "从所选案例中提炼核心价值和参与动机。", metric: "参与率", evidenceCandidateIds: evidenceIds.slice(0, 2) },
      { title: `优化${theme(1, "参与路径")}`, detail: sources[1]?.summary || sources[0]?.summary || "减少理解和操作成本，观察关键步骤流失。", metric: "完成率", evidenceCandidateIds: evidenceIds.slice(0, 2) },
    ],
    strategies: [
      { title: "突出核心利益", action: `围绕${theme(0, "用户最关心的收益")}前置说明参与价值，并在关键入口保持一致表达。`, metric: "参与率", evidenceCandidateIds: evidenceIds, evidenceQuotes: quotes, risk: "需验证利益表达是否与真实奖励和用户预期一致。" },
      { title: "降低参与门槛", action: `围绕${theme(1, "关键流程")}缩短首次参与路径，并为关键操作提供即时反馈。`, metric: "完成率", evidenceCandidateIds: evidenceIds, evidenceQuotes: quotes, risk: "流程缩短可能减少规则解释，需要同步监测误操作。" },
    ],
    directions: [{ title: "利益前置的轻量参与路径", summary: "先说明价值，再用短路径承接参与，并以过程指标验证每一步。", flow: ["展示核心利益", "进入参与流程", "完成关键操作", "反馈结果"], points: ["利益表达一致", "减少非必要步骤", "关键节点有反馈"], test: "确认关键体验可被观察后，在有限范围上线；持续关注参与、完成和异常反馈，并汇总问题推进迭代。" }],
  };
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  await ensureResearchSchema();
  const { id } = await context.params;
  if (!await taskAccess(request, id)) return Response.json({error:"任务不存在或无访问权限"},{status:404});
  const row = await researchEnv().DB.prepare(
    "SELECT result, source_candidate_ids, model, updated_at FROM research_strategies WHERE task_id = ?"
  ).bind(id).first<Record<string, unknown>>();
  if (!row) return Response.json({ error: "strategy_not_found" }, { status: 404 });
  return Response.json({
    strategy: JSON.parse(String(row.result)),
    sourceCandidateIds: JSON.parse(String(row.source_candidate_ids || "[]")),
    model: row.model,
    updatedAt: row.updated_at,
  });
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  await ensureResearchSchema();
  const { id } = await context.params;
  if (!await taskAccess(request, id)) return Response.json({error:"任务不存在或无访问权限"},{status:404});
  const runtime = researchEnv();
  const body = await request.json().catch(() => ({})) as { force?: boolean; libraryTaskIds?: unknown };
  const existing = await runtime.DB.prepare(
    "SELECT result, source_candidate_ids, model, updated_at FROM research_strategies WHERE task_id = ?"
  ).bind(id).first<Record<string, unknown>>();
  if (existing && !body.force) {
    return Response.json({
      strategy: JSON.parse(String(existing.result)),
      sourceCandidateIds: JSON.parse(String(existing.source_candidate_ids || "[]")),
      model: existing.model,
      updatedAt: existing.updated_at,
      reused: true,
    });
  }
  const task = await runtime.DB.prepare("SELECT payload FROM research_tasks WHERE id = ?")
    .bind(id).first<{ payload: string }>();
  if (!task) return Response.json({ error: "research_task_not_found" }, { status: 404 });

  const useLibrary = Array.isArray(body.libraryTaskIds);
  const requestedTaskIds: unknown[] = Array.isArray(body.libraryTaskIds) ? body.libraryTaskIds : [];
  const taskIds = [...new Set([id, ...requestedTaskIds.filter((value): value is string => typeof value === "string")])];
  const rows = await Promise.all(taskIds.map(async (taskId) => {
    if (taskId !== id && !await taskAccess(request, taskId)) return [];
    const candidates = await runtime.DB.prepare(
      `SELECT id, title, url, excerpt, keywords, valuable_comments
       FROM research_candidates WHERE task_id = ? AND excluded = 0
         AND ${useLibrary ? "COALESCE(source, '') <> 'xiaohongshu_visual'" : "selected = 1"}
       ORDER BY relevance DESC, captured_at DESC`
    ).bind(taskId).all<CandidateRow>();
    if (!useLibrary) return candidates.results;

    const evidence = await runtime.DB.prepare(
      `SELECT id, title, url, original_text AS excerpt, keywords, '[]' AS valuable_comments
       FROM research_evidence WHERE task_id = ? ORDER BY captured_at DESC`
    ).bind(taskId).all<CandidateRow>();
    return [...candidates.results, ...evidence.results.filter((row) =>
      !/你访问的页面不见了|当前笔记暂时无法浏览|页面不存在/i.test(`${row.title} ${row.excerpt}`)
    )];
  }));
  const selected = rows.flat();
  if (!selected.length) {
    return Response.json({
      error: useLibrary ? "当前项目的用户研究案例库暂无可用记录" : "请先选择至少一个案例作为策略依据",
    }, { status: 400 });
  }
  let agent;
  try {
    agent = requestAgentRuntime(request, runtime, {
      missingMessage: "策略模型尚未配置，请检查 AGENT_API_BASE、AGENT_MODEL 和 AGENT_API_KEY",
    });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "个人 AI 配置无效" }, { status: 400 });
  }

  const sources = selected.map((item) => ({
    id: item.id,
    title: item.title,
    url: item.url,
    summary: item.excerpt,
    keywords: JSON.parse(item.keywords || "[]"),
    userFeedback: JSON.parse(item.valuable_comments || "[]"),
  }));
  let result;
  let fallbackReason = "";
  try {
    const prompt = ["你是设计研究策略分析师。仅根据给定项目需求、用户研究案例摘要、反馈原文和用户评论提炼策略。", "必须区分事实与推断；不得虚构用户反馈、案例或效果数据。证据不足时用风险和待验证指标表达。", "策略应具体但保持通用设计层级，不照抄帖子，不提及与输入无关的品牌或具体业务。", "策略 metric 请优先围绕互联网电商互动体验设计，采用参与转化率、入口点击率、任务完成率、奖励领取率、次日回访率、重复参与率、关键步骤流失率、体验反馈率等可理解指标；每项指标不超过10个汉字，避免‘关键步骤状态识别正确率’等不清晰术语。所有设计方向标题只写方向本身，不加‘优先方向’‘备选方向’‘有限探索方向’‘有限替代方向’‘替代方向’‘探索方向’等定位或优先级前缀。方向中的 flow 必须是用户可感知的连续步骤，每步使用短句；test 面向设计师，使用‘确认体验可落地’‘与产品、研发对齐关键体验’‘确认关键步骤可被观察’‘在有限范围上线观察体验’‘与当前方案对照’‘持续关注体验反馈并迭代’等表达。不要使用埋点验收、灰度发布、分流对照、账本、弱网幂等等工程或数据术语；也不要建议小样本、可点击原型或单人版本测试，除非项目需求明确要求。", `项目需求：${task.payload}`, projectStrategyInstruction(task.payload), `研究证据：${JSON.stringify(sources)}`].join("\n");
    let response = await agent.chatCompletions({
        messages: [{ role: "user", content: prompt }],
        tools: [strategyTool],
        tool_choice: { type: "function", function: { name: "report_design_strategy" } },
        stream: false,
    });
    if (response.status === 400 && /function tools[^.]*not supported/i.test(await response.clone().text())) {
      response = await agent.chatCompletions({
        messages: [{
          role: "user",
          content: `${prompt}\n仅返回一个 JSON 对象，按以下 JSON Schema 填写：${JSON.stringify(strategyTool.function.parameters)}`,
        }],
        stream: false,
      });
    }
    if (!response.ok) throw new Error(`策略模型返回 ${response.status}：${(await response.text()).replace(/\s+/g, " ").slice(0, 180)}`);
    const payload = await response.json() as { choices?: Array<{ message?: Parameters<typeof parseStrategyResult>[0] }> };
    result = parseStrategyResult(payload.choices?.[0]?.message);
  } catch (error) {
    fallbackReason = error instanceof Error && error.message === "fetch failed" ? "Agent 网关无法连接，请检查公司网络或 DNS" : error instanceof Error ? error.message : "Agent 网关暂不可用";
    result = localEvidenceFallback(sources);
  }
  const allowedIds = new Set(selected.map((item) => item.id));
  for (const item of [...result.opportunities, ...result.strategies]) {
    item.evidenceCandidateIds = item.evidenceCandidateIds.filter((candidateId: string) => allowedIds.has(candidateId));
  }

  const now = new Date().toISOString();
  const ids = selected.map((item) => item.id);
  await runtime.DB.prepare(
    `INSERT INTO research_strategies (task_id, result, source_candidate_ids, model, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(task_id) DO UPDATE SET result = excluded.result, source_candidate_ids = excluded.source_candidate_ids,
       model = excluded.model, updated_at = excluded.updated_at`
  ).bind(id, JSON.stringify(result), JSON.stringify(ids), fallbackReason ? "local-evidence-fallback" : agent.config.model, now, now).run();

  return Response.json({ strategy: result, sourceCandidateIds: ids, updatedAt: now, fallback: Boolean(fallbackReason), warning: fallbackReason || undefined }, { status: 201 });
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  await ensureResearchSchema();
  const { id } = await context.params;
  if (!await taskAccess(request, id)) {
    return Response.json({ error: "任务不存在或无访问权限" }, { status: 404 });
  }

  const body = await request.json().catch(() => null);
  const sections = ["opportunities", "strategies", "directions"] as const;
  if (typeof body?.updatedAt !== "string" || !Array.isArray(body.items) || !body.items.length
    || body.items.some((item: unknown) => typeof item !== "string" || !/^(opportunities|strategies|directions):\d+$/.test(item))) {
    return Response.json({ error: "请选择要删除的内容" }, { status: 400 });
  }

  const { DB } = researchEnv();
  const row = await DB.prepare("SELECT result, updated_at FROM research_strategies WHERE task_id = ?")
    .bind(id).first<{ result: string; updated_at: string }>();
  if (!row) return Response.json({ error: "策略记录不存在" }, { status: 404 });
  const conflict = () => Response.json({ error: "策略内容已更新，请刷新后重新选择。" }, { status: 409 });
  if (row.updated_at !== body.updatedAt) return conflict();

  const strategy = JSON.parse(row.result);
  const selected = new Set<string>(body.items);
  for (const section of sections) {
    strategy[section] = (strategy[section] || []).filter((_: unknown, index: number) => !selected.has(`${section}:${index}`));
  }

  const updatedAt = new Date().toISOString();
  const update = await DB.prepare(
    "UPDATE research_strategies SET result = ?, updated_at = ? WHERE task_id = ? AND updated_at = ? AND result = ?"
  ).bind(JSON.stringify(strategy), updatedAt, id, row.updated_at, row.result).run();
  if (!update.meta.changes) return conflict();
  return Response.json({ strategy, updatedAt });
}
