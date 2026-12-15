#!/usr/bin/env node
import { spawn, execFile } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, rmSync, existsSync, openSync, closeSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { chromium } from "playwright-core";

const root=dirname(dirname(fileURLToPath(import.meta.url)));
const stateDir=join(homedir(),"Library","Application Support","Design Lab Collector");
mkdirSync(stateDir,{recursive:true,mode:0o700});
const statePath=join(stateDir,"connection.json");
const lockPath=join(stateDir,"running.lock");
const chromePath="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const cdpUrl="http://127.0.0.1:9233";
const profile=join(stateDir,"Chrome");
let dialogProcess=null;
function dialog(script,args=[]){
  return new Promise((resolve,reject)=>{
    dialogProcess=execFile("/usr/bin/osascript",["-e",script,...args],{encoding:"utf8"},(error,stdout)=>{dialogProcess=null;if(error)reject(error);else resolve(stdout.trim());});
  });
}
async function message(text){try{await dialog('on run argv\n display dialog (item 1 of argv) buttons {"好"} default button "好" with title "设计调研采集助手"\nend run',[text]);}catch{}}
function ask(){return dialog('on run argv\n text returned of (display dialog "请在看板的服务配置中生成并复制连接信息，然后粘贴到这里。" default answer "" with hidden answer buttons {"取消","连接"} default button "连接" cancel button "取消" with title "设计调研采集助手")\nend run');}
const menuBar=process.argv.includes("--menu-bar");
const report=(state,extra={})=>{if(menuBar)console.log(JSON.stringify({state,...extra}));};
let chrome,worker,locked=false,commands=null;

function cleanup(){dialogProcess?.kill();commands?.close();worker?.kill();chrome?.kill();if(locked)rmSync(lockPath,{force:true});}
process.on("SIGTERM",()=>{cleanup();process.exit(0);});
process.on("SIGINT",()=>{cleanup();process.exit(0);});
try {
  try {const fd=openSync(lockPath,"wx",0o600);writeFileSync(fd,String(process.pid));closeSync(fd);locked=true;}
  catch {let active=false;try{process.kill(Number(readFileSync(lockPath,"utf8")),0);active=true;}catch{}if(active)throw new Error("采集助手已经在运行。请先停止原来的助手。");rmSync(lockPath,{force:true});const fd=openSync(lockPath,"wx",0o600);writeFileSync(fd,String(process.pid));closeSync(fd);locked=true;}
  let state=null;
  try{state=JSON.parse(readFileSync(statePath,"utf8"));}catch{}
  if(state){
    let choice="启动";
    if(!menuBar)choice=await dialog('button returned of (display dialog "已保存设备连接。是否启动采集服务？" buttons {"取消","重新绑定","启动"} default button "启动" cancel button "取消" with title "设计调研采集助手")');
    if(choice==="重新绑定")state=null;
    else {const result=await fetch(state.url+"/api/workers/heartbeat",{method:"POST",signal:AbortSignal.timeout(5000),headers:{"content-type":"application/json","x-worker-owner":state.ownerId,"x-worker-token":state.pairToken},body:JSON.stringify({workerId:state.workerId,chromeReady:false,aiState:"unconfigured",busy:false})}).catch(()=>null);if(result?.status===401){state=null;await message("绑定已失效，请在看板重新生成连接信息。");}}
  }
  if(!state){
    report("pairing");
    let info;try{info=JSON.parse(await ask());}catch{throw new Error("连接信息格式无效或已取消。");}
    const url=new URL(info.url);
    if(url.origin!==info.url || (url.protocol!=="https:"&&!["localhost","127.0.0.1"].includes(url.hostname))|| !/^[a-f0-9]{64}$/.test(info.code)|| !/^[a-f0-9]{64}$/.test(info.secret))throw new Error("连接信息格式不正确");
    const workerId=randomUUID();
    const response=await fetch(url.origin+"/api/workers/connect",{method:"POST",redirect:"error",signal:AbortSignal.timeout(12000),headers:{"content-type":"application/json"},body:JSON.stringify({code:info.code,workerId})});
    if(!response.ok)throw new Error("连接失败，连接信息可能已过期，请重新生成。");
    const pair=await response.json();
    state={url:url.origin,workerId,ownerId:pair.ownerId,pairToken:pair.pairToken,secret:info.secret};
    writeFileSync(statePath,JSON.stringify(state),{mode:0o600});
  }
  report("starting",{dashboard:state.url});
  if(!existsSync(chromePath))throw new Error("未找到 Google Chrome，请先安装 Chrome。");
  mkdirSync(profile,{recursive:true,mode:0o700});
  if(await fetch(cdpUrl+"/json/version",{signal:AbortSignal.timeout(1000)}).then(r=>r.ok).catch(()=>false))throw new Error("采集浏览器端口已占用，请关闭之前的采集助手后重试。");
  chrome=spawn(chromePath,["--remote-debugging-address=127.0.0.1","--remote-debugging-port=9233","--user-data-dir="+profile,"--no-first-run","--no-default-browser-check","about:blank"],{stdio:"ignore"});
  const log=openSync(join(stateDir,"collector.log"),"a",0o600);
  worker=spawn(process.execPath,[join(root,"scripts","playwright-research-worker.mjs")],{cwd:root,env:{...process.env,DASHBOARD_URL:state.url,WORKER_ID:state.workerId,WORKER_OWNER_ID:state.ownerId,WORKER_PAIR_TOKEN:state.pairToken,WORKER_SYNC_SECRET:state.secret,CHROME_CDP_URL:cdpUrl,AGENT_ENABLED:"true",AGENT_API_BASE:"",AGENT_API_KEY:"",AGENT_MODEL:""},stdio:["ignore",log,log]});
  closeSync(log);
  for(const child of [chrome,worker])child.on("error",error=>{report("error",{message:"采集服务启动失败"});cleanup();process.exit(1);});
  if(menuBar){
    report("running",{dashboard:state.url});
    commands=createInterface({input:process.stdin});
    commands.on("line",async line=>{
      if(line!=="browser")return;
      let browser;
      try{
        browser=await chromium.connectOverCDP(cdpUrl,{timeout:5000});
        const context=browser.contexts()[0];
        if(!context)throw new Error("采集浏览器未就绪");
        const page=context.pages()[0]||await context.newPage();
        await page.bringToFront();
      }catch{await message("采集浏览器尚未就绪，请稍后重试。");}
      finally{await browser?.close().catch(()=>{});}
    });
    // Closing the menu app's input pipe stops the children, even if its UI crashes.
    await Promise.race([new Promise(r=>commands.on("close",r)),new Promise(r=>worker.on("exit",(code)=>{report("error",{message:"采集服务已停止，请重新启动"});process.exitCode=code||1;r();})),new Promise(r=>chrome.on("exit",()=>{report("error",{message:"采集浏览器已关闭"});process.exitCode=1;r();}))]);
  }else{
    const ui=spawn("/usr/bin/osascript",["-e",'display dialog "采集助手正在运行。请返回看板查看连接状态，并在专用 Chrome 中登录所需平台。关闭此窗口将停止采集服务。" buttons {"停止采集助手"} default button "停止采集助手" with title "设计调研采集助手"'],{stdio:"ignore"});
    await Promise.race([new Promise(r=>ui.on("exit",r)),new Promise(r=>worker.on("exit",()=>{ui.kill();message("采集服务已停止，请重新打开助手；详细诊断见本机日志。");r();}))]);
  }
} catch(error){report("error",{message:error.message});await message(error.message);process.exitCode=1;}
finally {cleanup();}
