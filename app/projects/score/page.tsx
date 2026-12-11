"use client";

import { useEffect, useRef, useState } from "react";
import DashboardSidebar from "../../components/DashboardSidebar";
import ProjectTopbar from "../../components/ProjectTopbar";
import StageProgress from "../../components/StageProgress";
import NightingaleIcon from "../../components/NightingaleIcon";
import { personalAgentHeaders } from "../../lib/personalAgentConfig";
import { deleteSolutionForProject, newDesignPoint, readSolutionForProject, saveSolution, solutionReviewStorageKey, type DesignPoint, type SolutionPackage } from "../../lib/localSolutionStore";
import { deleteSolutionImages, readSolutionImages, readSolutionImagesForReview, saveSolutionImagesForReview, type StoredSolutionImage } from "../../lib/solutionImageStore";

type Lens = "experience" | "user" | "business" | "decision";
type Finding = { id: string; title: string; evidence: string[]; impact: string; recommendation: string };
type RoleResult = { speakerLabel: string; dialogueReply: string; findings: Finding[]; questions: string[]; nextSteps: string[]; informationGaps: string[] };
type Message = { role: string; content: string; kind?: "user" | "reviewer"; reviewResult?: Record<string, RoleResult>; replyToContent?: string; replyToRole?: string };
type Score = { name: string; score: number; reason: string };
type SolutionReview = { overallScore?: number; summary?: string; businessGoals?: Array<{ goal: string; score: number; finding: string }>; reviews?: Array<{ id: string; highlights?: string; criteria: Array<{ name: string; score: number; reason: string; conclusion?: string }>; verdict: string; keywords: string[]; findings: string[]; gaps: string[]; recommendations: string[] }> };
type Session = { id: string; createdAt: string; savedAt?: string | null; solution?: SolutionPackage; settings: { coreAudience: string; referenceAudiences: string[]; supplemental: string; focus: string; selectedLenses: Lens[] }; initialOpinions: Record<string, string>; reviewResults: Record<string, RoleResult>; messages: Message[]; summary?: Record<string, { title: string; detail: string }>; solutionReview?: SolutionReview; scores?: Score[] };
type Project = { projectName?: string; designType?: string; projectKind?: string; answers?: Record<string, string[]>; customValues?: Record<string, string>; meetingContext?: { keyPoints?: string[]; extractedText?: string; link?: string } };

const roleLabels: Record<Lens, string> = { experience: "体验设计专家", user: "目标用户", business: "业务产品专家", decision: "决策汇报专家" };
const roleHints: Record<Lens, string> = { experience: "视觉、交互与信息架构", user: "理解、动机与行动障碍", business: "目标、规则与信息缺口", decision: "价值、取舍与汇报准备" };
const audiences = ["通用", "学生一族", "银发一族", "都市家庭", "小镇家庭", "都市Z世代", "都市蓝领", "都市中产", "小镇青年", "小镇中年", "小镇中产", "大众用户", "年轻用户", "家庭用户", "专业用户", "银发用户"];
const kindLabels: Record<string, string> = { interaction: "互动", marketing: "大促", brand: "品牌" };
const roleNames: Record<string, string> = { experience: "体验设计专家", user: "目标用户", business: "业务产品专家", decision: "决策汇报专家" };
const roleInitials: Record<string, string> = { experience: "设", user: "用", business: "业", decision: "决" };
const emptySummaryLabels = { agreement: "无共识内容", difference: "无分歧与待确认内容", nextStep: "无下一步内容" } as const;
function isEmptySummary(summary?: Session["summary"]) {
  return Boolean(summary && Object.keys(emptySummaryLabels).every((key) => summary[key]?.title === emptySummaryLabels[key as keyof typeof emptySummaryLabels] && summary[key]?.detail === emptySummaryLabels[key as keyof typeof emptySummaryLabels]));
}
function hasSummaryContent(summary?: Session["summary"]) {
  return Boolean(summary && Object.keys(emptySummaryLabels).some((key) => {
    const item = summary[key]; const emptyText = emptySummaryLabels[key as keyof typeof emptySummaryLabels];
    return item && (item.title !== emptyText || item.detail !== emptyText);
  }));
}

function scoreOutOfFive(value?: number) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const normalized = value > 5 ? Math.round(value / 20) : Math.round(value);
  return Math.max(1, Math.min(5, normalized));
}

function scoreTone(value: number | null) {
  return value === null ? "" : value <= 1 ? "score-low" : value <= 3 ? "score-medium" : "score-high";
}

function metricTone(metric: string) {
  const name = metric.trim();
  const fixed: Record<string, string> = {
    "活动参与率": "red",
    "人均参与次数": "blue",
    "次日留存率": "green",
    "任务点击率": "red",
    "任务完成率": "blue",
    "任务面板退出率": "green",
  };
  if (fixed[name]) return `metric-tone-${fixed[name]}`;
  if (/(留存率|退出率|回访率)/.test(name)) return "metric-tone-green";
  if (/(完成率|人均.*次数|参与次数|访问次数)/.test(name)) return "metric-tone-blue";
  if (/(点击率|参与率|转化率)/.test(name)) return "metric-tone-red";
  const hash = Array.from(name).reduce((value, char) => (value * 31 + char.charCodeAt(0)) >>> 0, 7);
  return ["metric-tone-red", "metric-tone-blue", "metric-tone-green"][hash % 3];
}

function shortConclusion(value: string | undefined, fallback: string) {
  const text = (value || fallback).trim();
  return Array.from(text).slice(0, 10).join("");
}

function summaryBullets(value: string) {
  const items = value.split(/\n|[；;。]/).map((item) => item.replace(/^\s*[•·*-]\s*/, "").trim()).filter(Boolean);
  return (items.length ? items : [value]).slice(0, 3);
}

function cropSolutionImage(dataUrl: string, crop?: DesignPoint["crop"]) {
  if (!crop || typeof Image === "undefined") return Promise.resolve(dataUrl);
  return new Promise<string>((resolve) => {
    const image = new Image();
    image.onload = () => {
      const x = Math.max(0, Math.min(1, crop.x)); const y = Math.max(0, Math.min(1, crop.y));
      const width = Math.max(0.01, Math.min(1 - x, crop.width)); const height = Math.max(0.01, Math.min(1 - y, crop.height));
      const sourceX = Math.round(image.naturalWidth * x); const sourceY = Math.round(image.naturalHeight * y);
      const sourceWidth = Math.max(1, Math.round(image.naturalWidth * width)); const sourceHeight = Math.max(1, Math.round(image.naturalHeight * height));
      const canvas = document.createElement("canvas"); canvas.width = sourceWidth; canvas.height = sourceHeight;
      const context = canvas.getContext("2d");
      if (!context) { resolve(dataUrl); return; }
      context.drawImage(image, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, sourceWidth, sourceHeight);
      resolve(canvas.toDataURL("image/jpeg", 0.94));
    };
    image.onerror = () => resolve(dataUrl);
    image.src = dataUrl;
  });
}

function ConversationMessage({ item, onQuote, onEdit, index, editing = false, editDraft = "", onEditDraftChange, onSaveEdit, onCancelEdit }: { item: Message; onQuote: (item: Message) => void; onEdit?: (item: Message, index: number) => void; index?: number; editing?: boolean; editDraft?: string; onEditDraftChange?: (value: string) => void; onSaveEdit?: () => void; onCancelEdit?: () => void }) {
  const isUser = item.kind === "user" || (item.role === "user" && !item.reviewResult);
  if (isUser) return <article className={`review-chat-turn user-turn${editing ? " editing" : ""}`}><span className="review-chat-speaker">你</span><div className="review-chat-bubble-wrap">{editing ? <div className="review-chat-bubble review-chat-editing"><textarea aria-label="编辑已发送消息" value={editDraft} onChange={(event) => onEditDraftChange?.(event.target.value)} autoFocus onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key === "Enter") onSaveEdit?.(); if (event.key === "Escape") onCancelEdit?.(); }} /><div><button type="button" className="review-edit-cancel" onClick={onCancelEdit}>取消</button><button type="button" className="review-edit-save" disabled={!editDraft.trim()} onClick={onSaveEdit}>发送</button></div></div> : <><div className="review-chat-bubble">{item.replyToContent && <blockquote className="review-chat-quote"><small>回复 {roleNames[item.replyToRole || ""] || "评审角色"}</small>{item.replyToContent}</blockquote>}{item.content}</div>{onEdit && index !== undefined && <button className="review-edit-action" type="button" aria-label="编辑这条消息" title="编辑" onClick={() => onEdit(item, index)}><NightingaleIcon name="edit" size={16} /></button>}</>}</div></article>;
  const speakerLabel = roleNames[item.role] || item.role;
  const dialogueReply = item.reviewResult?.[item.role]?.dialogueReply || item.content;
  return <article className="review-chat-turn role-turn"><span className={`review-role-avatar avatar-${item.role}`} aria-hidden="true">{roleInitials[item.role] || "评"}</span><div className="review-chat-content"><div className="review-chat-speaker">{speakerLabel}</div><div className="review-chat-message-row"><div className="review-chat-bubble">{dialogueReply}</div><button className="review-quote-action" type="button" aria-label="追问此评审内容" onClick={() => onQuote({ ...item, content: dialogueReply })}><NightingaleIcon name="message" size={20}/><span>追问</span></button></div></div></article>;
}

function TypingMessage({ role }: { role: Lens }) {
  return <article className="review-chat-turn role-turn typing-turn" aria-label={`${roleNames[role]}正在思考`}><span className={`review-role-avatar avatar-${role}`} aria-hidden="true">{roleInitials[role]}</span><div className="review-chat-content"><div className="review-chat-speaker">{roleNames[role]}</div><div className="review-chat-message-row"><div className="review-chat-bubble review-typing-bubble" aria-hidden="true"><span className="review-typing-dots"><i>•</i><i>•</i><i>•</i></span></div></div></div></article>;
}

export default function ScorePage() {
  const [solution, setSolution] = useState<ReturnType<typeof readSolutionForProject>>(null);
  const [solutionImages, setSolutionImages] = useState<StoredSolutionImage[]>([]);
  const [projectId, setProjectId] = useState("");
  const [project, setProject] = useState<Project>({});
  const [sessions, setSessions] = useState<Session[]>([]);
  const [sessionId, setSessionId] = useState("");
  const [phase, setPhase] = useState<"setup" | "identify" | "discussion" | "summary">("setup");
  const [designPoints, setDesignPoints] = useState<DesignPoint[]>([]);
  const [metricDrafts, setMetricDrafts] = useState<Record<string, string>>({});
  const [customMetricOpen, setCustomMetricOpen] = useState<Record<string, boolean>>({});
  const [identifyLoading, setIdentifyLoading] = useState(false);
  const [identifyProgress, setIdentifyProgress] = useState(0);
  const [coreAudience, setCoreAudience] = useState("通用");
  const [referenceAudiences, setReferenceAudiences] = useState<string[]>([]);
  const [supplemental, setSupplemental] = useState("");
  const [focus, setFocus] = useState("");
  const [selectedLenses, setSelectedLenses] = useState<Lens[]>(["experience", "user", "business", "decision"]);
  const [respondingLenses, setRespondingLenses] = useState<Lens[]>(["experience", "user", "business", "decision"]);
  const [question, setQuestion] = useState("");
  const [editingMessage, setEditingMessage] = useState<{ item: Message; index: number } | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [replyTo, setReplyTo] = useState<{ content: string; role: Lens } | null>(null);
  const [roleMenuOpen, setRoleMenuOpen] = useState(false);
  const [pendingFollowup, setPendingFollowup] = useState<{ userMessage: Message; roles: Lens[] } | null>(null);
  const [streamedReplies, setStreamedReplies] = useState<Partial<Record<Lens, string>>>({});
  const [pendingReviewRoles, setPendingReviewRoles] = useState<Lens[]>([]);
  const [reviewRoleErrors, setReviewRoleErrors] = useState<Partial<Record<Lens, string>>>({});
  const pendingReviewRef = useRef<HTMLDivElement>(null);
  const pendingTurnRef = useRef<HTMLDivElement>(null);
  const questionInputRef = useRef<HTMLTextAreaElement>(null);
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const followupAbortRef = useRef<AbortController | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryProgress, setSummaryProgress] = useState(0);
  const current = sessions.find((item) => item.id === sessionId) || null;
  const background = [project.meetingContext?.extractedText, ...(project.meetingContext?.keyPoints || []), project.meetingContext?.link ? `背景链接：${project.meetingContext.link}` : ""].filter(Boolean).join("\n");
  const businessGoals = [...(project.answers?.goal || []), ...(project.customValues?.goal?.trim() ? [project.customValues.goal.trim()] : [])];

  const persist = (next: Session[]) => { setSessions(next); if (projectId) window.localStorage.setItem(solutionReviewStorageKey(projectId), JSON.stringify({ schemaVersion: 5, projectId, sessions: next, summary: next.at(-1)?.summary })); };
  const context = () => ({ projectName: project.projectName || solution?.projectName || "", projectType: kindLabels[project.designType || ""] || project.projectKind || "", background, goal: [...businessGoals, focus].filter(Boolean).join("；"), supplemental, solutionName: solution?.solutionName });

  useEffect(() => {
    const id = window.localStorage.getItem("design-lab-current-project-id") || ""; setProjectId(id); const savedSolution = readSolutionForProject(id); setSolution(savedSolution); setDesignPoints(savedSolution?.designPoints || []);
    try { setProject(JSON.parse(window.localStorage.getItem("design-lab-project-draft") || "{}")); } catch { setProject({}); }
    try {
      const cached = JSON.parse(window.localStorage.getItem(solutionReviewStorageKey(id)) || "null");
      const previous: Session[] = cached?.sessions || (cached?.schemaVersion === 3 ? [{ id: "legacy-review", createdAt: new Date().toISOString(), settings: { coreAudience: "通用", referenceAudiences: [], supplemental: "", focus: "", selectedLenses: [] }, initialOpinions: {}, reviewResults: {}, messages: [], summary: { agreement: { title: "历史评价", detail: String(cached.summary || "旧版自动评价结果") }, difference: { title: "", detail: "" }, nextStep: { title: "", detail: "" } } }] : []);
      setSessions(previous);
      if (savedSolution && !savedSolution.boundReviewId) { setSessionId(""); setSolution(savedSolution); setDesignPoints(savedSolution.designPoints || []); void readSolutionImages().then(setSolutionImages).catch(() => setSolutionImages([])); return; }
      const last = previous.at(-1); if (last) { setSessionId(last.id); setCoreAudience(last.settings.coreAudience || "通用"); setReferenceAudiences(last.settings.referenceAudiences || []); setSupplemental(last.settings.supplemental || ""); setFocus(last.settings.focus || ""); setSelectedLenses(last.settings.selectedLenses || ["experience", "user", "business", "decision"]); if (last.solution) { setSolution(last.solution); setDesignPoints(last.solution.designPoints || []); void readSolutionImagesForReview(last.id).then(setSolutionImages).catch(() => setSolutionImages([])); } else void readSolutionImages().then(setSolutionImages).catch(() => setSolutionImages([])); if (new URLSearchParams(window.location.search).get("phase") === "summary" || last.summary || last.solutionReview) setPhase("summary"); else if (last.solution || (last.initialOpinions && Object.keys(last.initialOpinions).length)) setPhase("discussion"); } else void readSolutionImages().then(setSolutionImages).catch(() => setSolutionImages([]));
    } catch { setSessions([]); }
  }, []);

  useEffect(() => { if (pendingFollowup) pendingTurnRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [pendingFollowup]);
  useEffect(() => { if (pendingReviewRoles.length) pendingReviewRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [pendingReviewRoles.length]);
  useEffect(() => {
    if (!identifyLoading) return;
    const timer = window.setInterval(() => setIdentifyProgress((progress) => Math.min(95, progress + 1)), 300);
    return () => window.clearInterval(timer);
  }, [identifyLoading]);
  useEffect(() => {
    if (!summaryLoading) return;
    const timer = window.setInterval(() => setSummaryProgress((progress) => Math.min(95, progress + 1)), 500);
    return () => window.clearInterval(timer);
  }, [summaryLoading]);

  const identifyDesignPoints = async () => {
    if (!solution || !solutionImages.length) { setNotice("请先上传方案截图"); return; }
    setPhase("identify"); setIdentifyProgress(0); setIdentifyLoading(true); setNotice("正在识别方案设计点与业务指标…");
    const response = await fetch("/api/solution-analysis", { method: "POST", headers: { "content-type": "application/json", ...personalAgentHeaders() }, body: JSON.stringify({ projectName: project.projectName || solution.projectName, solutionName: solution.solutionName, projectContext: { ...context(), coreAudience, referenceAudiences, background }, supplemental, businessGoals, images: solutionImages.map((image) => image.dataUrl) }) }).catch(() => null);
    const data = await response?.json().catch(() => null);
    if (!response?.ok || !Array.isArray(data?.designPoints) || !data.designPoints.length) { setNotice(data?.error || "设计点识别失败，可以手动新增设计点"); setIdentifyProgress(100); window.setTimeout(() => { setIdentifyLoading(false); setIdentifyProgress(0); }, 220); return; }
    const normalized = await Promise.all(data.designPoints.map(async (point: Partial<DesignPoint>, index: number) => {
      const originalImage = typeof point.sourceImageIndex === "number" ? solutionImages[point.sourceImageIndex]?.dataUrl : undefined;
      const screenshot = point.screenshot || (originalImage ? await cropSolutionImage(originalImage, point.crop) : undefined);
      return { ...newDesignPoint(index), ...point, id: point.id || `point-${Date.now()}-${index}`, title: point.title || "", location: point.location || "", description: point.description || "", strategy: point.strategy || "", metrics: point.metrics?.length ? point.metrics : point.metric ? [point.metric] : [], metric: point.metrics?.[0] || point.metric || "", screenshot, crop: undefined };
    }));
    setDesignPoints(normalized); setIdentifyProgress(100); setNotice(`已识别 ${normalized.length} 个设计点，请检查并补充业务指标`); window.setTimeout(() => { setIdentifyLoading(false); setIdentifyProgress(0); }, 220);
  };
  const updateDesignPoint = (id: string, patch: Partial<DesignPoint>) => setDesignPoints((points) => points.map((point) => point.id === id ? { ...point, ...patch } : point));
  const addPointMetric = (id: string, value: string) => { const additions = value.split(/[，,\n]/).map((item) => item.trim()).filter(Boolean); if (additions.length) setDesignPoints((points) => points.map((point) => { if (point.id !== id) return point; const metrics = [...new Set([...(point.metrics || []), ...additions])]; return { ...point, metrics, metric: metrics[0] || "" }; })); setMetricDrafts((drafts) => ({ ...drafts, [id]: "" })); };
  const saveDesignPoints = () => {
    if (!solution) return false;
    const incomplete = designPoints.find((point) => !point.title.trim() || !point.metrics?.length);
    if (!designPoints.length || incomplete) { setNotice("每个设计点都需要名称和至少一个关联业务指标"); return false; }
    const updatedSolution = { ...solution, designPoints }; saveSolution(updatedSolution); setSolution(updatedSolution); setNotice(""); return true;
  };
  const startReview = async () => {
    if (!solution) { setNotice("请先导入方案"); return; } if (!selectedLenses.length) { setNotice("至少选择一个评审视角"); return; } if (!saveDesignPoints()) return;
    const lenses = [...selectedLenses];
    const reviewId = solution.boundReviewId || `review-${Date.now()}`;
    const boundSolution: SolutionPackage = { ...solution, boundReviewId: reviewId, designPoints };
    let session: Session = { id: reviewId, createdAt: new Date().toISOString(), savedAt: null, solution: boundSolution, settings: { coreAudience, referenceAudiences, supplemental, focus, selectedLenses: lenses }, initialOpinions: {}, reviewResults: {}, messages: [] };
    try { await saveSolutionImagesForReview(reviewId, solutionImages); } catch { setNotice("本轮方案截图保存失败，请重试"); return; }
    persist([...sessions.filter((item) => item.id !== session.id), session]); setSessionId(session.id); setPhase("discussion"); setPendingReviewRoles(lenses); setReviewRoleErrors({}); setLoading(true); setNotice("多角色正在分别评审方案…");
    deleteSolutionForProject(projectId); await deleteSolutionImages().catch(() => undefined);
    setSolution(boundSolution);
    const response = await fetch("/api/review", { method: "POST", headers: { "content-type": "application/json", ...personalAgentHeaders() }, body: JSON.stringify({ ...context(), background: [background, supplemental && `本轮补充背景：${supplemental}`].filter(Boolean).join("\n"), coreAudience, referenceAudiences, goal: [...businessGoals, focus].filter(Boolean).join("；"), selectedLenses: lenses, images: solutionImages.map((image) => image.dataUrl), designPoints: designPoints.map((point) => ({ id: point.id, title: point.title, location: point.location, description: point.description, strategy: point.strategy, metrics: point.metrics, screenshot: point.screenshot })) }) }).catch(() => null);
    if (!response?.ok || !response.body) { const data = await response?.json().catch(() => null); setPendingReviewRoles([]); setNotice(data?.error || "评审生成失败，请检查 AI 配置"); setLoading(false); return; }
    type ReviewStreamEvent = { type?: string; role?: Lens; result?: RoleResult; error?: string; errors?: Array<{ role: Lens; error: string }> };
    const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = ""; let streamError = ""; let failedRoles = 0;
    while (true) {
      const { value, done } = await reader.read(); if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      const events = buffer.split("\n\n"); buffer = events.pop() || "";
      for (const event of events) {
        const dataLine = event.split("\n").find((line) => line.startsWith("data:")); if (!dataLine) continue;
        let item: ReviewStreamEvent; try { item = JSON.parse(dataLine.slice(5).trim()); } catch { continue; }
        if (item.type === "role-complete" && item.role && item.result) {
          const result = item.result;
          session = { ...session, initialOpinions: { ...session.initialOpinions, [item.role]: result.dialogueReply }, reviewResults: { ...session.reviewResults, [item.role]: result }, messages: [...session.messages, { role: item.role, kind: "reviewer", content: result.dialogueReply, reviewResult: { [item.role]: result } }] };
          persist([...sessions.filter((entry) => entry.id !== session.id), session]); setPendingReviewRoles((roles) => roles.filter((role) => role !== item.role));
        } else if (item.type === "role-error" && item.role) {
          failedRoles += 1; setPendingReviewRoles((roles) => roles.filter((role) => role !== item.role)); setReviewRoleErrors((errors) => ({ ...errors, [item.role!]: item.error || "评审生成失败" }));
        } else if (item.type === "error") streamError = item.error || "评审生成失败";
        else if (item.type === "done" && item.errors?.length) setReviewRoleErrors((errors) => ({ ...errors, ...Object.fromEntries(item.errors!.map((failure) => [failure.role, failure.error])) }));
      }
    }
    setPendingReviewRoles([]); setLoading(false);
    setNotice(streamError || (failedRoles ? `已完成 ${session.messages.length} 个角色评审，${failedRoles} 个角色未完成` : "首轮多角色评审已完成"));
  };

  const askFollowUp = async (questionOverride?: string, historyOverride?: Message[], quotedOverride?: { content: string; role: Lens } | null) => {
    if (!current || !(questionOverride ?? question).trim() || !respondingLenses.length) return;
    const submittedQuestion = (questionOverride ?? question).trim(); const quotedMessage = quotedOverride === undefined ? replyTo : quotedOverride; const targetRoles = [...respondingLenses]; const priorMessages = historyOverride ?? current.messages;
    const userMessage: Message = { role: "user", kind: "user", content: submittedQuestion, ...(quotedMessage ? { replyToContent: quotedMessage.content, replyToRole: quotedMessage.role } : {}) };
    setPendingFollowup({ userMessage, roles: targetRoles }); setStreamedReplies({}); setQuestion(""); setReplyTo(null); setRoleMenuOpen(false); setLoading(true); setNotice("");
    const controller = new AbortController(); followupAbortRef.current = controller;
    const response = await fetch("/api/follow-up", { method: "POST", signal: controller.signal, headers: { "content-type": "application/json", ...personalAgentHeaders() }, body: JSON.stringify({ question: submittedQuestion, replyToContent: quotedMessage?.content, respondingLenses: targetRoles, initialOpinions: current.initialOpinions, messages: [...priorMessages, userMessage], projectContext: { ...context(), supplemental }, coreAudience, referenceAudiences, designPoints: designPoints.map(({ title, description, strategy, metrics }) => ({ title, description, strategy, metrics })) }) }).catch(() => null);
    if (controller.signal.aborted) return;
    if (!response?.ok || !response.body) { const data = await response?.json().catch(() => null); setPendingFollowup(null); setQuestion(submittedQuestion); setReplyTo(quotedMessage); setNotice(data?.error || "追问失败"); setLoading(false); return; }
    type FollowupStreamEvent = { type?: string; role?: Lens; content?: string; replies?: Record<string, string>; reviewResults?: Record<string, RoleResult>; errors?: Array<{ role: Lens; error: string }>; error?: string };
    const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = ""; const finalEvent: { value: FollowupStreamEvent | null } = { value: null };
    while (true) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try { chunk = await reader.read(); } catch { if (controller.signal.aborted) return; throw new Error("追问连接中断"); }
      if (controller.signal.aborted) return;
      const { value, done } = chunk; if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      const events = buffer.split("\n\n"); buffer = events.pop() || "";
      for (const event of events) {
        const dataLine = event.split("\n").find((line) => line.startsWith("data:")); if (!dataLine) continue;
        let eventData: FollowupStreamEvent;
        try { eventData = JSON.parse(dataLine.slice(5).trim()); } catch { continue; }
        if (eventData?.type === "delta" && eventData.role) setStreamedReplies((values) => ({ ...values, [eventData!.role!]: eventData!.content || "" }));
        else if (eventData.type === "done" || eventData.type === "error") finalEvent.value = eventData;
      }
    }
    const finalData = finalEvent.value;
    if (!finalData?.reviewResults || !Object.keys(finalData.reviewResults).length) { setPendingFollowup(null); setStreamedReplies({}); setQuestion(submittedQuestion); setReplyTo(quotedMessage); setNotice(finalData?.error || "追问失败"); setLoading(false); return; }
    const completedMessages = Object.entries(finalData.replies || {}).map(([role, content]) => ({ role, kind: "reviewer" as const, content: String(content), reviewResult: { [role]: finalData.reviewResults![role] } }));
    const updated: Session = { ...current, messages: [...priorMessages, userMessage, ...completedMessages], reviewResults: { ...current.reviewResults, ...finalData.reviewResults } };
    persist(sessions.map((item) => item.id === current.id ? updated : item)); setPendingFollowup(null); setStreamedReplies({}); setNotice(finalData.errors?.length ? `部分角色回复失败：${finalData.errors.map((item) => item.error).join("；")}` : "追问回复已加入本轮记录"); setLoading(false);
  };
  const quoteMessage = (item: Message) => { if (!(item.role in roleLabels)) return; setNotice(""); setReplyTo({ content: item.content, role: item.role as Lens }); setRespondingLenses([item.role as Lens]); setRoleMenuOpen(false); window.setTimeout(() => questionInputRef.current?.focus(), 0); };
  const editUserMessage = (item: Message, index: number) => { followupAbortRef.current?.abort(); followupAbortRef.current = null; setPendingFollowup(null); setStreamedReplies({}); setLoading(false); setEditingMessage({ item, index }); setEditDraft(item.content); setNotice(""); };
  const saveEditedMessage = () => {
    if (!current || !editingMessage || !editDraft.trim()) return;
    const { item, index } = editingMessage; const priorMessages = current.messages.slice(0, index); const quote = item.replyToContent && item.replyToRole && item.replyToRole in roleLabels ? { content: item.replyToContent, role: item.replyToRole as Lens } : null;
    setEditingMessage(null); setEditDraft(""); setNotice("正在根据修改后的内容重新生成专家回复");
    void askFollowUp(editDraft.trim(), priorMessages, quote);
  };

  const makeSummary = async () => {
    if (!current || summaryLoading || !solution) return; setPhase("summary"); setSummaryProgress(0); window.history.replaceState(null, "", "/projects/score?phase=summary"); setSummaryLoading(true); setNotice("");
    const headers = { "content-type": "application/json", ...personalAgentHeaders() };
    const [summaryResponse, scoreResponse] = await Promise.all([
      fetch("/api/summary", { method: "POST", headers, body: JSON.stringify({ projectName: project.projectName, messages: current.messages }) }).catch(() => null),
      fetch("/api/solution-review", { method: "POST", headers, body: JSON.stringify({ projectName: project.projectName || solution.projectName, solutionName: solution.solutionName, businessGoals, projectContext: { ...context(), coreAudience, referenceAudiences, background }, designPoints: designPoints.map(({ id, title, description, strategy, metrics }) => ({ id, title, description, strategy, metrics })) }) }).catch(() => null),
    ]);
    const summaryData = await summaryResponse?.json().catch(() => null); const scoreData = await scoreResponse?.json().catch(() => null);
    const updated: Session = { ...current, ...(summaryResponse?.ok && summaryData?.summary ? { summary: summaryData.summary } : {}), ...(scoreResponse?.ok && Array.isArray(scoreData?.reviews) ? { solutionReview: scoreData as SolutionReview } : {}) };
    persist(sessions.map((item) => item.id === current.id ? updated : item));
    const failures = [!summaryResponse?.ok || !summaryData?.summary ? summaryData?.error || "总结生成失败" : "", !scoreResponse?.ok || !Array.isArray(scoreData?.reviews) ? scoreData?.error || "方案评分生成失败" : ""].filter(Boolean);
    setNotice(failures.length ? failures.join("；") : "评审总结与方案评分已生成"); setSummaryProgress(100); setSummaryLoading(false); window.setTimeout(() => window.location.assign("/projects/score?phase=summary"), 250);
  };

  const saveReviewToProject = () => {
    if (!current || !current.summary || !current.solutionReview || summaryLoading || current.savedAt) return;
    const updated = { ...current, savedAt: new Date().toISOString() };
    persist(sessions.map((item) => item.id === current.id ? updated : item));
    setNotice("评审结论已保存到项目");
  };

  return <main className="research-page solution-workflow"><DashboardSidebar projectActive /><section className="research-main"><ProjectTopbar section="方案评审" /><div className="solution-content review-workflow-content">
    <StageProgress steps={["上传方案截图", "评审背景", "识别设计点", "多角色评审", "总结与评分"]} active={phase === "setup" ? 2 : phase === "identify" ? 3 : phase === "discussion" ? 4 : 5} />
    {!solution ? <section className="workflow-empty"><span><NightingaleIcon name="arrowUp" size={24} /></span><h2>还没有导入方案</h2><p>先上传方案截图，再补充评审信息、识别设计点并完成评分。</p><button type="button" onClick={() => { window.location.href = "/projects/import"; }}>导入已有方案</button></section> : <>
      {phase === "setup" && <section className="workflow-section review-setup"><div className="workflow-heading"><div><h2>评审背景</h2></div></div>
        <div className="review-form-grid"><label>核心人群<select value={coreAudience} onChange={(event) => { const nextAudience = event.target.value; setCoreAudience(nextAudience); setReferenceAudiences((values) => values.filter((value) => value !== nextAudience)); }}>{audiences.map((item) => <option key={item}>{item}</option>)}</select></label>
          <div className="review-wide"><span className="review-field-label">参考人群 <small>可多选</small></span><div className="review-audience-chips">{audiences.filter((item) => item !== "通用" && item !== coreAudience).map((item) => <button className={referenceAudiences.includes(item) ? "selected" : ""} type="button" key={item} aria-pressed={referenceAudiences.includes(item)} onClick={() => setReferenceAudiences((values) => values.includes(item) ? values.filter((value) => value !== item) : [...values, item])}>{item}</button>)}</div></div>
          <label className="review-wide">本轮补充背景 <small>选填 · 不覆盖项目背景</small><textarea value={supplemental} onChange={(event) => setSupplemental(event.target.value)} placeholder="补充本次评审特有的限制、上下文或变化" /></label>
          <label className="review-wide">本次希望重点评审什么？<textarea value={focus} onChange={(event) => setFocus(event.target.value)} placeholder="例如：首屏信息层级是否清楚、规则是否容易理解" /></label>
          <div className="review-wide"><span className="review-field-label">选择评审视角 <small>至少选择一个</small></span><div className="review-lenses">{(Object.keys(roleLabels) as Lens[]).map((lens) => <button type="button" className={selectedLenses.includes(lens) ? "selected" : ""} aria-pressed={selectedLenses.includes(lens)} key={lens} onClick={() => setSelectedLenses((values) => values.includes(lens) ? values.filter((item) => item !== lens) : [...values, lens])}><span aria-hidden="true" /><b>{roleLabels[lens]}</b><small>{roleHints[lens]}</small></button>)}</div></div>
        </div><div className="review-context-preview"><b>共享项目背景</b><p>{background || "暂无项目背景"}</p>{project.meetingContext?.link && <a href={project.meetingContext.link} target="_blank" rel="noreferrer">查看项目背景来源</a>}</div></section>}
      {phase === "identify" && <section className="workflow-section review-identify-section"><div className="workflow-heading"><div className="review-summary-section-title"><small>DESIGN POINTS</small><h2>识别并确认设计点</h2></div></div>{!identifyLoading && <div className="review-identify-toolbar"><button className="secondary-button icon-text-button" type="button" disabled={identifyLoading} onClick={() => void identifyDesignPoints()}><img src="/icons/retry-nightingale-regular.svg" alt="" />{identifyLoading ? "正在识别…" : designPoints.length ? "重新识别设计点" : "从截图识别设计点"}</button><button className="secondary-button icon-text-button" type="button" onClick={() => setDesignPoints((points) => [...points, newDesignPoint(points.length)])}><NightingaleIcon name="plus" size={18} />手动新增设计点</button></div>}{identifyLoading ? <div className="review-identify-loading"><span>正在识别设计点与业务指标…</span><div className="review-identify-progress-row"><div role="progressbar" aria-label="正在识别设计点与业务指标" aria-valuemin={0} aria-valuemax={100} aria-valuenow={identifyProgress}><i style={{ width: `${identifyProgress}%` }} /></div><strong>{identifyProgress}%</strong></div></div> : designPoints.length ? <div className="review-design-points">{designPoints.map((point, index) => <article className="review-design-point" key={point.id}><div className="review-design-point-heading"><span>{String(index + 1).padStart(2, "0")}</span><strong>{point.title || "未命名设计点"}</strong><button className="review-design-point-delete icon-only-button" type="button" aria-label={`删除设计点 ${point.title || index + 1}`} onClick={() => setDesignPoints((points) => points.filter((item) => item.id !== point.id))}><img src="/icons/delete-regular.svg" width={24} height={24} alt="" /></button></div>{point.screenshot && <figure className="review-design-point-screenshot"><img src={point.screenshot} alt={`${point.title || "设计点"}对应截图`} /></figure>}<div className="review-design-point-fields"><label>设计点名称<input value={point.title} onChange={(event) => updateDesignPoint(point.id, { title: event.target.value })} placeholder="例如：地图页快捷入口" /></label><label>关联设计策略<input value={point.strategy} onChange={(event) => updateDesignPoint(point.id, { strategy: event.target.value })} placeholder="例如：降低参与门槛" /></label><div className="review-point-metrics"><span>关联业务指标</span><div className="review-point-metric-options"><div className="review-point-metric-chips">{(point.metrics || []).map((metric) => <span className="review-point-metric-chip" key={metric}>{metric}<button type="button" aria-label={`移除指标 ${metric}`} onClick={() => { const metrics = (point.metrics || []).filter((item) => item !== metric); updateDesignPoint(point.id, { metrics, metric: metrics[0] || "" }); }}><NightingaleIcon name="close" size={14} /></button></span>)}</div><button className="review-custom-metric-trigger" type="button" onClick={() => setCustomMetricOpen((open) => ({ ...open, [point.id]: true }))}>＋ 自定义</button></div>{customMetricOpen[point.id] && <div className="custom-input-wrap review-custom-metric-input"><input className="custom-input" value={metricDrafts[point.id] || ""} onChange={(event) => setMetricDrafts((drafts) => ({ ...drafts, [point.id]: event.target.value }))} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addPointMetric(point.id, metricDrafts[point.id] || ""); setCustomMetricOpen((open) => ({ ...open, [point.id]: false })); } if (event.key === "Escape") setCustomMetricOpen((open) => ({ ...open, [point.id]: false })); }} placeholder="输入自定义业务指标" autoFocus aria-label="输入自定义业务指标，按回车保存" /><span className="custom-input-enter-hint" aria-hidden="true">↵</span></div>}</div></div></article>)}</div> : null}</section>}
      {phase === "discussion" && current && <section className="workflow-section"><div className="workflow-heading review-dialogue-heading"><div><small>MULTI-ROLE REVIEW</small><h2>评审对话</h2></div><span>各角色评审为模拟视角，结论需结合真实用户反馈与业务数据验证</span></div><div className="review-conversation" aria-live="polite">{current.messages.map((item, index) => <ConversationMessage item={item} onQuote={quoteMessage} onEdit={item.kind === "user" || (item.role === "user" && !item.reviewResult) ? editUserMessage : undefined} index={index} editing={editingMessage?.index === index} editDraft={editDraft} onEditDraftChange={setEditDraft} onSaveEdit={saveEditedMessage} onCancelEdit={() => { setEditingMessage(null); setEditDraft(""); }} key={`${item.role}-${index}`} />)}{pendingReviewRoles.length > 0 && <div className="review-pending-turns" ref={pendingReviewRef}>{pendingReviewRoles.map((role) => <TypingMessage role={role} key={`initial-typing-${role}`} />)}</div>}{(Object.entries(reviewRoleErrors) as [Lens, string][]).map(([role, error]) => <article className="review-chat-turn role-turn" key={`initial-error-${role}`}><span className={`review-role-avatar avatar-${role}`} aria-hidden="true">{roleInitials[role]}</span><div className="review-chat-content"><div className="review-chat-speaker">{roleNames[role]}</div><div className="review-chat-message-row"><div className="review-chat-bubble">本角色评审未完成：{error}</div></div></div></article>)}{pendingFollowup && <div className="review-pending-turns" ref={pendingTurnRef}><ConversationMessage item={pendingFollowup.userMessage} onQuote={quoteMessage} onEdit={editUserMessage} index={current.messages.length} editing={editingMessage?.index === current.messages.length} editDraft={editDraft} onEditDraftChange={setEditDraft} onSaveEdit={saveEditedMessage} onCancelEdit={() => { setEditingMessage(null); setEditDraft(""); }} key="pending-question" />{pendingFollowup.roles.map((role) => streamedReplies[role] ? <ConversationMessage item={{ role, kind: "reviewer", content: streamedReplies[role]! }} onQuote={quoteMessage} key={`stream-${role}`} /> : <TypingMessage role={role} key={`typing-${role}`} />)}</div>}</div><div className="review-followup"><div className="review-composer">{replyTo && <div className="review-followup-quote"><div><small>引用 {roleNames[replyTo.role]} 的原话</small><p>{replyTo.content}</p></div><button type="button" aria-label="取消引用" onClick={() => setReplyTo(null)}>×</button></div>}<label className="review-question-field"><textarea aria-label="继续对话" ref={questionInputRef} value={question} onChange={(event) => { setQuestion(event.target.value); setNotice(""); }} onKeyDown={(event) => { if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return; event.preventDefault(); if (!loading && question.trim() && respondingLenses.length) void askFollowUp(); }} placeholder={replyTo ? "针对引用内容补充你的问题" : "输入问题，继续当前对话"} /></label><div className="review-followup-controls"><div className="review-role-picker"><button type="button" className="review-role-picker-trigger" aria-expanded={roleMenuOpen} onClick={() => setRoleMenuOpen((open) => !open)}><span className="review-role-picker-copy"><span className="review-role-picker-label"><small>向谁提问</small><NightingaleIcon name="chevronDown" size={18} /></span><span className="review-role-picker-selection">{respondingLenses.length ? respondingLenses.map((lens) => <span className="review-role-chip" key={lens}>{roleNames[lens]}</span>) : <span className="review-role-picker-placeholder">请选择评审角色</span>}</span></span></button>{roleMenuOpen && <div className="review-role-picker-menu">{(Object.keys(roleLabels) as Lens[]).map((lens) => <button type="button" aria-pressed={respondingLenses.includes(lens)} className={`review-role-choice${respondingLenses.includes(lens) ? " selected" : ""}`} key={lens} onClick={() => { setNotice(""); setRespondingLenses((values) => values.includes(lens) ? values.filter((value) => value !== lens) : [...values, lens]); }}><span className="review-role-checkbox" aria-hidden="true"></span>{roleNames[lens]}</button>)}</div>}</div><button className="primary-workflow-button" type="button" disabled={loading || !question.trim() || !respondingLenses.length} onClick={() => void askFollowUp()}>{loading ? "角色回复中…" : "发送追问"}</button></div></div></div></section>}
      {phase === "summary" && current && (summaryLoading ? <section className="workflow-section review-summary-generating" aria-live="polite"><p>正在生成评审总结与方案评分…</p><div className="review-identify-progress-row"><div role="progressbar" aria-label="正在生成评审总结与方案评分" aria-valuemin={0} aria-valuemax={100} aria-valuenow={summaryProgress}><i style={{ width: `${summaryProgress}%` }} /></div><strong>{summaryProgress}%</strong></div></section> : <><section className="workflow-section"><div className="workflow-heading"><div className="review-summary-section-title"><small>REVIEW SUMMARY</small><h2>评审结论</h2></div></div><div className="review-summary-cards">{([ ["agreement", "共识"], ["difference", "分歧与待确认"], ["nextStep", "下一步"] ] as const).map(([key, title]) => <article key={key}><small>{title}</small><h3>{current.summary?.[key]?.title || `无${title}内容`}</h3><ul>{summaryBullets(current.summary?.[key]?.detail || `无${title}内容`).map((item, index) => <li key={`${key}-${index}`}><i aria-hidden="true" />{item}</li>)}</ul></article>)}</div></section><section className="workflow-section review-score-section"><div className="workflow-heading"><div className="review-summary-section-title"><small>SOLUTION SCORE</small><h2>方案评分</h2></div></div>{current.solutionReview ? <><div className="solution-review-score-overview"><p>{current.solutionReview.summary || "无总体评分说明"}</p><strong className={`solution-review-overall-score ${scoreTone(scoreOutOfFive(current.solutionReview.overallScore))}`}>{scoreOutOfFive(current.solutionReview.overallScore) !== null ? <><b>{scoreOutOfFive(current.solutionReview.overallScore)}</b><small>/5</small></> : "评分已生成"}</strong></div><div className="solution-review-point-scores">{designPoints.map((point) => { const review = current.solutionReview?.reviews?.find((item) => item.id === point.id); return <article key={point.id}><div className="solution-review-point-heading"><strong>{point.title}</strong><div className="solution-review-metrics"><span>业务指标</span>{point.metrics.length ? point.metrics.map((metric) => <span className={`review-point-metric-chip ${metricTone(metric)}`} key={metric}>{metric}</span>) : <span className="solution-review-no-metrics">无关联指标</span>}</div></div>{review ? <><div className="solution-review-criteria">{review.criteria?.map((criterion) => <div className="solution-review-criterion" key={criterion.name}><div className="solution-review-criterion-copy"><strong>{criterion.name}</strong><div className={`solution-review-criteria-value ${criterion.score <= 1 ? "score-low" : criterion.score <= 3 ? "score-medium" : "score-high"}`}><div className="solution-review-score-meter" role="meter" aria-label={criterion.name} aria-valuemin={1} aria-valuemax={5} aria-valuenow={criterion.score}><i style={{ width: `${Math.max(0, Math.min(5, criterion.score)) * 20}%` }} /></div><span><b>{criterion.score}</b><small>/5</small></span></div><p>{criterion.reason}</p></div></div>)}</div><div className="solution-review-bubble-details"><p><span aria-hidden="true">🌟</span><strong>设计亮点：</strong>{review.highlights ? shortConclusion(review.highlights, "") : "未发现明确亮点"}</p>{review.gaps?.length ? <p><span aria-hidden="true">🧩</span><strong>待补充：</strong>{review.gaps[0]}</p> : null}{review.recommendations?.length ? <p><span aria-hidden="true">💡</span><strong>建议：</strong>{review.recommendations[0]}</p> : null}</div></> : <p>无该设计点评价内容</p>}</article>; })}</div></> : <p className="review-score-empty">无方案评分内容</p>}</section></>)}
      {notice && phase !== "discussion" && phase !== "summary" && !(phase === "identify" && identifyLoading) && <p className="agent-review-status ready" role="status"><i />{notice}</p>}
      <footer className="workflow-footer">{phase !== "setup" && <button className="secondary-button" type="button" onClick={() => setPhase(phase === "summary" ? "discussion" : phase === "discussion" ? "identify" : "setup")}>返回上一步</button>}{phase === "setup" && <button className="primary-workflow-button" type="button" disabled={identifyLoading} onClick={() => void identifyDesignPoints()}>下一步：识别设计点</button>}{phase === "identify" && <button className="primary-workflow-button" type="button" disabled={loading || identifyLoading || !designPoints.length} onClick={() => void startReview()}>{loading ? "评审生成中…" : "确认设计点并开始多角色评审"}</button>}{phase === "discussion" && <button className="primary-workflow-button" type="button" disabled={loading || summaryLoading || (!current?.messages.length && pendingReviewRoles.length > 0)} onClick={() => current?.messages.length ? void makeSummary() : setPhase("identify")}>{loading ? "评审生成中…" : current?.messages.length ? "生成总结与方案评分" : "返回并重试评审"}</button>}{phase === "summary" && <>{current?.savedAt ? <button className="secondary-button" type="button" onClick={() => { window.location.href = `/projects/overview?projectId=${encodeURIComponent(projectId)}&tab=solution-review`; }}>查看项目</button> : <button className="primary-workflow-button" type="button" disabled={summaryLoading || !current?.summary || !current?.solutionReview} onClick={saveReviewToProject}>保存</button>}</>}</footer>
    </>}
  </div></section></main>;
}
