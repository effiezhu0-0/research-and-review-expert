"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { clearPersonalAgentConfig, readPersonalAgentConfig, savePersonalAgentConfig } from "../lib/personalAgentConfig";
import { createConnectionCode, disconnectWorker, syncWorkerConfig, workerRequest, type WorkerStatus } from "../lib/workerConnection";
import { isLocalDashboard, validatePersonalApiUrl } from "../../scripts/personal-api-url.mjs";
import NightingaleIcon from "./NightingaleIcon";
import { personalIdentityHeaders } from "../lib/personalIdentity";

export default function PersonalAISettings({ trigger = "button" }: { trigger?: "button" | "menu" }) {
  const [open, setOpen] = useState(false);
  const [apiBase, setApiBase] = useState("");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [notice, setNotice] = useState("");
  const [workerConfig, setWorkerConfig] = useState("");
  const [workerStatus, setWorkerStatus] = useState<WorkerStatus|null>(null);
  const [busy,setBusy] = useState(false);
  const [statusError,setStatusError] = useState(false);
  const [disconnectOpen,setDisconnectOpen] = useState(false);
  const [disconnectError,setDisconnectError] = useState("");
  const disconnectTrigger=useRef<HTMLButtonElement>(null);
  const closeDisconnect=()=>{setDisconnectOpen(false);requestAnimationFrame(()=>disconnectTrigger.current?.focus());};
  useEffect(() => {
    if (!open) return;
    let active=true;
    const refresh=async()=>{try {const status=await workerRequest("status");if(active){setWorkerStatus(status);setStatusError(false);if(status.paired)setWorkerConfig("");}}catch{if(active){setWorkerStatus(null);setStatusError(true);}}};
    void refresh();const timer=setInterval(refresh,3000);
    return ()=>{active=false;clearInterval(timer);};
  },[open]);
  useEffect(() => {
    if (!workerConfig) return;
    const timer = window.setTimeout(() => setWorkerConfig(""), 300000);
    return () => window.clearTimeout(timer);
  }, [workerConfig]);
  const config = () => ({apiBase:apiBase.trim().replace(/\/$/,""),model:model.trim(),apiKey:apiKey.trim()});
  useEffect(() => {
    const config = readPersonalAgentConfig();
    if (config) queueMicrotask(() => { setApiBase(config.apiBase); setModel(config.model); setApiKey(config.apiKey); });
  }, []);
  const save = async () => {
    try {
      validatePersonalApiUrl(apiBase, isLocalDashboard(window.location.href));
      if (!model.trim() || !apiKey.trim()) throw new Error("请填写模型名称和 API Key");
      setBusy(true);
      const value=config();
      const synced=await syncWorkerConfig(value);
      savePersonalAgentConfig(value);
      setNotice(synced?"配置已保存，等待采集助手同步":"配置已保存；连接采集助手后将自动同步");
    } catch (error) { setNotice(error instanceof Error ? error.message : "配置格式不正确"); }
    finally {setBusy(false);}
  };
  const clear = async () => {
    setBusy(true);
    try { await syncWorkerConfig(null);clearPersonalAgentConfig();setApiBase("");setModel("");setApiKey("");setNotice("已清除配置，采集助手将在下次连接时清除"); }
    catch {setNotice("清除同步失败，请重试");} finally {setBusy(false);}
  };
  const createWorkerPair = async () => {
    setBusy(true);
    try { setWorkerConfig(await createConnectionCode(readPersonalAgentConfig()));setNotice("连接信息已生成，5 分钟内有效。"); }
    catch(error){setNotice(error instanceof Error?error.message:"生成连接信息失败");} finally {setBusy(false);}
  };
  const test = async () => {
    setBusy(true);setNotice("正在测试 AI 连接…");
    try {
      validatePersonalApiUrl(apiBase, isLocalDashboard(window.location.href));
      if (!model.trim() || !apiKey.trim()) throw new Error("请填写模型名称和 API 密钥");
      const value=config();
      const response=await fetch("/api/account/test-ai",{method:"POST",headers:{...personalIdentityHeaders(),"x-design-lab-agent-api-base":value.apiBase,"x-design-lab-agent-model":value.model,"x-design-lab-agent-api-key":value.apiKey}});
      const data=await response.json();if(!response.ok)throw new Error(data.error);setNotice("AI 连接成功");
    } catch(error){setNotice(error instanceof Error?error.message:"测试失败");}finally{setBusy(false);}
  };
  const disconnect=async()=>{setBusy(true);setDisconnectError("");try{await disconnectWorker();setWorkerConfig("");setWorkerStatus(null);setNotice("已解除绑定");setDisconnectOpen(false);}catch{setDisconnectError("解除绑定失败，请重试");}finally{setBusy(false);}};
  const copyWorkerPair = async () => {
    if (!workerConfig) return;
    try {
      if (!navigator.clipboard) throw new Error();
      await navigator.clipboard.writeText(workerConfig);
      setNotice("已复制，请粘贴到采集助手。");
    } catch { setNotice("复制失败，请允许浏览器剪贴板访问后重试。"); }
  };
  return <>
    <button className={trigger === "menu" ? "personal-ai-menu-trigger" : "personal-ai-trigger"} type="button" aria-label="服务配置" onClick={() => setOpen(true)}>{trigger === "menu" ? <img src="/figma-more.svg" alt="" /> : "服务配置"}</button>
    {open && typeof document !== "undefined" && createPortal(<div className="personal-ai-layer" role="dialog" aria-modal="true" aria-labelledby="personal-ai-title" inert={disconnectOpen}><div className="personal-ai-panel">
      <button className="personal-ai-close" type="button" aria-label="关闭" onClick={() => setOpen(false)}>×</button>
      <div className="personal-ai-heading">
        <h2 id="personal-ai-title">服务配置</h2>
        <p>连接个人 AI 服务与本机采集助手。</p>
      </div>
      <section className="personal-ai-fields" aria-label="AI 服务">
        <h3>AI 服务</h3>
        <label><span>1. AI 服务地址</span><input value={apiBase} onChange={(event) => setApiBase(event.target.value)} placeholder="输入 API 地址" autoComplete="url" /></label>
        <label><span>2. 模型名称</span><input value={model} onChange={(event) => setModel(event.target.value)} placeholder="输入模型名称" autoComplete="off" /></label>
        <label><span>3. API 密钥</span><input value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder="输入 API 密钥" type="password" autoComplete="off" /></label>
        <button type="button" className="personal-ai-test" disabled={busy} onClick={()=>void test()}>测试 AI 连接</button>
      </section>
      <section className="worker-pairing" aria-label="本机采集助手">
        <header className="worker-pairing-heading">
          <strong><NightingaleIcon name="laptop" size={20}/>本机采集助手</strong>
          <span className="worker-connection-badge" data-online={workerStatus?.online===true} role="status">{statusError?"检测失败":workerStatus?.online?(workerStatus.busy?"采集中":"已连接"):"未连接"}</span>
        </header>
        {!workerStatus?.paired&&<p>首次使用需下载助手并完成设备绑定。</p>}
        <dl className="worker-status-list">
          <div><dt>设备配对</dt><dd>{statusError?"待检测":workerStatus?.paired?"已配对":"待配对"}</dd></div>
          <div><dt>Chrome 浏览器</dt><dd>{workerStatus?.online?(workerStatus.chromeReady?"已连接":"未连接"):"待检测"}</dd></div>
          <div><dt>AI 配置同步</dt><dd>{workerStatus?.online?(workerStatus.aiState==="unconfigured"?"未配置":workerStatus.aiState==="failed"?"检测失败":workerStatus.synced?"已同步":"待同步"):"待同步"}</dd></div>
        </dl>
        <div className="worker-pairing-actions">
          <a href="/downloads/design-lab-collector-macos-arm64.zip" download title="macOS Apple Silicon"><NightingaleIcon name="download" size={16}/>下载采集助手</a>
          {workerConfig ? <div className="worker-connection-field">
            <input type="password" readOnly value="xxxxxxxxxxxx" aria-label="已隐藏的连接信息" />
            <button type="button" aria-label="复制连接信息" title="复制连接信息" onClick={()=>void copyWorkerPair()}><NightingaleIcon name="copy" size={16}/></button>
          </div> : <button type="button" disabled={busy||workerStatus?.paired} onClick={()=>void createWorkerPair()}>生成连接信息</button>}
          {workerStatus?.paired&&<button ref={disconnectTrigger} type="button" disabled={busy} onClick={()=>{setDisconnectError("");setDisconnectOpen(true);}}>解除绑定</button>}
        </div>
      </section>
      {notice && <p className="personal-ai-notice" role="status">{notice}</p>}
      <footer><button type="button" disabled={busy} onClick={()=>void clear()}>清除配置</button><button className="personal-ai-save" type="button" disabled={busy} onClick={()=>void save()}>保存配置</button></footer>
    </div></div>, document.body)}
    {disconnectOpen && typeof document !== "undefined" && createPortal(
      <div className="sidebar-project-dialog-backdrop" onMouseDown={event=>{if(!busy&&event.target===event.currentTarget)closeDisconnect();}}>
        <div className="sidebar-project-dialog" role="alertdialog" aria-modal="true" aria-labelledby="disconnect-worker-title" aria-describedby="disconnect-worker-description" onKeyDown={event=>{
          if(event.key==="Escape"&&!busy){event.preventDefault();closeDisconnect();}
          if(event.key==="Tab"){
            const controls=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
            if(controls.length&&((event.shiftKey&&document.activeElement===controls[0])||(!event.shiftKey&&document.activeElement===controls[controls.length-1]))){
              event.preventDefault();controls[event.shiftKey?controls.length-1:0].focus();
            }
          }
        }}>
          <h2 id="disconnect-worker-title">解除绑定</h2>
          <p id="disconnect-worker-description">解除后将断开采集助手连接，并中断正在进行的采集任务。再次使用需重新配对。</p>
          {disconnectError&&<small role="alert">{disconnectError}</small>}
          <footer><button type="button" autoFocus disabled={busy} onClick={closeDisconnect}>取消</button><button className="danger-button" type="button" disabled={busy} onClick={()=>void disconnect()}>{busy?"正在解除…":"确认解除"}</button></footer>
        </div>
      </div>,document.body)}
  </>;
}
