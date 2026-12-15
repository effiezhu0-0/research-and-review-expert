"use client";

import OfficialTrendSource, { type OfficialTrendSourceData } from "../../components/OfficialTrendSource";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import DashboardSidebar from "../../components/DashboardSidebar";
import NightingaleIcon from "../../components/NightingaleIcon";
import PlatformLogo from "../../components/PlatformLogo";
import { readSavedProjects, saveCurrentProject, SavedProject } from "../../lib/savedProjects";
import { deleteSolutionForProject, deleteSolutionForReview, readSolutionForProject, solutionReviewStorageKey, SolutionPackage } from "../../lib/localSolutionStore";
import { deleteSolutionImages, deleteSolutionImagesForReview, readSolutionImagesForReview, StoredSolutionImage } from "../../lib/solutionImageStore";
import { personalIdentityHeaders } from "../../lib/personalIdentity";
import { downloadProject } from "../../lib/exportProject";
import { downloadVisualMoodboard } from "../../lib/exportVisualMoodboard";

export type Candidate = { id: string; taskId?: string; source?: string; title: string; url?: string; author?: string; publishedAt?: string; capturedAt?: string; excerpt?: string; screenshotKey?: string; mediaKeys?: string[]; valuableComments?: string[] };
export type Evidence = { id: string; taskId?: string; sourceLabel?: string; title: string; originalText: string; author?: string; publishedAt?: string; url?: string; observableFact?: string; designInterpretation?: string; projectImplication?: string; screenshotKey?: string };
export type VisualSample = { id: string; taskId?: string; platform: string; projectTitle: string; projectUrl: string; imageUrl?: string; screenshotKey?: string; author?: string; publishedAt?: string; capturedAt?: string; trendLabel: string; visualFeatures?: string[]; analysisReason?: string; referenceType?: string; relevanceScore?: number };
type OfficialTrendReport = { sources: OfficialTrendSourceData[] };
type ProjectResearchTask = { id: string; createdAt?: string; mode?: string; directions: string[]; officialTrendReport?: OfficialTrendReport | null };
export type StrategyResult = { summary?: string; opportunities?: Array<{ title: string; detail: string; metric: string }>; strategies?: Array<{ title: string; action: string; metric: string; risk?: string }>; directions?: Array<{ title: string; summary: string; flow?: string[]; points?: string[]; test?: string }> };
const strategySections = [["opportunities", "设计机会"], ["strategies", "建议策略"], ["directions", "设计方向"]] as const;
export type OverviewReviewSession = { id: string; createdAt: string; savedAt?: string | null; solution?: SolutionPackage; settings?: { focus?: string; selectedLenses?: string[] }; initialOpinions?: Record<string, string>; messages?: Array<{ role: string; content: string; kind?: string }>; summary?: Record<string, { title?: string; detail?: string }>; solutionReview?: { overallScore?: number; summary?: string; reviews?: Array<{ id: string; criteria?: Array<{ name: string; score: number; reason?: string; conclusion?: string }> }> }; scores?: Array<{ name: string; score: number; reason?: string }> };

function ReviewSolutionPreview({ reviewId, fallbackName, onOpen }: { reviewId: string; fallbackName: string; onOpen: (image: StoredSolutionImage) => void }) {
  const [images, setImages] = useState<StoredSolutionImage[]>([]);
  useEffect(() => { let active = true; void readSolutionImagesForReview(reviewId).then((result) => { if (active) setImages(result); }).catch(() => { if (active) setImages([]); }); return () => { active = false; }; }, [reviewId]);
  if (!images.length) return <div className="project-overview-review-image-empty">{fallbackName || "方案截图未归档"}</div>;
  return <div className="project-overview-review-images">{images.map((image, index) => <button type="button" key={`${image.name}-${index}`} onClick={() => onOpen(image)} aria-label={`放大查看方案截图 ${index + 1}`}><img src={image.dataUrl} alt={image.name || `方案截图 ${index + 1}`} /><span>{image.name || `方案截图 ${index + 1}`}</span></button>)}</div>;
}

const tabs = ["用户反馈", "设计策略与方向", "视觉参考", "方案评审"] as const;
const answerLabels: Record<string, string> = { goal: "核心目标", game: "游戏类型", problem: "当前问题", perception: "核心感知", boundary: "研究范围", campaign: "活动节点" };
const formatVisualDate = (value?: string) => {
  const match = value?.match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
  return match ? `${match[1]}.${match[2].padStart(2, "0")}.${match[3].padStart(2, "0")}` : "";
};
const visualPlatformKey = (value: string): "xiaohongshu" | "behance" | "pinterest" | "huaban" | "dribbble" | "zcool" => {
  const platform = value.toLowerCase();
  if (platform.includes("xiaohongshu")) return "xiaohongshu";
  if (platform.includes("pinterest")) return "pinterest";
  if (platform.includes("huaban")) return "huaban";
  if (platform.includes("dribbble")) return "dribbble";
  if (platform.includes("zcool")) return "zcool";
  return "behance";
};
const formatDesignDate = (value?: string) => formatVisualDate(value) || "未记录";
const summarizeVisualDescription = (sample: VisualSample) => {
  const source = (sample.analysisReason || sample.visualFeatures?.join("、") || "").replace(/\s+/g, " ").trim();
  if (!source) return "";
  const sentence = source.split(/[。！？!?]/, 1)[0].trim();
  const concise = sentence.length > 46 ? `${sentence.slice(0, 45).replace(/[，、；：,;:]$/, "")}…` : sentence;
  return concise ? `${concise.replace(/[。！？!?…]$/, "")}。` : "";
};
type OverviewTab = typeof tabs[number];

const editOptionGroups: Record<string, Array<{ key: string; label: string; options: string[]; multiple: boolean }>> = {
  互动设计: [
    { key: "goal", label: "核心目标", multiple: true, options: ["拉新（新增用户数、获客成本）", "促活（DAU、活跃率、参与次数）", "转化（转化率、客单价）", "传播（分享率、拉新人数）", "留存（次日留存、复访率）"] },
    { key: "game", label: "游戏类型", multiple: false, options: [] },
    { key: "problem", label: "当前问题", multiple: true, options: ["玩法不明确", "开始率低", "完成率低", "分享率低", "转化率低"] },
  ],
  品牌设计: [
    { key: "goal", label: "核心目标", multiple: true, options: ["强化品牌识别", "完成品牌升级", "建立数字一致性", "表达智能能力", "提升年轻感知"] },
    { key: "perception", label: "核心感知", multiple: true, options: ["亲和", "智能", "年轻", "可信", "轻盈", "专业"] },
    { key: "boundary", label: "研究边界", multiple: true, options: ["App Icon", "启动屏", "引导页", "核心界面", "品牌 IP", "数字品牌系统"] },
  ],
  大促设计: [
    { key: "goal", label: "核心目标", multiple: true, options: ["建立大促心智", "突出核心利益", "提升会场分流", "强化商品转化", "保持触点一致"] },
    { key: "perception", label: "核心感知", multiple: true, options: ["热烈", "明确", "可信", "新鲜", "高效", "有品质"] },
    { key: "boundary", label: "研究边界", multiple: true, options: ["电商大促频道会场", "开屏广告"] },
    { key: "campaign", label: "活动节点", multiple: false, options: ["618", "双11", "年货节", "跨年", "中秋节", "端午节", "圣诞节", "七夕", "情人节"] },
  ],
};

function ProjectDropdown({ label, options, values, multiple, onChange }: { label: string; options: string[]; values: string[]; multiple: boolean; onChange: (values: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const menuOptions = [...new Set([...options, ...values])];
  return <div className="project-overview-dropdown-field">
    <label>{label}</label>
    <button type="button" className="project-overview-dropdown-trigger" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
      <span className={values.length ? "" : "placeholder"}>{values.length ? values.join("、") : "请选择"}</span><NightingaleIcon name="chevronDown" size={20} />
    </button>
    {open && <div className={`project-overview-dropdown-menu${multiple ? " multiple" : ""}`} role="listbox" aria-multiselectable={multiple}>{menuOptions.map((option) => {
      const selected = values.includes(option);
      return <button key={option} type="button" role="option" aria-selected={selected} onClick={() => {
        if (multiple) onChange(selected ? values.filter((item) => item !== option) : [...values, option]);
        else { onChange([option]); setOpen(false); }
      }}>{multiple && <span className="project-overview-dropdown-checkbox" aria-hidden="true"></span>}<span className="project-overview-dropdown-option-label">{option}</span>{!multiple && selected && <NightingaleIcon name="check" size={16} />}</button>;
    })}</div>}
  </div>;
}

function EmptyTab({ children, action }: { children: string; action?: { label: string; onClick: () => void; icon?: boolean } }) {
  return <div className="project-overview-empty"><NightingaleIcon name="file" size={24} /><strong>这里还没有内容</strong><span>{children}</span>{action && <button className="project-overview-action project-overview-action-primary" type="button" onClick={action.onClick}>{action.label}{action.icon && <NightingaleIcon className="project-overview-action-icon" name="arrowRight" size={16} />}</button>}</div>;
}



export default function ProjectOverviewPage() {
  const [project, setProject] = useState<SavedProject | null>(null);
  const [tab, setTab] = useState<OverviewTab>("用户反馈");
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [evidence, setEvidence] = useState<Evidence[]>([]);
  const [visualSamples, setVisualSamples] = useState<VisualSample[]>([]);
  const [managingVisuals, setManagingVisuals] = useState(false);
  const [selectedVisualIds, setSelectedVisualIds] = useState<string[]>([]);
  const [deletingVisuals, setDeletingVisuals] = useState(false);
  const [selectedOfficialKeys, setSelectedOfficialKeys] = useState<string[]>([]);
  const [researchTasks, setResearchTasks] = useState<ProjectResearchTask[]>([]);
  const [exportingProject, setExportingProject] = useState(false);
  const [projectExportNotice, setProjectExportNotice] = useState("");
  const [exportingVisuals, setExportingVisuals] = useState(false);
  const [visualExportNotice, setVisualExportNotice] = useState("");
  const [strategy, setStrategy] = useState<StrategyResult | null>(null);
  const [strategyRecord, setStrategyRecord] = useState<{ taskId: string; updatedAt: string } | null>(null);
  const [managingStrategy, setManagingStrategy] = useState(false);
  const [selectedStrategyItems, setSelectedStrategyItems] = useState<string[]>([]);
  const [deletingStrategy, setDeletingStrategy] = useState(false);
  const [strategyManageError, setStrategyManageError] = useState("");
  const [solution, setSolution] = useState<SolutionPackage | null>(null);
  const [review, setReview] = useState<Record<string, unknown> | null>(null);
  const [selectedReviewId, setSelectedReviewId] = useState("");
  const [managingReviews, setManagingReviews] = useState(false);
  const [selectedReviewIds, setSelectedReviewIds] = useState<string[]>([]);
  const [confirmDeleteReviews, setConfirmDeleteReviews] = useState(false);
  const [previewImage, setPreviewImage] = useState<StoredSolutionImage | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [managingFeedback, setManagingFeedback] = useState(false);
  const [selectedCandidateIds, setSelectedCandidateIds] = useState<string[]>([]);
  const [deletingCandidates, setDeletingCandidates] = useState(false);
  const [editName, setEditName] = useState("");
  const [editKind, setEditKind] = useState("");
  const [editBrief, setEditBrief] = useState<Record<string, string[]>>({});

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("tab") === "solution-review") setTab("方案评审");
    const projectId = new URLSearchParams(window.location.search).get("projectId") || window.localStorage.getItem("design-lab-current-project-id") || "";
    const saved = readSavedProjects().find((item) => item.id === projectId) || null;
    if (!saved) {
      setLoading(false);
      return;
    }
    setProject(saved);
    window.localStorage.setItem("design-lab-current-project-id", saved.id);
    window.localStorage.setItem("design-lab-project-draft", JSON.stringify(saved.project));

    const matchingSolution = readSolutionForProject(saved.id);
    setSolution(matchingSolution);
    try {
      const savedReview = JSON.parse(window.localStorage.getItem(solutionReviewStorageKey(saved.id)) || "null");
      setReview(savedReview);
      const reviewItems = Array.isArray(savedReview?.sessions) ? savedReview.sessions as OverviewReviewSession[] : [];
      setSelectedReviewId(reviewItems.at(-1)?.id || "");
    } catch { setReview(null); }
    let stopped = false;
    const load = async () => {
      const linkedResponse = await fetch(`/api/research/projects/${encodeURIComponent(saved.id)}/tasks`, { cache: "no-store", headers: personalIdentityHeaders() }).catch(() => null);
      const linkedData = linkedResponse?.ok ? await linkedResponse.json().catch(() => null) : null;
      // The saved project's explicit task IDs are authoritative. Do not adopt
      // server links created by older name-based recovery for same-name projects.
      const taskIds = [...new Set([...(saved.taskIds || []), saved.taskId].filter((id) => typeof id === "string" && id.startsWith("research-")))];
      if (Array.isArray(linkedData?.tasks)) setResearchTasks(linkedData.tasks.filter((task: ProjectResearchTask) => taskIds.includes(task.id)));
      if (stopped) return;
      if (taskIds.length) {
        const updated = { ...saved, taskId: taskIds[0], taskIds };
        setProject(updated);
        saveCurrentProject(updated);
        window.localStorage.setItem("design-lab-active-research-task", taskIds[0]);
      }
      const results = await Promise.all(taskIds.map(async (taskId) => {
        const [candidateResponse, evidenceResponse, strategyResponse, visualResponse] = await Promise.all([
          fetch(`/api/research/tasks/${taskId}/candidates`, { cache: "no-store" }).catch(() => null),
          fetch(`/api/research/tasks/${taskId}/evidence`, { cache: "no-store" }).catch(() => null),
          fetch(`/api/research/tasks/${taskId}/strategies`, { cache: "no-store" }).catch(() => null),
          fetch(`/api/research/tasks/${taskId}/visual-samples`, { cache: "no-store" }).catch(() => null),
        ]);
        const [candidateData, evidenceData, strategyData, visualData] = await Promise.all([
          candidateResponse?.ok ? candidateResponse.json() : null,
          evidenceResponse?.ok ? evidenceResponse.json() : null,
          strategyResponse?.ok ? strategyResponse.json() : null,
          visualResponse?.ok ? visualResponse.json() : null,
        ]);
        return { taskId, updatedAt: strategyData?.updatedAt, candidates: candidateData?.candidates || [], evidence: evidenceData?.evidence || [], strategy: strategyData?.strategy || null, samples: visualData?.samples || [] };
      }));
      if (stopped) return;
      setCandidates(results.flatMap((result) => result.candidates));
      setEvidence(results.flatMap((result) => result.evidence));
      const savedStrategy = results.find((result) => result.strategy);
      setStrategy(savedStrategy?.strategy || null);
      setStrategyRecord(savedStrategy ? { taskId: savedStrategy.taskId, updatedAt: savedStrategy.updatedAt } : null);
      setVisualSamples(results.flatMap((result) => result.samples));
      setLoading(false);
    };
    void load();
    return () => { stopped = true; };
  }, []);

  const strategyItems = strategySections.flatMap(([key, label]) =>
    (strategy?.[key] || []).map((item, index) => ({ id: `${key}:${index}`, label, title: item.title }))
  );

  const deleteStrategyItems = async () => {
    if (!strategyRecord || !selectedStrategyItems.length || deletingStrategy) return;
    if (!window.confirm(`删除选中的 ${selectedStrategyItems.length} 条内容？`)) return;
    setDeletingStrategy(true);
    setStrategyManageError("");
    try {
      const response = await fetch(`/api/research/tasks/${encodeURIComponent(strategyRecord.taskId)}/strategies`, {
        method: "PATCH",
        headers: { "content-type": "application/json", ...personalIdentityHeaders() },
        body: JSON.stringify({ updatedAt: strategyRecord.updatedAt, items: selectedStrategyItems }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "删除失败，请重试。");
      setStrategy(data.strategy);
      setStrategyRecord({ ...strategyRecord, updatedAt: data.updatedAt });
      setSelectedStrategyItems([]);
      if (strategyItems.length === selectedStrategyItems.length) setManagingStrategy(false);
    } catch (error) {
      setStrategyManageError(error instanceof Error ? error.message : "删除失败，请重试。");
    } finally {
      setDeletingStrategy(false);
    }
  };

  const draft = project?.project || {};
  const briefValues = Object.entries(answerLabels).flatMap(([key, label]) => {
    const answers = (draft.answers && typeof draft.answers === "object" ? draft.answers : {}) as Record<string, string[]>;
    const custom = (draft.customValues && typeof draft.customValues === "object" ? draft.customValues : {}) as Record<string, string>;
    const values = [...(answers[key] || []), ...(custom[key]?.trim() ? [custom[key].trim()] : [])];
    return values.length ? [{ label, value: values.join("、") }] : [];
  });

  if (!project) return <main className="app-shell"><DashboardSidebar active="projects" /><section className="workspace"><header className="topbar"><div className="crumb"><span>工作空间</span><b>/</b><strong>项目</strong></div></header><div className="project-overview-missing"><strong>没有找到这个项目</strong><span>它可能已被删除，或链接已经失效。</span><button type="button" onClick={() => { window.location.href = "/"; }}>返回首页</button></div></section></main>;

  const candidatesWithFeedback = candidates.filter((item) => item.source !== "xiaohongshu_visual");
  const toggleCandidateSelection = (candidateId: string) => setSelectedCandidateIds((current) => current.includes(candidateId) ? current.filter((id) => id !== candidateId) : [...current, candidateId]);
  const deleteCandidates = async (candidateIds: string[]) => {
    if (!candidateIds.length || !project || deletingCandidates) return;
    setDeletingCandidates(true);
    try {
      const grouped = new Map<string, string[]>();
      for (const item of candidatesWithFeedback.filter((candidate) => candidateIds.includes(candidate.id))) {
        const taskId = item.taskId || project.taskId;
        grouped.set(taskId, [...(grouped.get(taskId) || []), item.id]);
      }
      const responses = await Promise.all([...grouped].map(async ([taskId, ids]) => {
        const response = await fetch(`/api/research/tasks/${taskId}/candidates`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ candidateIds: ids }) });
        if (!response.ok) throw new Error("删除帖子失败");
        return response.json();
      }));
      const deletedIds = responses.flatMap((result) => result.deletedIds || []);
      if (!deletedIds.length) throw new Error("没有找到这条案例，请刷新页面后重试。");
      setCandidates((current) => current.filter((item) => !deletedIds.includes(item.id)));
      setSelectedCandidateIds((current) => current.filter((id) => !deletedIds.includes(id)));
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "删除帖子失败，请稍后重试。");
    } finally {
      setDeletingCandidates(false);
    }
  };
  const toggleSelectAllCandidates = () => setSelectedCandidateIds(selectedCandidateIds.length === candidatesWithFeedback.length ? [] : candidatesWithFeedback.map((item) => item.id));
  const officialKeys = researchTasks.filter((task) => task.mode === "visual").flatMap((task) =>
    (task.officialTrendReport?.sources || []).map((source) => JSON.stringify([task.id, source.name])));
  const selectedVisualCount = selectedVisualIds.length + selectedOfficialKeys.length;
  const allVisualsSelected = selectedVisualCount > 0 && selectedVisualCount === visualSamples.length + officialKeys.length;
  const toggleAllVisuals = () => {
    setSelectedVisualIds(allVisualsSelected ? [] : visualSamples.map((sample) => sample.id));
    setSelectedOfficialKeys(allVisualsSelected ? [] : officialKeys);
  };
  const deleteVisualSamples = async () => {
    if (!selectedVisualCount || deletingVisuals || !project) return;
    setDeletingVisuals(true);
    setVisualExportNotice("");
    try {
      const operations = visualSamples.filter((sample) => selectedVisualIds.includes(sample.id)).map(async (sample) => {
        const taskId = sample.taskId || project.taskId;
        const response = await fetch(`/api/research/tasks/${encodeURIComponent(taskId)}/visual-samples?sampleId=${encodeURIComponent(sample.id)}`, { method: "DELETE" });
        if (!response.ok) throw new Error("视觉参考删除失败");
        setVisualSamples((items) => items.filter((item) => item.id !== sample.id));
        setSelectedVisualIds((ids) => ids.filter((id) => id !== sample.id));
      });
      const officialOperations = researchTasks.filter((task) => task.mode === "visual").map(async (task) => {
        const names = (task.officialTrendReport?.sources || []).filter((source) =>
          selectedOfficialKeys.includes(JSON.stringify([task.id, source.name]))).map((source) => source.name);
        if (!names.length) return;
        const response = await fetch(`/api/research/tasks/${encodeURIComponent(task.id)}/official-trends`, {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ names, expectedReport: task.officialTrendReport }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "官方趋势删除失败");
        setResearchTasks((tasks) => tasks.map((item) => item.id === task.id ? { ...item, officialTrendReport: data.report } : item));
        setSelectedOfficialKeys((keys) => keys.filter((key) => !names.some((name) => key === JSON.stringify([task.id, name]))));
      });
      const results = await Promise.allSettled([...operations, ...officialOperations]);
      const failures = results.filter((result) => result.status === "rejected");
      if (failures.length) setVisualExportNotice(`部分内容删除失败，已保留失败项的选择，请重试。${failures[0].reason?.message || ""}`);
    } finally {
      setDeletingVisuals(false);
    }
  };
  const toggleVisualSelection = (sampleId: string) => setSelectedVisualIds((current) => current.includes(sampleId) ? current.filter((id) => id !== sampleId) : [...current, sampleId]);
  const sourceLabel = (source?: string) => source === "weibo" ? "微博" : source === "voice_of_user" ? "用户之声" : source === "xiaohongshu" ? "小红书" : source || "研究案例";
  const visualDirectionGroups = (() => {
    const taskOrder = [...researchTasks.filter((task) => task.mode === "visual").map((task) => task.id), ...visualSamples.map((sample) => sample.taskId || project.taskId)].filter((id, index, all) => Boolean(id) && all.indexOf(id) === index);
    return taskOrder.flatMap((taskId) => {
      const taskSamples = visualSamples.filter((sample) => (sample.taskId || project.taskId) === taskId);
      if (!taskSamples.length) return [];
      const task = researchTasks.find((item) => item.id === taskId);
      const labels = [...new Set([...(task?.directions || []), ...taskSamples.map((sample) => sample.trendLabel.trim()).filter(Boolean)])];
      return labels.map((label) => ({
        key: `${taskId}:${label}`,
        taskId,
        label,
        roundDate: task?.createdAt ? new Date(task.createdAt).toLocaleDateString("zh-CN") : "",
        samples: taskSamples.filter((sample) => sample.trendLabel.trim().toLocaleLowerCase() === label.trim().toLocaleLowerCase())
          .slice().sort((a, b) => Number(b.relevanceScore || 0) - Number(a.relevanceScore || 0)),
      })).filter((group) => group.samples.length);
    });
  })();
  const exportVisualReferences = async () => {
    if (!project || !visualDirectionGroups.length || exportingVisuals) return;
    setExportingVisuals(true);
    setVisualExportNotice("");
    try {
      const result = await downloadVisualMoodboard(project.name, visualDirectionGroups.map((group) => ({
        title: group.label,
        samples: group.samples.map((sample) => ({ ...sample, taskId: sample.taskId || group.taskId })),
      })), researchTasks.filter((task) => task.mode === "visual" && task.officialTrendReport?.sources?.length).map((task) => ({
        roundDate: task.createdAt ? new Date(task.createdAt).toLocaleDateString("zh-CN") : "",
        sources: task.officialTrendReport?.sources || [],
      })));
      setVisualExportNotice(result.unavailableImages ? `HTML 已导出；${result.unavailableImages} 张图片暂时无法读取，已保留文字和来源链接。` : "HTML 文件已导出，可在浏览器下载记录中打开。");
    } catch (error) {
      setVisualExportNotice(error instanceof Error ? error.message : "HTML 导出失败，请稍后重试。");
    } finally { setExportingVisuals(false); }
  };
  const editGroups = editOptionGroups[editKind] || editOptionGroups["互动设计"];
  const startEditing = () => {
    const sourceAnswers = (draft.answers && typeof draft.answers === "object" ? draft.answers : {}) as Record<string, string[]>;
    const sourceCustom = (draft.customValues && typeof draft.customValues === "object" ? draft.customValues : {}) as Record<string, string>;
    setEditName(project.name);
    setEditKind(project.kind);
    setEditBrief(Object.fromEntries(Object.keys(answerLabels).map((key) => [key, [...(sourceAnswers[key] || []), ...(sourceCustom[key] ? [sourceCustom[key]] : [])]])));
    setEditing(true);
  };
  const saveEdits = () => {
    const answers = Object.fromEntries(editGroups.map(({ key }) => [key, editBrief[key] || []]));
    const updated: SavedProject = { ...project, name: editName.trim() || project.name, kind: editKind, savedAt: new Date().toISOString(), project: { ...project.project, projectName: editName.trim() || project.name, projectMode: "需求项目", designType: editKind === "品牌设计" ? "brand" : editKind === "大促设计" ? "marketing" : "interaction", answers, customValues: {} } };
    saveCurrentProject(updated);
    setProject(updated);
    window.dispatchEvent(new Event("design-lab-projects-updated"));
    window.localStorage.setItem("design-lab-current-project-id", updated.id);
    window.localStorage.setItem("design-lab-project-draft", JSON.stringify(updated.project));
    setEditing(false);
  };
  const openResearch = (mode: "play" | "visual") => {
    const researchProject = { ...project.project, researchMode: mode };
    window.localStorage.setItem("design-lab-current-project-id", project.id);
    window.localStorage.removeItem("design-lab-active-research-task");
    window.localStorage.setItem("design-lab-project-draft", JSON.stringify(researchProject));
    window.location.href = `/projects/research/setup?mode=${mode}&projectId=${encodeURIComponent(project.id)}`;
  };
  const openSolutionReview = async () => {
    window.localStorage.setItem("design-lab-current-project-id", project.id);
    window.localStorage.setItem("design-lab-project-draft", JSON.stringify(project.project));
    deleteSolutionForProject(project.id); await deleteSolutionImages().catch(() => undefined);
    window.location.href = `/projects/import?projectId=${encodeURIComponent(project.id)}`;
  };
  const reviewSessions = Array.isArray(review?.sessions) ? (review.sessions as OverviewReviewSession[]).filter((item) => item.savedAt !== null) : [];
  const selectedReview = reviewSessions.find((item) => item.id === selectedReviewId) || reviewSessions.at(-1) || null;
  const deleteSelectedReviews = () => {
    if (!project || !selectedReviewIds.length) return;
    const idsToDelete = new Set(selectedReviewIds);
    try {
      const storageKey = solutionReviewStorageKey(project.id);
      const latestReview = JSON.parse(window.localStorage.getItem(storageKey) || "null") as Record<string, unknown> | null;
      const latestSessions = Array.isArray(latestReview?.sessions) ? latestReview.sessions as OverviewReviewSession[] : reviewSessions;
      const sessions = latestSessions.filter((item) => !idsToDelete.has(item.id));
      const nextReview = { ...(latestReview || review || {}), schemaVersion: 5, projectId: project.id, sessions, summary: sessions.at(-1)?.summary };
      window.localStorage.setItem(storageKey, JSON.stringify(nextReview));
      for (const id of idsToDelete) { deleteSolutionForReview(project.id, id); void deleteSolutionImagesForReview(id).catch(() => undefined); }
      setReview(nextReview); setSelectedReviewIds([]); setSelectedReviewId(sessions.at(-1)?.id || "");
      setConfirmDeleteReviews(false);
      if (!sessions.length) {
        deleteSolutionForProject(project.id); setSolution(null); setManagingReviews(false);
        void deleteSolutionImages().catch(() => undefined);
      }
    } catch {
      window.alert("删除评审记录失败，请重试。");
    }
  };

  const exportProject = async () => {
    if (exportingProject || loading) return;
    setExportingProject(true);
    setProjectExportNotice("");
    try {
      const notice = await downloadProject(project, briefValues);
      setProjectExportNotice(notice || "项目已导出");
    } catch (error) {
      setProjectExportNotice(error instanceof Error ? error.message : "导出失败，请稍后重试");
    } finally {
      setExportingProject(false);
    }
  };

  return <>
  <main className="app-shell project-overview-page">
    <DashboardSidebar active="project" />
    <section className="workspace">
      <header className="topbar"><div className="crumb"><a href="/">全部项目</a><b>/</b><strong>{project.name}</strong></div><div className="project-export-actions">
        {projectExportNotice && <span role="status">{projectExportNotice}</span>}
        <button className="project-overview-action project-overview-action-secondary" type="button" disabled={loading || exportingProject} onClick={() => void exportProject()}>{exportingProject ? "正在导出…" : "导出项目"}</button>
      </div></header>
      <div className="project-overview-content">
        <section className={`project-overview-hero ${editing ? "is-editing" : ""}`}>
          {!editing ? <>
            <div className="project-overview-heading"><div className="project-overview-title-row"><span className={`type-pill ${project.kind === "品牌设计" ? "brand-type" : project.kind === "大促设计" ? "marketing-type" : "interaction-type"}`}>{project.kind}</span><h1>{project.name}</h1></div><div className="project-overview-top-info">{briefValues.map((item) => <span className="project-overview-info-item" key={item.label}><span className="project-overview-info-label">{item.label}</span><span className="project-overview-info-value">{item.value}</span></span>)}</div></div>
            <button className="project-overview-edit" type="button" aria-label="编辑项目背景" title="编辑项目背景" onClick={startEditing}><img src="/pencil-line-1-regular.svg" alt="" /></button>
          </> : <div className="project-overview-inline-editor">
            <label>项目名称<input value={editName} onChange={(event) => setEditName(event.target.value)} /></label>
            <ProjectDropdown label="设计类型" options={["互动设计", "品牌设计", "大促设计"]} values={[editKind]} multiple={false} onChange={(values) => setEditKind(values[0] || "互动设计")} />
            {editGroups.map((group) => group.key === "game" ? <label className="project-overview-dropdown-field" key={group.key}>{group.label}<input className="game-type-input" value={editBrief.game?.join("、") || ""} placeholder="请输入游戏类型" onChange={(event) => setEditBrief((current) => ({ ...current, game: event.target.value ? [event.target.value] : [] }))} /></label> : <ProjectDropdown key={group.key} label={group.label} options={group.options} values={editBrief[group.key] || []} multiple={group.multiple} onChange={(values) => setEditBrief((current) => ({ ...current, [group.key]: values }))} />)}
            <div className="project-overview-edit-actions"><button type="button" onClick={() => setEditing(false)}>取消</button><button type="button" onClick={saveEdits}>保存更改</button></div>
          </div>}
        </section>
        <div className="project-overview-tab-content">
        <nav className="project-overview-tabs" aria-label="项目内容">
          {tabs.map((item) => <button key={item} type="button" className={tab === item ? "active" : ""} aria-current={tab === item ? "page" : undefined} onClick={() => setTab(item)}>{item}</button>)}
        </nav>

        {tab === "用户反馈" && <div className="project-overview-panel"><div className="project-overview-section-heading"><div><small>USER FEEDBACK</small><h2>用户反馈与研究案例</h2></div><div className="project-overview-feedback-actions"><span>{candidatesWithFeedback.length + evidence.length} 条记录</span>{!loading && (candidatesWithFeedback.length || evidence.length) > 0 && <button className="project-overview-action project-overview-action-secondary" type="button" onClick={() => openResearch("play")}>再次采集</button>}{candidatesWithFeedback.length > 0 && (!managingFeedback ? <button className="project-overview-bulk-manage" type="button" aria-label="编辑反馈记录" title="编辑" onClick={() => setManagingFeedback(true)}><NightingaleIcon name="edit" size={20} /></button> : <><button type="button" onClick={toggleSelectAllCandidates}>{selectedCandidateIds.length === candidatesWithFeedback.length ? "取消全选" : "全选帖子"}</button><button type="button" disabled={!selectedCandidateIds.length || deletingCandidates} onClick={() => void deleteCandidates(selectedCandidateIds)}>{deletingCandidates ? "删除中…" : `删除所选${selectedCandidateIds.length ? `（${selectedCandidateIds.length}）` : ""}`}</button><button type="button" onClick={() => { setManagingFeedback(false); setSelectedCandidateIds([]); }}>完成</button></>)}</div></div>{loading ? <EmptyTab>正在读取项目已有的反馈和案例。</EmptyTab> : candidatesWithFeedback.length || evidence.length ? <div className="project-overview-card-grid">
          {candidatesWithFeedback.map((item) => <article className={`project-overview-evidence-card${(item.screenshotKey || item.mediaKeys?.length) ? " has-screenshot" : ""}${managingFeedback && selectedCandidateIds.includes(item.id) ? " is-selected" : ""}`} key={item.id}>
            {(item.screenshotKey || item.mediaKeys?.length) && <img src={item.mediaKeys?.length ? `/api/research/tasks/${item.taskId || project.taskId}/candidates/${item.id}/media/0` : `/api/research/tasks/${item.taskId || project.taskId}/candidates/${item.id}/screenshot`} alt="案例截图" loading="lazy" />}
            {managingFeedback && <button type="button" className="project-overview-select-candidate" aria-label={selectedCandidateIds.includes(item.id) ? "取消选择" : "选择帖子"} aria-pressed={selectedCandidateIds.includes(item.id)} onClick={() => toggleCandidateSelection(item.id)}>{selectedCandidateIds.includes(item.id) && <NightingaleIcon name="check" size={12} />}</button>}
            <button type="button" className="project-overview-delete-candidate" aria-label="删除帖子" title="删除帖子" disabled={deletingCandidates} onClick={() => void deleteCandidates([item.id])}><img src="/icons/delete-regular.svg" alt="" /></button>
            <div className="project-overview-candidate-copy">
              <div className="project-overview-candidate-meta"><small>{sourceLabel(item.source)} · {item.publishedAt || item.capturedAt?.slice(0, 10) || "日期未记录"}</small>{item.url && <a href={item.url} target="_blank" rel="noreferrer">查看来源 <NightingaleIcon name="arrowUpRight" size={14} /></a>}</div>
              {item.title ? <h3>{item.title}</h3> : null}<p>{item.excerpt || "摘要暂未生成。"}</p>
            </div>
          </article>)}
          {evidence.map((item) => <article className="project-overview-evidence-card text-evidence" key={item.id}><div><small>{item.sourceLabel || "用户反馈"} · {item.publishedAt || "日期未记录"}</small><h3>{item.title}</h3><blockquote>{item.originalText}</blockquote>{item.observableFact && <p><b>观察到：</b>{item.observableFact}</p>}{item.designInterpretation && <p><b>设计启发：</b>{item.designInterpretation}</p>}</div>{item.url && <a href={item.url} target="_blank" rel="noreferrer">查看来源 <NightingaleIcon name="arrowUpRight" size={14} /></a>}</article>)}
        </div> : <EmptyTab action={{ label: "开始用户研究", icon: true, onClick: () => openResearch("play") }}>开始用户调研并保存案例后，这里会集中展示帖子、评论和用户之声。</EmptyTab>}</div>}

        {tab === "设计策略与方向" && <div className="project-overview-panel project-overview-strategy-panel"><div className="project-overview-section-heading"><div><small>STRATEGY & DIRECTIONS</small><h2>设计策略与方向</h2></div><div className="project-overview-section-actions">{!managingStrategy && !loading && (strategy || candidatesWithFeedback.length > 0 || evidence.length > 0) && <button className="project-overview-action project-overview-action-secondary" type="button" onClick={() => { window.sessionStorage.setItem("design-lab-generate-strategy", "library"); window.location.href = "/projects/strategy"; }}>{strategy ? "再次分析" : "生成策略"}</button>}
          {managingStrategy ? <>
            <button className="project-overview-action project-overview-action-secondary" type="button" disabled={deletingStrategy} onClick={() => setSelectedStrategyItems(selectedStrategyItems.length === strategyItems.length ? [] : strategyItems.map((item) => item.id))}>{selectedStrategyItems.length === strategyItems.length ? "取消全选" : "全选"}</button>
            <button className="project-overview-action project-overview-action-secondary" type="button" disabled={!selectedStrategyItems.length || deletingStrategy} onClick={() => void deleteStrategyItems()}>{deletingStrategy ? "删除中…" : `删除所选（${selectedStrategyItems.length}）`}</button>
            <button className="project-overview-action project-overview-action-primary" type="button" disabled={deletingStrategy} onClick={() => { setManagingStrategy(false); setSelectedStrategyItems([]); setStrategyManageError(""); }}>完成</button>
          </> : strategyItems.length > 0 && <button className="project-overview-bulk-manage" type="button" aria-label="编辑设计策略与方向" title="编辑" onClick={() => setManagingStrategy(true)}><NightingaleIcon name="edit" size={20} /></button>}
          </div></div>
          {strategyManageError && <p role="alert">{strategyManageError}</p>}
          {managingStrategy ? <div className="project-overview-review-record-list">{strategyItems.map((item) => (
            <label className="project-overview-review-record-option" key={item.id}>
              <input type="checkbox" disabled={deletingStrategy} checked={selectedStrategyItems.includes(item.id)} onChange={() => setSelectedStrategyItems((items) => items.includes(item.id) ? items.filter((id) => id !== item.id) : [...items, item.id])} />
              <span><strong>{item.title}</strong><small>{item.label}</small></span>
            </label>
          ))}</div> : strategy ? <>
          {strategy.summary && <div className="project-overview-summary-block"><span>研究结论</span><p className="project-overview-summary">{strategy.summary}</p></div>}
          {!!strategy.opportunities?.length && <section className="project-overview-subsection"><div className="project-overview-subsection-heading"><span>01</span><h3>设计机会</h3></div><div className="project-overview-opportunities">{strategy.opportunities.map((item, index) => <article className="project-overview-opportunity-card" key={`${item.title}-${index}`}><div className="project-overview-card-index">机会 {String(index + 1).padStart(2, "0")}</div><h4>{item.title}</h4><p>{item.detail}</p><div className="project-overview-opportunity-metric"><small>指标</small><span>{item.metric}</span></div></article>)}</div></section>}
          {!!strategy.strategies?.length && <section className="project-overview-subsection"><div className="project-overview-subsection-heading"><span>02</span><h3>建议策略</h3></div><div className="project-overview-strategy-grid">{strategy.strategies.map((item, index) => <article className="project-overview-strategy-card" key={`${item.title}-${index}`}><div className="project-overview-card-index">策略 {String(index + 1).padStart(2, "0")}</div><h4>{item.title}</h4><p>{item.action}</p><div className="project-overview-strategy-meta"><div><small>指标</small><span>{item.metric}</span></div></div></article>)}</div></section>}
          {!!strategy.directions?.length && <section className="project-overview-subsection"><div className="project-overview-subsection-heading"><span>03</span><h3>设计方向</h3></div><div className="project-overview-direction-grid">{strategy.directions.map((item, index) => <article className="direction-card" key={`${item.title}-${index}`}><div className="direction-top"><span>设计方向 {String(index + 1).padStart(2, "0")}</span></div><div className="direction-module direction-overview"><h3>{item.title}</h3><p>{item.summary}</p></div>{!!item.flow?.length && <div className="direction-module direction-flow-wrap"><small>用户流程</small><ol className="direction-flow">{item.flow.map((step, stepIndex) => <li key={`${step}-${stepIndex}`}><i>{stepIndex + 1}</i><span>{step}</span></li>)}</ol></div>}{!!item.points?.length && <div className="direction-module direction-points-wrap"><small>设计要点</small><ul className="direction-points">{item.points.map((point) => <li key={point}>{point}</li>)}</ul></div>}{item.test && <footer className="direction-module direction-monitoring"><small>设计验证与上线观察</small><p>{item.test}</p></footer>}</article>)}</div></section>}
        </> : loading ? <EmptyTab>正在读取项目的策略与设计方向。</EmptyTab> : <EmptyTab action={{ label: "开始研究", icon: true, onClick: () => openResearch("play") }}>完成调研并生成设计策略后，这里会显示策略依据和初步方向。</EmptyTab>}</div>}

        {tab === "视觉参考" && <div className="project-overview-panel">
          <div className="project-overview-section-heading"><div><small>VISUAL REFERENCES</small><h2>视觉参考</h2></div><div className="project-overview-section-actions"><span>{visualSamples.length} 张参考</span>{(visualSamples.length > 0 || officialKeys.length > 0) && (managingVisuals ? <><button className="project-overview-action project-overview-action-secondary" type="button" disabled={deletingVisuals} onClick={toggleAllVisuals}>{allVisualsSelected ? "取消全选" : "全选"}</button><button className="project-overview-action project-overview-action-secondary" type="button" disabled={!selectedVisualCount || deletingVisuals} onClick={() => void deleteVisualSamples()}>{deletingVisuals ? "删除中…" : `删除所选${selectedVisualCount ? `（${selectedVisualCount}）` : ""}`}</button><button className="project-overview-action project-overview-action-primary" type="button" disabled={deletingVisuals} onClick={() => { setManagingVisuals(false); setSelectedVisualIds([]); setSelectedOfficialKeys([]); }}>完成</button></> : <><button className="project-overview-action project-overview-action-secondary" type="button" onClick={() => openResearch("visual")}>再次采集</button><button className="project-overview-action project-overview-action-primary" type="button" disabled={exportingVisuals} onClick={() => void exportVisualReferences()}>{exportingVisuals ? "正在导出…" : "导出 HTML"}</button><button className="project-overview-bulk-manage" type="button" aria-label="编辑视觉参考" title="编辑" onClick={() => setManagingVisuals(true)}><NightingaleIcon name="edit" size={20} /></button></>)}</div></div>
          {researchTasks.filter((task) => task.mode === "visual" && task.officialTrendReport?.sources?.length).map((task) => <section className="project-overview-official-trends" key={`${task.id}:official-trends`}>
            <header><div><small>OFFICIAL TREND RESEARCH{task.createdAt ? ` · ${new Date(task.createdAt).toLocaleDateString("zh-CN")}` : ""}</small><h3>官方趋势调研</h3></div><p>独立呈现，不参与竞品视觉方向归纳。</p></header>
            <div className="project-overview-official-trend-grid">{task.officialTrendReport?.sources.map((source) => {
              const key = JSON.stringify([task.id, source.name]);
              return <OfficialTrendSource key={source.name} source={source} disabled={deletingVisuals}
                selected={managingVisuals && selectedOfficialKeys.includes(key)}
                onSelect={managingVisuals ? () => setSelectedOfficialKeys((keys) => keys.includes(key) ? keys.filter((item) => item !== key) : [...keys, key]) : undefined} />;
            })}</div>
          </section>)}
          {visualSamples.length ? <div className="project-overview-visual-directions">{visualDirectionGroups.map((group, index) => <section className="project-overview-visual-direction" key={group.key}>
            <header><div><small>视觉方向 {String(index + 1).padStart(2, "0")}</small><h3>{group.label}</h3></div><span>{group.samples.length} 张参考</span></header>
            <div className="project-overview-visual-grid">{group.samples.map((sample) => <article className={managingVisuals && selectedVisualIds.includes(sample.id) ? "is-selected" : ""} key={sample.id}>
              {managingVisuals && <label className="project-overview-visual-select" aria-label={`选择参考图：${sample.projectTitle}`}><input type="checkbox" disabled={deletingVisuals} checked={selectedVisualIds.includes(sample.id)} onChange={() => toggleVisualSelection(sample.id)} /></label>}
              <a href={sample.projectUrl} target="_blank" rel="noreferrer" className="project-overview-visual-image">{sample.screenshotKey || sample.imageUrl ? <img src={`/api/research/tasks/${sample.taskId || group.taskId}/visual-samples/${sample.id}/image`} alt={sample.projectTitle} loading="lazy" /> : <span>暂无图片预览</span>}</a>
              <div><small className="project-overview-visual-meta"><PlatformLogo platform={visualPlatformKey(sample.platform)} />{formatVisualDate(sample.publishedAt) && <time>{formatVisualDate(sample.publishedAt)}</time>}</small><h4>{sample.projectTitle}</h4>{summarizeVisualDescription(sample) && <p>{summarizeVisualDescription(sample)}</p>}{sample.author && <span>来源：{sample.author}</span>}</div>
            </article>)}</div>
          </section>)}</div> : loading ? <EmptyTab>正在读取已保存的视觉参考。</EmptyTab> : <EmptyTab action={{ label: "视觉研究", onClick: () => openResearch("visual"), icon: true }}>视觉研究收集并保存参考图后，会按视觉方向集中展示在这里。</EmptyTab>}
          {visualExportNotice && <p className="project-overview-export-notice" role="status">{visualExportNotice}</p>}
        </div>}

        {tab === "方案评审" && <div className="project-overview-panel">
          <div className="project-overview-section-heading"><div><small>SOLUTION REVIEW</small><h2>方案评审</h2></div><div className="project-overview-section-actions">{!managingReviews && (solution || reviewSessions.length > 0) && <><span>{solution ? solution.solutionName : "每轮评审使用独立方案"}</span><button className="project-overview-action project-overview-action-secondary" type="button" onClick={openSolutionReview}>开始评审</button></>}{!managingReviews && reviewSessions.length > 0 && <button className="project-overview-bulk-manage" type="button" aria-label="编辑评审记录" title="编辑" onClick={() => { setManagingReviews(true); setSelectedReviewIds([]); setConfirmDeleteReviews(false); }}><NightingaleIcon name="edit" size={20} /></button>}</div></div>
          {solution && <div className="project-overview-solution-summary"><strong>{solution.solutionName}</strong><span>设计时间：{formatDesignDate(solution.designAt || solution.importedAt)}</span><small>导入时间：{solution.importedAt || "未记录"}</small></div>}
          {reviewSessions.length ? <section className="project-overview-review-history"><div className="project-overview-review-history-heading"><h3>评审记录</h3>{!managingReviews ? <label><span>筛选评审轮次</span><span className="project-overview-review-select-wrap"><select value={selectedReview?.id || ""} onChange={(event) => setSelectedReviewId(event.target.value)}>{reviewSessions.map((item, index) => <option key={item.id} value={item.id}>第 {index + 1} 轮评审 · {new Date(item.createdAt).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}</option>)}</select><NightingaleIcon className="project-overview-review-select-icon" name="chevronDown" size={16} /></span></label> : <div className="project-overview-review-manage-actions"><button className="project-overview-action-secondary" type="button" onClick={() => { setSelectedReviewIds(selectedReviewIds.length === reviewSessions.length ? [] : reviewSessions.map((item) => item.id)); setConfirmDeleteReviews(false); }}>{selectedReviewIds.length === reviewSessions.length ? "取消全选" : "全选"}</button><button className="review-manage-delete" type="button" aria-label={`删除所选${selectedReviewIds.length ? `（${selectedReviewIds.length}）` : ""}`} title="删除所选" disabled={!selectedReviewIds.length} onClick={() => setConfirmDeleteReviews(true)}><img src="/icons/delete-regular.svg" alt="" /></button><button className="review-manage-done" type="button" aria-label="完成批量管理" title="完成" onClick={() => { setManagingReviews(false); setSelectedReviewIds([]); setConfirmDeleteReviews(false); }}><NightingaleIcon name="check" size={20} /></button></div>}</div>{managingReviews ? <div className="project-overview-review-record-list">{reviewSessions.map((item, index) => <label className="project-overview-review-record-option" key={item.id}><input type="checkbox" checked={selectedReviewIds.includes(item.id)} onChange={() => { setSelectedReviewIds((values) => values.includes(item.id) ? values.filter((id) => id !== item.id) : [...values, item.id]); setConfirmDeleteReviews(false); }} /><span><strong>第 {index + 1} 轮评审</strong><small>{new Date(item.createdAt).toLocaleString("zh-CN")}</small>{item.solution?.solutionName && <small>方案：{item.solution.solutionName}{item.solution.designAt ? ` · 设计时间 ${formatDesignDate(item.solution.designAt)}` : ""}</small>}<em>{item.settings?.focus || "本轮未填写评审重点"}</em></span></label>)}</div> : selectedReview && <><header className="project-overview-review-round-heading"><time>{new Date(selectedReview.createdAt).toLocaleString("zh-CN")}</time><strong>第 {reviewSessions.findIndex((item) => item.id === selectedReview.id) + 1} 轮评审</strong></header><article className="project-overview-review-record"><div className="project-overview-review-context"><div className="project-overview-review-focus"><small>本轮方案</small><ReviewSolutionPreview reviewId={selectedReview.id} fallbackName={selectedReview.solution?.fileName || "方案截图未归档"} onOpen={setPreviewImage} /><p>{selectedReview.solution ? `${selectedReview.solution.solutionName}${selectedReview.solution.designAt ? ` · 设计时间 ${formatDesignDate(selectedReview.solution.designAt)}` : ""}` : "方案信息未记录"}</p></div><div className="project-overview-review-focus"><small>评审重点</small><p>{selectedReview.settings?.focus || "本轮未填写评审重点"}</p></div></div>{selectedReview.summary && <section className="project-overview-review-conclusions"><h4>评审结论</h4><div>{([ ["agreement", "共识"], ["difference", "分歧与待确认"], ["nextStep", "下一步"] ] as const).map(([key, label]) => selectedReview.summary?.[key]?.detail && <article key={key}><small>{label}</small><p>{selectedReview.summary[key].detail}</p></article>)}</div></section>}{selectedReview.messages?.some((message) => message.kind === "reviewer") && <section className="project-overview-review-opinions"><h4>多角色评审意见</h4><div>{Object.entries(selectedReview.messages.filter((message) => message.kind === "reviewer").reduce<Record<string, string[]>>((groups, message) => { (groups[message.role] ||= []).push(message.content); return groups; }, {})).map(([role, contents]) => <article className="project-overview-review-opinion" key={role}><strong>{({ experience: "体验设计专家", user: "目标用户", business: "业务产品专家", decision: "决策汇报专家" } as Record<string, string>)[role] || role}</strong><p>{contents.join("\n\n")}</p></article>)}</div></section>}{selectedReview.solutionReview && <section className="project-overview-review-rating-group"><h4>方案评分</h4><div className="project-overview-review-score"><div><strong className={`project-overview-review-score-value ${selectedReview.solutionReview.overallScore == null ? "" : selectedReview.solutionReview.overallScore <= 1 ? "score-low" : selectedReview.solutionReview.overallScore <= 3 ? "score-medium" : "score-high"}`}>{selectedReview.solutionReview.overallScore ?? "—"}<span>/5</span></strong></div><p>{selectedReview.solutionReview.summary || "暂无评分总结"}</p></div>{selectedReview.solutionReview.reviews?.some((item) => item.criteria?.length) && <div className="project-overview-review-point-scores">{selectedReview.solutionReview.reviews.filter((item) => item.criteria?.length).map((item, index) => <article key={item.id}><strong>{selectedReview.solution?.designPoints?.find((point) => point.id === item.id)?.title || `设计点 ${index + 1}`}</strong><div>{item.criteria?.map((criterion) => <div className="project-overview-review-criterion" key={criterion.name}><strong>{criterion.name}</strong><span className={criterion.score <= 1 ? "score-low" : criterion.score <= 3 ? "score-medium" : "score-high"}><i><em style={{ width: `${Math.max(0, Math.min(5, criterion.score)) * 20}%` }} /></i><b>{criterion.score}<small>/5</small></b></span>{criterion.reason && <p>{criterion.reason}</p>}</div>)}</div></article>)}</div>}</section>}</article></>}</section> : loading ? <EmptyTab>正在读取方案评审记录。</EmptyTab> : solution ? <EmptyTab action={{ label: "开始评审", onClick: openSolutionReview }}>每次评审单独绑定一份方案和截图，完成后会在这里保存评审记录。</EmptyTab> : <EmptyTab action={{ label: "开始评审", onClick: openSolutionReview }}>每次评审都需要重新上传方案截图，评审完成后，方案和记录会绑定保存在这里。</EmptyTab>}
        </div>}

        </div>
      </div>
    </section>
  </main>
  {confirmDeleteReviews && typeof document !== "undefined" && createPortal(<div className="sidebar-project-dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setConfirmDeleteReviews(false); }}><div className="sidebar-project-dialog" role="alertdialog" aria-modal="true" aria-labelledby="delete-review-title"><h2 id="delete-review-title">删除评审记录</h2><p>确认删除选中的 {selectedReviewIds.length} 条评审记录吗？删除后无法恢复。每条评审都会同时删除其绑定的方案和截图。</p><footer><button type="button" onClick={() => setConfirmDeleteReviews(false)}>取消</button><button className="danger-button" type="button" onClick={deleteSelectedReviews}>确认删除</button></footer></div></div>, document.body)}
  {previewImage && typeof document !== "undefined" && createPortal(<div className="project-overview-review-lightbox" role="dialog" aria-modal="true" aria-label="方案截图预览" onMouseDown={(event) => { if (event.target === event.currentTarget) setPreviewImage(null); }}><button type="button" aria-label="关闭预览" onClick={() => setPreviewImage(null)}><NightingaleIcon name="close" size={22} /></button><img src={previewImage.dataUrl} alt={previewImage.name || "方案截图"} /></div>, document.body)}
  </>;
}
