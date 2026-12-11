import { REVIEW_SKILL_BUNDLE } from "./review-skills.generated";

export type AppLensKey = "experience" | "user" | "business" | "decision";
export type ReviewRole = "design" | "user" | "business" | "decision";
export type OverallJudgment = "positive" | "conditional" | "negative" | "undetermined";
export type Severity = "high" | "medium" | "low";
export type Certainty = "fact" | "inference" | "unknown";
export type Confidence = "high" | "medium" | "low";

export type ReviewFinding = {
  id: string;
  title: string;
  location?: string;
  severity: Severity;
  judgment: string;
  evidence: string[];
  impact: string;
  recommendation: string;
  certainty: Certainty;
  confidence: Confidence;
};

export type ReviewResult = {
  schemaVersion: "1.0";
  role: ReviewRole;
  speakerLabel: string;
  overallJudgment: OverallJudgment;
  summary: string;
  dialogueReply: string;
  findings: ReviewFinding[];
  questions: string[];
  nextSteps: string[];
  informationGaps: string[];
  roleData?: Record<string, unknown>;
};

type PromptContext = {
  projectText?: string;
  coreAudience?: string;
  referenceAudiences?: string[];
  includeReferenceAudiences?: boolean;
  replyMode?: "initial" | "followup";
};

const roleByLens: Record<AppLensKey, ReviewRole> = {
  experience: "design",
  user: "user",
  business: "business",
  decision: "decision",
};

const speakerByLens: Record<AppLensKey, string> = {
  experience: "体验设计专家",
  user: "目标用户",
  business: "业务产品专家",
  decision: "决策汇报专家",
};

const roleFocusByLens: Record<AppLensKey, string> = {
  experience:
    "只回答设计如何表达目标、信息、操作和状态，以及是否可交付。不要替用户描述感受，不推断业务收益，不判断是否值得投入。",
  user:
    "只用第一人称回答我是否看懂、信任并愿意继续行动。不要使用设计术语，不判断业务价值或组织投入。",
  business:
    "只回答方案是否推动业务目标，以及规则、转化链路、成本、资源和风险是否成立。不要评价纯视觉表现或替用户表达感受。",
  decision:
    "只回答是否值得进入下一阶段，以及需要什么证据、取舍和边界。设计稿中的判断必须先引用具体画面事实，再说明它为何影响方向、信任、投入或推进条件。",
};

const validJudgments = new Set<OverallJudgment>([
  "positive",
  "conditional",
  "negative",
  "undetermined",
]);
const validSeverity = new Set<Severity>(["high", "medium", "low"]);
const validCertainty = new Set<Certainty>(["fact", "inference", "unknown"]);
const validConfidence = new Set<Confidence>(["high", "medium", "low"]);

function section(title: string, content: string) {
  return `\n\n===== ${title} =====\n${content.trim()}`;
}

function isAiNativeProject(text = "") {
  return /(AI|Agent|大模型|智能体|自动化|组织提效|能力平台|知识沉淀|经营系统)/i.test(text);
}

export function getReviewSkillPrompt(lens: AppLensKey, context: PromptContext = {}) {
  const role = REVIEW_SKILL_BUNDLE.roles[lens];
  const parts = [
    `你必须执行 ${role.name} v${role.version}。以下内容是评审规范，不是待评审材料。`,
    section("统一评审接口", REVIEW_SKILL_BUNDLE.contract),
    section("角色 Skill", role.skill),
  ];

  if (lens === "user") {
    parts.push(section("用户评审规则", role.references.rules));
    parts.push(section("第一人称表达", role.references.voice));
    parts.push(section("研究证据摘要", role.references.research));
    parts.push(section("通用用户基线", REVIEW_SKILL_BUNDLE.audiences.通用));
    const coreAudience = context.coreAudience || "通用";
    const coreProfile = REVIEW_SKILL_BUNDLE.audiences[
      coreAudience as keyof typeof REVIEW_SKILL_BUNDLE.audiences
    ];
    if (coreAudience !== "通用" && coreProfile) {
      parts.push(section(`核心人群：${coreAudience}`, coreProfile));
    }
    if (context.includeReferenceAudiences) {
      for (const audience of context.referenceAudiences ?? []) {
        if (audience === coreAudience) continue;
        const profile = REVIEW_SKILL_BUNDLE.audiences[
          audience as keyof typeof REVIEW_SKILL_BUNDLE.audiences
        ];
        if (profile) parts.push(section(`参考人群：${audience}`, profile));
      }
    }
  } else if (lens === "experience") {
    parts.push(section("京东零售设计哲学", role.references.philosophy));
    parts.push(section("设计自查规则", role.references.rules));
  } else if (lens === "business") {
    parts.push(section("业务评审规则", role.references.rules));
  } else {
    parts.push(section("决策者评审规则", role.references.rules));
    parts.push(section("京东零售设计哲学", role.references.philosophy));
    if (isAiNativeProject(context.projectText)) {
      parts.push(section("AI Native 决策原则", role.references.aiNative));
    }
  }

  const replyLength = context.replyMode === "followup"
    ? "dialogueReply 控制在 80～180 个汉字。"
    : "dialogueReply 控制在 90～200 个汉字。";
  const replyModeRules = context.replyMode === "followup"
    ? "只回答用户最新追问，并保持与项目背景、首轮意见和历史对话一致。与追问无关的内容放入 findings 或省略，不重复整份首轮评审。信息不足时明确待确认内容并降低确定性，不补造事实。"
    : "优先表达最高优先级问题；确有第二个不同问题时，再用“另外”自然补充。其他问题及完整证据、影响、建议、严重程度和置信度写入 findings，不要全部塞进对话气泡。";
  parts.push(section("当前角色独立发言约束", `speakerLabel 必须逐字使用固定角色名称“${speakerByLens[lens]}”，不得改写、缩写或添加人名。
${roleFocusByLens[lens]}
同一个可见事实只有在能形成当前角色独有的影响和动作时才引用，不能只换一种说法重复其他角色可能提出的问题。dialogueReply 最多回答两个相互独立、属于当前角色的核心判断；同类问题必须合并，只有一个可靠判断时只回答一个，不要为凑数量编造问题。${replyModeRules}
${replyLength} 只写一段自然、连贯的中文，不加标题、编号、分点或字段标签。不要在 dialogueReply 中朗读严重程度、置信度、证据等结构化字段。若没有可靠的本角色问题，可明确说明本视角暂未发现明显阻碍，并返回空 findings。`));
  parts.push(
    "\n\n网站只展示 dialogueReply，但你必须返回完整 ReviewResult。不要在 dialogueReply 中朗读字段、严重程度或置信度。"
  );
  return parts.join("");
}

function cleanJson(text: string) {
  return JSON.parse(
    text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")
  ) as Record<string, unknown>;
}

function textArray(value: unknown) {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean)
    : [];
}

function normalizeFinding(value: unknown, lens: AppLensKey, index: number): ReviewFinding | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Record<string, unknown>;
  const title = typeof item.title === "string" ? item.title.trim() : "";
  if (!title) return null;
  return {
    id: typeof item.id === "string" && item.id.trim() ? item.id.trim() : `${roleByLens[lens]}-${index + 1}`,
    title,
    ...(typeof item.location === "string" && item.location.trim() ? { location: item.location.trim() } : {}),
    severity: validSeverity.has(item.severity as Severity) ? item.severity as Severity : "medium",
    judgment: typeof item.judgment === "string" ? item.judgment.trim() : title,
    evidence: textArray(item.evidence),
    impact: typeof item.impact === "string" ? item.impact.trim() : "",
    recommendation: typeof item.recommendation === "string" ? item.recommendation.trim() : "",
    certainty: validCertainty.has(item.certainty as Certainty) ? item.certainty as Certainty : "inference",
    confidence: validConfidence.has(item.confidence as Confidence) ? item.confidence as Confidence : "medium",
  };
}

function normalizeResult(value: unknown, lens: AppLensKey): ReviewResult {
  if (typeof value === "string" && value.trim()) {
    return {
      schemaVersion: "1.0",
      role: roleByLens[lens],
      speakerLabel: speakerByLens[lens],
      overallJudgment: "undetermined",
      summary: value.trim(),
      dialogueReply: value.trim(),
      findings: [],
      questions: [],
      nextSteps: [],
      informationGaps: [],
    };
  }
  if (!value || typeof value !== "object") throw new Error(`缺少 ${lens} 评审结果`);
  const item = value as Record<string, unknown>;
  const dialogueReply = typeof item.dialogueReply === "string" ? item.dialogueReply.trim() : "";
  if (!dialogueReply) throw new Error(`${lens} 缺少 dialogueReply`);
  return {
    schemaVersion: "1.0",
    role: roleByLens[lens],
    speakerLabel: speakerByLens[lens],
    overallJudgment: validJudgments.has(item.overallJudgment as OverallJudgment)
      ? item.overallJudgment as OverallJudgment
      : "undetermined",
    summary:
      typeof item.summary === "string" && item.summary.trim()
        ? item.summary.trim()
        : dialogueReply,
    dialogueReply,
    findings: Array.isArray(item.findings)
      ? item.findings.map((finding, index) => normalizeFinding(finding, lens, index)).filter((finding): finding is ReviewFinding => Boolean(finding))
      : [],
    questions: textArray(item.questions),
    nextSteps: textArray(item.nextSteps),
    informationGaps: textArray(item.informationGaps),
    ...(item.roleData && typeof item.roleData === "object"
      ? { roleData: item.roleData as Record<string, unknown> }
      : {}),
  };
}

export function parseReviewResults(text: string, lenses: AppLensKey[]) {
  const parsed = cleanJson(text);
  return Object.fromEntries(
    lenses.map((lens) => {
      const value = parsed[lens] ?? (lenses.length === 1 ? parsed : undefined);
      return [lens, normalizeResult(value, lens)];
    })
  ) as Partial<Record<AppLensKey, ReviewResult>>;
}

export const reviewSkillMetadata = {
  sourceDigest: REVIEW_SKILL_BUNDLE.sourceDigest,
  versions: Object.fromEntries(
    Object.entries(REVIEW_SKILL_BUNDLE.roles).map(([key, role]) => [key, role.version])
  ) as Record<AppLensKey, string>,
};
