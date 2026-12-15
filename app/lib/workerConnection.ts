import { personalIdentityHeaders } from "./personalIdentity";
import type { PersonalAgentConfig } from "./personalAgentConfig";
const secretKey = "design-lab-worker-encryption-key";
export type WorkerStatus = { paired:boolean; online:boolean; chromeReady:boolean; aiState:string; busy:boolean; synced:boolean };
export async function workerRequest(path:string, method="GET", body?:unknown) {
  const response = await fetch("/api/workers/"+path, {method, cache:"no-store", headers:{"content-type":"application/json",...personalIdentityHeaders()}, ...(body===undefined?{}:{body:JSON.stringify(body)})});
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "连接服务暂不可用");
  return data;
}
function hex(bytes:Uint8Array) { return Array.from(bytes, n=>n.toString(16).padStart(2,"0")).join(""); }
async function scopedSecretKey(){const status=await workerRequest("status");return secretKey+":"+status.ownerId;}
export async function syncWorkerConfig(config:PersonalAgentConfig|null, secret?:string) {
  const status=await workerRequest("status");
  const scoped=secretKey+":"+status.ownerId;
  secret=secret||localStorage.getItem(scoped)||undefined;
  if (!secret) {
    if(status.paired) throw new Error("此浏览器没有设备同步密钥，请在原浏览器修改配置，或解除绑定后重新连接");
    return false;
  }
  const key=await crypto.subtle.importKey("raw", Uint8Array.from(secret.match(/../g)!, x=>parseInt(x,16)), "AES-GCM",false,["encrypt"]);
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const ciphertext=await crypto.subtle.encrypt({name:"AES-GCM",iv},key,new TextEncoder().encode(JSON.stringify(config)));
  await workerRequest("config","POST",{cipher:hex(iv)+":"+hex(new Uint8Array(ciphertext)),version:crypto.randomUUID()});
  return true;
}
export async function createConnectionCode(config:PersonalAgentConfig|null) {
  const {code}=await workerRequest("pair","POST",{});
  const secret=hex(crypto.getRandomValues(new Uint8Array(32)));
  await syncWorkerConfig(config,secret);
  localStorage.setItem(await scopedSecretKey(),secret);
  return JSON.stringify({url:location.origin,code,secret});
}
export async function disconnectWorker() {
  const key=await scopedSecretKey();
  await workerRequest("status","DELETE");
  localStorage.removeItem(key);
}
