"use client";

import { ChangeEvent, useEffect, useState } from "react";
import DashboardSidebar from "../../components/DashboardSidebar";
import ProjectTopbar from "../../components/ProjectTopbar";
import StageProgress from "../../components/StageProgress";
import NightingaleIcon from "../../components/NightingaleIcon";
import { readSolutionForProject, saveSolution } from "../../lib/localSolutionStore";
import { saveSolutionImages } from "../../lib/solutionImageStore";

const MAX_IMAGE_FILE_BYTES = 25 * 1024 * 1024;
const MAX_COMPRESSED_IMAGES_BYTES = 25 * 1024 * 1024;
const supportedImageTypes = new Set(["image/png", "image/jpeg", "image/webp"]);
const supportedExtensions = /\.(?:png|jpe?g|webp|pdf|svg)$/i;

async function detectImageType(file: Blob) {
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "image/webp";
  return "";
}

function rasterizeImage(source: Blob, name: string) {
  return new Promise<{ name: string; dataUrl: string }>((resolve, reject) => {
    const objectUrl = URL.createObjectURL(source);
    const image = new Image();
    image.onerror = () => { URL.revokeObjectURL(objectUrl); reject(new Error(`${name} 无法解码，请确认文件有效且格式受支持`)); };
    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      const scale = Math.min(1, 4096 / Math.max(image.width, image.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const context = canvas.getContext("2d");
      if (!context) { reject(new Error("图片处理失败，请重新选择图片")); return; }
      context.fillStyle = "#ffffff"; context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      resolve({ name, dataUrl: canvas.toDataURL("image/jpeg", 0.92) });
    };
    image.src = objectUrl;
  });
}

async function rasterizeSvg(file: File) {
  const source = await file.text();
  const parsed = new DOMParser().parseFromString(source, "image/svg+xml");
  const root = parsed.documentElement;
  if (parsed.querySelector("parsererror") || root.localName.toLowerCase() !== "svg") throw new Error(`${file.name} 不是有效的 SVG 文件`);

  root.querySelectorAll("script, foreignObject, iframe, object, embed, link").forEach((node) => node.remove());
  root.querySelectorAll("*").forEach((element) => {
    for (const attribute of Array.from(element.attributes)) {
      const key = attribute.name.toLowerCase();
      const value = attribute.value.trim();
      if (key.startsWith("on")) element.removeAttribute(attribute.name);
      else if (["href", "xlink:href"].includes(key) && value && !value.startsWith("#")) element.removeAttribute(attribute.name);
      else if (key === "style" && /@import|url\(\s*["']?(?:https?:|\/\/|javascript:|data:)/i.test(value)) element.removeAttribute(attribute.name);
    }
  });
  const svg = new Blob([new XMLSerializer().serializeToString(root)], { type: "image/svg+xml" });
  return rasterizeImage(svg, file.name);
}

async function rasterizePdf(file: File, remaining: number) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.mjs", import.meta.url).toString();
  const pdfDocument = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const count = Math.min(pdfDocument.numPages, remaining);
  const pages: Array<{ name: string; dataUrl: string }> = [];
  try {
    for (let pageNumber = 1; pageNumber <= count; pageNumber += 1) {
      const page = await pdfDocument.getPage(pageNumber);
      const baseViewport = page.getViewport({ scale: 1 });
      const scale = Math.min(2, 4096 / Math.max(baseViewport.width, baseViewport.height));
      const viewport = page.getViewport({ scale });
      const canvas = window.document.createElement("canvas");
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("PDF 页面转换失败，请重试");
      await page.render({ canvas, canvasContext: context, viewport }).promise;
      pages.push({ name: `${file.name} · 第 ${pageNumber} 页`, dataUrl: canvas.toDataURL("image/jpeg", 0.92) });
      canvas.width = 0; canvas.height = 0;
    }
  } finally {
    await pdfDocument.destroy();
  }
  return { pages, truncated: pdfDocument.numPages > count };
}

export default function ImportSolutionPage() {
  const [projectName, setProjectName] = useState("");
  const [solutionName, setSolutionName] = useState("");
  const [designAt, setDesignAt] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  });
  const [sourceLink, setSourceLink] = useState("");
  const [fileName, setFileName] = useState("");
  const [toast, setToast] = useState("");
  const [images, setImages] = useState<Array<{ name: string; dataUrl: string }>>([]);

  useEffect(() => {
    const projectId = window.localStorage.getItem("design-lab-current-project-id") || "";
    const existing = readSolutionForProject(projectId);
    if (existing) {
      setProjectName(existing.projectName); setSolutionName(existing.solutionName); setDesignAt(existing.designAt || existing.importedAt.slice(0, 10));
      setSourceLink(existing.sourceLink); setFileName(existing.fileName);
      return;
    }
    try {
      const draft = JSON.parse(window.localStorage.getItem("design-lab-project-draft") || "{}");
      setProjectName(draft.projectName || "");
      setSolutionName(draft.solutionName || "");
      if (draft.designAt) setDesignAt(draft.designAt);
    } catch { /* use empty state */ }
  }, []);


  const loadFiles = async (incoming: File[]) => {
    const files = incoming.filter((file) => supportedImageTypes.has(file.type.toLowerCase()) || file.type.toLowerCase() === "application/pdf" || file.type.toLowerCase() === "image/svg+xml" || supportedExtensions.test(file.name)).slice(0, 5);
    if (!files.length) { if (incoming.length) setToast("请使用 PNG、JPG/JPEG、WebP、PDF 或 SVG 文件"); return; }
    const oversized = files.find((file) => file.size > MAX_IMAGE_FILE_BYTES);
    if (oversized) { setToast(`${oversized.name} 超过单个文件 25 MB 限制，请先压缩后重试`); return; }
    if (incoming.length > 5) setToast("最多上传 5 张方案图片，已读取前 5 张");
    try {
      const loaded: Array<{ name: string; dataUrl: string }> = [];
      let pdfPagesTruncated = false;
      for (const file of files) {
        const extension = file.name.split(".").pop()?.toLowerCase();
        if (extension === "pdf" || file.type.toLowerCase() === "application/pdf") {
          const signature = new TextDecoder().decode(await file.slice(0, 5).arrayBuffer());
          if (signature !== "%PDF-") throw new Error(`${file.name} 不是有效的 PDF 文件`);
          const result = await rasterizePdf(file, 5 - loaded.length);
          loaded.push(...result.pages);
          pdfPagesTruncated ||= result.truncated;
        } else if (extension === "svg" || file.type.toLowerCase() === "image/svg+xml") {
          loaded.push(await rasterizeSvg(file));
        } else {
          const type = await detectImageType(file);
          if (!type) throw new Error(`${file.name} 的文件内容不是有效的 PNG、JPEG 或 WebP 图片；仅修改扩展名不会转换图片格式`);
          loaded.push(await rasterizeImage(file.type.toLowerCase() === type ? file : new Blob([file], { type }), file.name));
        }
        if (loaded.length >= 5) break;
      }
      const totalBytes = loaded.reduce((sum, image) => sum + Math.floor(image.dataUrl.split(",")[1].length * 3 / 4), 0);
      if (totalBytes > MAX_COMPRESSED_IMAGES_BYTES) { setToast("转换后的方案图片总量超过 25 MB，请减少图片数量或尺寸"); return; }
      setImages(loaded); setFileName(loaded.map((item) => item.name).join("、"));
      if (incoming.length > 5) setToast("最多处理 5 个文件，已读取前 5 个");
      else if (pdfPagesTruncated) setToast("PDF 页数较多，最多读取前 5 页");
    } catch (error) { setToast(error instanceof Error ? error.message : "图片读取失败"); }
  };
  const chooseFile = (event: ChangeEvent<HTMLInputElement>) => { void loadFiles(Array.from(event.target.files || [])); };

  const continueToReview = async () => {
    if (!projectName.trim() || !solutionName.trim() || !images.length) { setToast("请填写项目名称、方案名称并上传方案图片"); return; }
    try {
      await saveSolutionImages(images);
      saveSolution({ projectId: window.localStorage.getItem("design-lab-current-project-id") || undefined, projectName: projectName.trim(), solutionName: solutionName.trim(), designAt, sourceLink: sourceLink.trim(), fileName, importedAt: new Date().toISOString(), designPoints: [] });
      let projectDraft: Record<string, unknown> = {};
      try { projectDraft = JSON.parse(window.localStorage.getItem("design-lab-project-draft") || "{}"); } catch { /* keep an empty context */ }
      window.localStorage.setItem("design-lab-project-draft", JSON.stringify({ ...projectDraft, projectName: projectName.trim(), stage: "review" }));
      window.location.href = "/projects/score";
    } catch { setToast("方案图片过大，请减少图片数量或尺寸后重试"); }
  };

  return <main className="research-page solution-workflow">
    <DashboardSidebar projectActive />
    <section className="research-main">
      <ProjectTopbar section="导入已有方案" demo="可编辑" />
      <div className="solution-content">
        <StageProgress steps={["上传方案截图", "评审背景", "识别设计点", "多角色评审", "总结与评分"]} active={1} />
        <header className="solution-hero"><p>SOLUTION INTAKE</p><h1>上传方案截图，进入多角色评审。</h1><span>先上传截图，再补充本轮评审信息、确认设计点与业务指标，最后生成评审总结和方案评分。</span></header>

        <section className="workflow-section solution-basics">
          <div className="workflow-heading"><div><small>01</small><h2>方案信息</h2></div></div>
          <div className="form-grid">
            <label>方案名称<input value={solutionName} onChange={(e) => setSolutionName(e.target.value)} placeholder="例如：集卡主流程优化方案" /></label>
            <label>设计时间<input type="date" value={designAt} onChange={(e) => setDesignAt(e.target.value)} /></label>
          </div>
          <div className="solution-source"><label className="file-picker" onDragOver={(event) => { event.preventDefault(); event.currentTarget.classList.add("dragging"); }} onDragLeave={(event) => event.currentTarget.classList.remove("dragging")} onDrop={(event) => { event.preventDefault(); event.currentTarget.classList.remove("dragging"); void loadFiles(Array.from(event.dataTransfer.files || [])); }}><input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml,application/pdf,.png,.jpg,.jpeg,.webp,.svg,.pdf" multiple onChange={chooseFile} /><span><NightingaleIcon name="arrowUp" size={20} /></span><b>{fileName || "拖拽或上传方案截图、流程图"}</b><small>{fileName ? "点击或拖拽可替换，最多 5 张/页" : "支持 PNG、JPG/JPEG、WebP、PDF、SVG，单个文件最大 25 MB；最多处理 5 张/页"}</small></label>{images.length > 0 && <button className="remove-solution-images" type="button" onClick={() => { setImages([]); setFileName(""); }}>移除</button>}</div>
          {images.length > 0 && <div className="image-preview-row">{images.map((item) => <figure key={item.name}><img src={item.dataUrl} alt={item.name} /><figcaption>{item.name}</figcaption></figure>)}</div>}
        </section>
        <footer className="workflow-footer"><button className="secondary-button" type="button" onClick={() => { window.location.href = "/"; }}>取消</button><button className="primary-workflow-button" type="button" onClick={() => void continueToReview()}>方案评审 <NightingaleIcon name="arrowRight" size={18} /></button></footer>
      </div>
    </section>
    {toast && <div className="toast" role="status"><i />{toast}</div>}
  </main>;
}
