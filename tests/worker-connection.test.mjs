import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {build} from "esbuild";
import {createDecipheriv} from "node:crypto";

const sqlite=new DatabaseSync(":memory:");
const DB={
  prepare(sql){
    let args=[];
    return {bind(...values){args=values;return this;},async first(){return sqlite.prepare(sql).get(...args)||null;},async all(){return {results:sqlite.prepare(sql).all(...args)};},async run(){return {meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}};}};
  },
  async batch(statements){sqlite.exec("BEGIN");try{const results=[];for(const s of statements)results.push(await s.run());sqlite.exec("COMMIT");return results;}catch(e){sqlite.exec("ROLLBACK");throw e;}}
};
globalThis.__testEnv={DB,DESIGN_LAB_LOCAL_AUTH:"true"};
const entry=`
export * as pair from "./app/api/workers/pair/route.ts";
export * as connect from "./app/api/workers/connect/route.ts";
export * as config from "./app/api/workers/config/route.ts";
export * as heartbeat from "./app/api/workers/heartbeat/route.ts";
export * as status from "./app/api/workers/status/route.ts";
export * as claim from "./app/api/research/tasks/claim/route.ts";
export * as tasks from "./app/api/research/tasks/route.ts";
export {taskAccess} from "./app/api/research/taskAccess.ts";
export {createConnectionCode,syncWorkerConfig} from "./app/lib/workerConnection.ts";
`;
const bundle=await build({stdin:{contents:entry,resolveDir:process.cwd()},bundle:true,platform:"node",format:"esm",write:false,plugins:[{name:"test-platform",setup(b){b.onResolve({filter:/^(cloudflare:workers|next\/headers|next\/navigation)$/},args=>({path:args.path,namespace:"mock"}));b.onLoad({filter:/.*/,namespace:"mock"},args=>({contents:args.path==="cloudflare:workers"?"export const env=globalThis.__testEnv":args.path==="next/headers"?"export const headers=async()=>new Headers()":"export const redirect=()=>{throw Error('redirect')}"}));}}]});
const r=await import("data:text/javascript;base64,"+Buffer.from(bundle.outputFiles[0].text).toString("base64"));
const A="device:aaaaaaaa",B="device:bbbbbbbb";
const req=(path,method="GET",body,owner=A,extra={})=>new Request("http://localhost:3000/api/"+path,{method,headers:{"content-type":"application/json","x-design-lab-device-id":owner,...extra},...(body===undefined?{}:{body:JSON.stringify(body)})});

test("pairing, encrypted configuration, heartbeat, owner isolation, claim and revocation",async()=>{
  // Browser code runs against the real route handlers, with ephemeral test storage.
  const cache=new Map([["design-lab-device-id",A]]);
  globalThis.window={localStorage:{getItem:k=>cache.get(k)||null,setItem:(k,v)=>cache.set(k,v),removeItem:k=>cache.delete(k)}};
  globalThis.localStorage=window.localStorage;globalThis.document={cookie:""};globalThis.location={origin:"http://localhost:3000"};
  const originalFetch=globalThis.fetch;
  globalThis.fetch=async(path,init)=>{const name=path.split("/").at(-1);return r[name][init.method](new Request(new URL(path,location.origin),init));};
  try {
    const fake={apiBase:"https://example.test/v1",model:"fake-model",apiKey:"fake-secret"};
    const info=JSON.parse(await r.createConnectionCode(fake));
    const connection=await r.connect.POST(req("workers/connect","POST",{code:info.code,workerId:"worker-aaaaaaaa"}));
    assert.equal(connection.status,200);
    const {ownerId,pairToken}=await connection.json();assert.equal(ownerId,A);
    assert.equal((await r.connect.POST(req("workers/connect","POST",{code:info.code,workerId:"worker-bbbbbbbb"}))).status,401);
    const workerHeaders={"x-worker-owner":ownerId,"x-worker-token":pairToken};
    const beat=(ackVersion=null,aiState="unconfigured")=>r.heartbeat.POST(req("workers/heartbeat","POST",{workerId:"worker-aaaaaaaa",chromeReady:true,aiState,ackVersion,busy:false},A,workerHeaders));
    const first=await (await beat()).json();
    assert.ok(first.config_cipher);assert.ok(!first.config_cipher.includes(fake.apiKey));
    const [iv,cipher]=first.config_cipher.split(":");const buffer=Buffer.from(cipher,"hex");
    const decipher=createDecipheriv("aes-256-gcm",Buffer.from(info.secret,"hex"),Buffer.from(iv,"hex"));decipher.setAuthTag(buffer.subarray(-16));
    assert.deepEqual(JSON.parse(Buffer.concat([decipher.update(buffer.subarray(0,-16)),decipher.final()]).toString()),fake);
    assert.equal((await (await r.status.GET(req("workers/status","GET",undefined,B))).json()).paired,false);
    await beat(first.config_version,"ready");
    const status=await (await r.status.GET(req("workers/status"))).json();assert.equal(status.online,true);assert.equal(status.synced,true);
    const taskA=await (await r.tasks.POST(req("research/tasks","POST",{project:{researchKeywords:["test"]}},A))).json();
    const taskB=await (await r.tasks.POST(req("research/tasks","POST",{project:{researchKeywords:["test"]}},B))).json();
    for(const id of [taskA.id,taskB.id])sqlite.prepare("UPDATE research_tasks SET activity=? WHERE id=?").run('{"executionRequested":true}',id);
    assert.equal(await r.taskAccess(req("research/tasks/x","GET",undefined,B),taskA.id),false);
    assert.equal(await r.taskAccess(req("research/tasks/x","GET",undefined,A,workerHeaders),taskB.id),false);
    const claim=await r.claim.POST(req("research/tasks/claim","POST",{workerId:"worker-aaaaaaaa",ownerId,pairToken}));
    assert.equal(claim.status,200);assert.equal((await claim.json()).task.id,taskA.id);
    await r.syncWorkerConfig(null);
    const cleared=await (await beat(first.config_version,"ready")).json();assert.notEqual(cleared.config_version,first.config_version);
    assert.equal((await r.claim.POST(req("research/tasks/claim","POST",{workerId:"worker-aaaaaaaa",ownerId,pairToken}))).status,204);
    await r.status.DELETE(req("workers/status","DELETE"));
    assert.equal((await beat()).status,401);
    assert.equal(await r.taskAccess(req("research/tasks/x","GET",undefined,A,workerHeaders),taskA.id),false);
    assert.equal(sqlite.prepare("SELECT status FROM research_tasks WHERE id=?").get(taskA.id).status,"failed");
    assert.equal(sqlite.prepare("SELECT status FROM research_tasks WHERE id=?").get(taskB.id).status,"queued");
  }finally{globalThis.fetch=originalFetch;}
});

test("rejects remote unverified device identity and expired pairing code",async()=>{
  const remote=new Request("https://example.test/api/workers/status",{headers:{"x-design-lab-device-id":A}});
  assert.equal((await r.status.GET(remote)).status,401);
  const code=await (await r.pair.POST(req("workers/pair","POST",{},B))).json();
  sqlite.prepare("UPDATE worker_connect_codes SET expires_at=?").run(Date.now()-1000);
  assert.equal((await r.connect.POST(req("workers/connect","POST",{code:code.code,workerId:"worker-bbbbbbbb"}))).status,401);
});
