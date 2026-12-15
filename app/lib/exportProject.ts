import type { Candidate, Evidence, VisualSample, StrategyResult, OverviewReviewSession } from "../projects/overview/page";
import type { SavedProject } from "./savedProjects";
import type { OfficialTrendSourceData } from "../components/OfficialTrendSource";
import { readSolutionImagesForReview } from "./solutionImageStore";
import { solutionReviewStorageKey } from "./localSolutionStore";
import { personalIdentityHeaders } from "./personalIdentity";

function escape(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, (character) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
}

function link(url?: string, label = "查看来源") {
  if (!url || !/^https?:\/\//i.test(url)) return "";
  return `<a href="${escape(url)}" target="_blank" rel="noopener noreferrer">${escape(label)}</a>`;
}

const paragraph = (value?: string) => value?.trim() ? `<p>${escape(value)}</p>` : "";
const list = (values?: string[]) => values?.length ? `<ul>${values.map((value) => `<li>${escape(value)}</li>`).join("")}</ul>` : "";
const section = (id: string, title: string, content: string) => content ? `<section id="${id}"><h2>${title}</h2>${content}</section>` : "";
const platformNames: Record<string, string> = { xiaohongshu: "小红书", weibo: "微博", voice_of_user: "用户之声", pinterest: "Pinterest", behance: "Behance" };

export async function downloadProject(
  project: SavedProject,
  brief: Array<{ label: string; value: string }>,
) {
  let missingImages = 0;
  let missingReviewArchives = 0;
  let unavailableRounds = 0;
  const imageCache = new Map<string, Promise<string>>();
  const image = (url: string, alt: string) => {
    if (!imageCache.has(url)) imageCache.set(url, (async () => {
      try {
        const response = await fetch(url, { credentials: url.startsWith("/") ? "same-origin" : "omit", signal: AbortSignal.timeout(20000) });
        if (!response.ok) throw new Error();
        const blob = await response.blob();
        if (!blob.type.startsWith("image/")) throw new Error();
        return await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
      } catch {
        missingImages += 1;
        return "";
      }
    })());
    return imageCache.get(url)!.then((data) => data
      ? `<a href="${data}" target="_blank" rel="noopener noreferrer"><img src="${data}" alt="${escape(alt)}" loading="lazy"></a>`
      : '<p class="notice">图片暂不可用</p>');
  };
  const get = async <T>(url: string, optional = false): Promise<T | null> => {
    const response = await fetch(url, { cache: "no-store", headers: personalIdentityHeaders(), signal: AbortSignal.timeout(30000) });
    if (optional && response.status === 404) return null;
    if (!response.ok) throw new Error("项目内容读取失败，请稍后重试导出");
    return response.json();
  };
  // Read all linked rounds afresh so omitted sections really are empty.
  const taskIds = [...new Set([...(project.taskIds || []), project.taskId].filter((id) => id?.startsWith("research-")))];
  const feedback: string[] = [];
  const strategies: string[] = [];
  const visuals: string[] = [];
  for (const taskId of taskIds) {
    const base = `/api/research/tasks/${encodeURIComponent(taskId)}`;
    const taskData = await get<{ task: { createdAt: string; activity?: { officialTrendReport?: { sources: OfficialTrendSourceData[] } } } }>(base, true);
    if (!taskData) {
      unavailableRounds += 1;
      continue;
    }
    const [candidateData, evidenceData, strategyData, visualData] = await Promise.all([
      get<{ candidates: Candidate[] }>(base + "/candidates"),
      get<{ evidence: Evidence[] }>(base + "/evidence"),
      get<{ strategy: StrategyResult }>(base + "/strategies", true),
      get<{ samples: VisualSample[] }>(base + "/visual-samples"),
    ]);
    for (const item of (candidateData?.candidates || []).filter((item) => item.source !== "xiaohongshu_visual" && !(item as Candidate & { excluded?: boolean }).excluded)) {
      const mediaUrls = item.mediaKeys?.length
        ? item.mediaKeys.map((_, index) => `${base}/candidates/${encodeURIComponent(item.id)}/media/${index}`)
        : item.screenshotKey ? [`${base}/candidates/${encodeURIComponent(item.id)}/screenshot`] : [];
      const pictures: string[] = [];
      for (const url of mediaUrls) pictures.push(await image(url, item.title));
      feedback.push(`<article><h3>${escape(item.title)}</h3><small>${escape(platformNames[item.source || ""] || item.source)} · ${escape(item.author)} ${escape(item.publishedAt || item.capturedAt)}</small><div class="gallery">${pictures.join("")}</div>${paragraph(item.excerpt || "摘要暂未生成。")}${link(item.url)}</article>`);
    }
    for (const item of evidenceData?.evidence || []) {
      const picture = item.screenshotKey ? await image(`${base}/evidence/${encodeURIComponent(item.id)}/screenshot`, item.title) : "";
      feedback.push(`<article><h3>${escape(item.title)}</h3><small>${escape(item.sourceLabel)} ${escape(item.author)} ${escape(item.publishedAt)}</small>${picture}${paragraph(item.originalText)}${paragraph(item.observableFact)}${paragraph(item.designInterpretation)}${paragraph(item.projectImplication)}${link(item.url)}</article>`);
    }
    const strategy = strategyData?.strategy;
    if (strategy) {
      const opportunities = (strategy.opportunities || []).map((item) => `<article><h4>${escape(item.title)}</h4>${paragraph(item.detail)}${item.metric ? `<span class="metric">指标 ${escape(item.metric)}</span>` : ""}</article>`).join("");
      const suggestions = (strategy.strategies || []).map((item) => `<article><h4>${escape(item.title)}</h4>${paragraph(item.action)}${paragraph(item.risk)}${item.metric ? `<span class="metric">指标 ${escape(item.metric)}</span>` : ""}</article>`).join("");
      const directions = (strategy.directions || []).map((item) => `<article><h4>${escape(item.title)}</h4>${paragraph(item.summary)}${item.flow?.length ? "<h5>用户流程</h5>" + list(item.flow) : ""}${item.points?.length ? "<h5>设计要点</h5>" + list(item.points) : ""}${item.test ? "<h5>设计验证</h5>" + paragraph(item.test) : ""}</article>`).join("");
      const content = paragraph(strategy.summary)
        + (opportunities ? '<h3>设计机会</h3><div class="grid">' + opportunities + "</div>" : "")
        + (suggestions ? '<h3>建议策略</h3><div class="grid">' + suggestions + "</div>" : "")
        + (directions ? '<h3>设计方向</h3><div class="grid">' + directions + "</div>" : "");
      if (content) strategies.push(`<div class="round"><small>研究轮次 ${escape(taskData?.task.createdAt)}</small>${content}</div>`);
    }
    for (const source of taskData?.task.activity?.officialTrendReport?.sources || []) {
      const trends: string[] = [];
      for (const [index, trend] of source.trends.entries()) {
        const pictures: string[] = [];
        for (const picture of source.images?.filter((item) => item.trendIndex === index) || []) pictures.push(await image(picture.url, picture.alt || trend));
        trends.push(`<li>${pictures.join("")}${escape(trend)}</li>`);
      }
      visuals.push(`<article><small>官方趋势调研</small><h3>${escape(source.name)}</h3>${paragraph(source.summary)}<ul>${trends.join("")}</ul>${link(source.url)}</article>`);
    }
    for (const sample of visualData?.samples || []) {
      const picture = sample.screenshotKey || sample.imageUrl
        ? await image(`${base}/visual-samples/${encodeURIComponent(sample.id)}/image`, sample.projectTitle) : "";
      visuals.push(`<article><small>${escape(sample.trendLabel)} · ${escape(platformNames[sample.platform] || sample.platform)} ${escape(sample.publishedAt)}</small><h3>${escape(sample.projectTitle)}</h3>${picture}${paragraph(sample.author)}${paragraph(sample.analysisReason)}${list(sample.visualFeatures)}${link(sample.projectUrl)}</article>`);
    }
  }
  const storedReview = JSON.parse(window.localStorage.getItem(solutionReviewStorageKey(project.id)) || "null");
  const sessions: OverviewReviewSession[] = Array.isArray(storedReview?.sessions) ? storedReview.sessions.filter((item: OverviewReviewSession) => item.savedAt !== null) : [];
  const reviews: string[] = [];
  const roleNames: Record<string, string> = { experience: "体验设计专家", user: "目标用户", business: "业务产品专家", decision: "决策汇报专家", design: "设计视角" };
  for (const [index, session] of sessions.entries()) {
    const solution = session.solution;
    const pictures = await readSolutionImagesForReview(session.id).catch(() => { missingReviewArchives += 1; return []; });
    const gallery = pictures.map((picture) => /^data:image\/(png|jpeg|webp|gif);base64,/i.test(picture.dataUrl)
      ? `<img src="${escape(picture.dataUrl)}" alt="${escape(picture.name)}">` : "").join("");
    const conclusions = Object.values(session.summary || {}).filter((item) => item.detail?.trim()).map((item) => `<h4>${escape(item.title || "评审结论")}</h4>${paragraph(item.detail)}`).join("");
    const dialogue = (session.messages || []).map((message) => `<div class="opinion"><strong>${escape(roleNames[message.role] || message.role)}</strong>${paragraph(message.content)}</div>`).join("");
    const initial = !dialogue ? Object.entries(session.initialOpinions || {}).map(([role, opinion]) => `<h4>${escape(roleNames[role] || role)}</h4>${paragraph(opinion)}`).join("") : "";
    const scores = (session.solutionReview?.reviews || []).map((point) => `<h4>${escape(solution?.designPoints?.find((item) => item.id === point.id)?.title || "设计点评分")}</h4>${(point.criteria || []).map((criterion) => `<p><strong>${escape(criterion.name)}</strong> · ${escape(criterion.score)}/5</p>${paragraph(criterion.reason)}${paragraph(criterion.conclusion)}`).join("")}`).join("");
    const legacyScores = (session.scores || []).map((score) => `<p>${escape(score.name)} · ${escape(score.score)}/5</p>${paragraph(score.reason)}`).join("");
    reviews.push(`<article><h3>第 ${index + 1} 轮评审${solution?.solutionName ? " · " + escape(solution.solutionName) : ""}</h3><small>${escape(session.createdAt)}</small>${solution ? paragraph([solution.version, solution.designAt, solution.fileName].filter(Boolean).join(" · ")) + link(solution.sourceLink, "方案来源") : ""}${paragraph(session.settings?.focus)}${list(session.settings?.selectedLenses)}<div class="gallery">${gallery}</div>${(solution?.designPoints || []).map((point) => `<h4>${escape(point.title)}</h4>${paragraph(point.location)}${paragraph(point.description)}${paragraph(point.strategy)}${list(point.metrics?.length ? point.metrics : point.metric ? [point.metric] : [])}`).join("")}${conclusions}${session.solutionReview ? `<h4>方案评分 ${escape(session.solutionReview.overallScore ?? "—")}/5</h4>${paragraph(session.solutionReview.summary)}` : ""}${scores}${legacyScores}${dialogue}${initial}</article>`);
  }
  const draft = project.project;
  const meeting = draft.meetingContext as { keyPoints?: string[]; extractedText?: string; fileName?: string; link?: string } | undefined;
  const basic = `<dl><dt>设计类型</dt><dd>${escape(project.kind)}</dd><dt>项目阶段</dt><dd>${escape(project.stage)}</dd>${brief.map((item) => `<dt>${escape(item.label)}</dt><dd>${escape(item.value)}</dd>`).join("")}</dl>`
    + link(typeof draft.backgroundLink === "string" ? draft.backgroundLink : undefined, "项目背景")
    + (meeting ? link(meeting.link, "会议纪要 / 项目背景") + paragraph(meeting.fileName) + list(meeting.keyPoints) + paragraph(meeting.extractedText) : "");
  const sections = [
    section("basic", "项目基本信息", basic),
    section("feedback", "用户反馈", feedback.length ? '<div class="grid">' + feedback.join("") + "</div>" : ""),
    section("strategy", "设计策略与方向", strategies.join("")),
    section("visual", "视觉参考", visuals.length ? '<div class="grid">' + visuals.join("") + "</div>" : ""),
    section("reviews", "方案评审", reviews.join("")),
  ];
  const notice = [unavailableRounds ? `${unavailableRounds} 个关联研究轮次不存在或当前无权访问，未能导出其内容` : "", missingImages ? `${missingImages} 张图片未能读取，已在对应位置标注` : "", missingReviewArchives ? `${missingReviewArchives} 轮评审的截图归档读取失败` : ""].filter(Boolean).join("；");
  const nav = sections.filter(Boolean).map((html) => {
    const match = html.match(/^<section id="([^"]+)"><h2>([^<]+)/)!;
    return `<a href="#${match[1]}">${match[2]}</a>`;
  }).join("");
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(project.name)} · 项目报告</title><style>
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:#faf9f7;color:#211f20;font:15px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}main{max-width:1200px;margin:auto;padding:48px 32px}header{margin-bottom:32px}h1{font-size:32px;margin:0 0 8px}h2{font-size:24px;margin:0 0 24px}h3{font-size:18px;margin:0 0 12px}h4{font-size:16px;margin:18px 0 8px}h5{font-size:14px;margin:12px 0}p{white-space:pre-wrap;overflow-wrap:anywhere;margin:8px 0 16px}small{color:#827b75}nav{display:flex;flex-wrap:wrap;gap:12px;margin:24px 0}a{color:#7050ba;overflow-wrap:anywhere}section{padding:28px;margin:24px 0;border:1px solid #e8e3df;border-radius:12px;background:white}article{padding:20px;border:1px solid #e8e3df;border-radius:10px;min-width:0}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.gallery{display:flex;flex-wrap:wrap;gap:12px;margin:16px 0}img{display:block;width:auto;max-width:100%;max-height:650px;object-fit:contain;border-radius:8px;margin:12px 0}.gallery>a,.gallery>img{max-width:100%}blockquote{margin:12px 0;padding:4px 0 4px 14px;border-left:3px solid #8060c0;white-space:pre-wrap}.metric{display:inline-block;background:#f2eef9;color:#7050ba;padding:5px 10px;border-radius:6px}dl{display:grid;grid-template-columns:140px 1fr;gap:12px}dt{color:#827b75}dd{margin:0;white-space:pre-wrap}.notice{padding:12px;background:#fff5dd;color:#805700}.round+.round{margin-top:32px;padding-top:24px;border-top:1px solid #e8e3df}.opinion{padding:12px 0;border-bottom:1px solid #eee}#reviews>article+article{margin-top:20px}@media(max-width:700px){main{padding:24px 14px}section{padding:18px}.grid{grid-template-columns:1fr}dl{grid-template-columns:1fr;gap:4px}dd{margin-bottom:12px}}@media print{nav{display:none}body{background:white}main{padding:0}article{break-inside:avoid}}
</style></head><body><main><header><small>Design Lab · 项目报告</small><h1>${escape(project.name)}</h1><small>导出时间 ${escape(new Date().toLocaleString("zh-CN"))}</small>${notice ? `<p class="notice">${escape(notice)}</p>` : ""}<nav>${nav}</nav></header>${sections.join("")}</main></body></html>`;
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${project.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-")}-项目报告.html`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
  return notice;
}
