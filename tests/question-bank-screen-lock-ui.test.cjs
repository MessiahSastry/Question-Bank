"use strict";
const test=require("node:test"), assert=require("node:assert/strict"), fs=require("node:fs");
const {JSDOM}=require("jsdom");
const source=fs.readFileSync(require("node:path").join(__dirname,"../question-bank-screen-lock.js"),"utf8");
const tick=()=>new Promise(r=>setTimeout(r,10));
async function until(fn) { for(let i=0;i<100;i++){if(fn())return;await tick();}throw Error("UI timed out"); }
function page({registered=false,recent=true,cancel=false,receipt=null,external=false,exempt=false}={}) {
  const d=new JSDOM("<!doctype html><html><head></head><body><main>Question Bank</main></body></html>",{url:"https://messiahsastry.github.io/Question-Bank/bank.html",referrer:external?"https://example.org/":"https://messiahsastry.github.io/Question-Bank/questionbank-dashboard.html",runScripts:"outside-only",pretendToBeVisual:true});
  const w=d.window;Object.defineProperty(w,"isSecureContext",{value:true});
  w.PublicKeyCredential=function(){};
  const calls=[];
  const credential={toJSON:()=>({id:"credential",response:{}})};
  Object.defineProperty(w.navigator,"credentials",{value:{
    async create(){calls.push("create");if(cancel)throw Error("cancel");return credential;},
    async get(){calls.push("get");if(cancel)throw Error("cancel");return credential;}
  }});
  const c="AAAAAAAAAAAAAAAAAAAAAA";
  w.fetch=async(_url,opts)=>{
    const b=JSON.parse(opts.body);calls.push(b.action);
    let v;
    if(b.action==="status")v={registered,recentPassword:recent,screenLockExempt:exempt};
    else if(b.action==="session")v={valid:b.session==="signed"};
    else if(b.action==="register-start")v={nonce:"nonce",options:{challenge:c,user:{id:c}}};
    else if(b.action==="auth-start")v={nonce:"nonce",options:{challenge:c,allowCredentials:[]}};
    else v={session:"signed",expiresIn:3600000};
    return {ok:true,async json(){return v;}};
  };
  if(receipt)w.sessionStorage.setItem("sp-qb-screen-session-v1",JSON.stringify(receipt));
  const user={uid:"teacher",email:"teacher@stpatricksschool.com",async getIdToken(){return "test";},async reauthenticateWithCredential(){recent=true;}};
  w.firebase={auth:Object.assign(()=>({async signOut(){}}),{EmailAuthProvider:{credential:()=>({})}})};
  w.eval(source);return {d,w,user,calls};
}
test("first setup, returning prompt, cancelled lock, and same-tab navigation",async()=>{
  let p=page(), promise=p.w.QBScreenLock.ensure(p.user);
  await until(()=>!p.w.document.querySelector("#sp-qb-action")?.hidden);
  assert.ok(p.w.document.documentElement.classList.contains("sp-qb-pending"));
  p.w.document.querySelector("#sp-qb-action").click();assert.equal(await promise,true);
  assert.ok(p.calls.includes("create"));assert.ok(!p.w.document.documentElement.classList.contains("sp-qb-pending"));
  const receipt=JSON.parse(p.w.sessionStorage.getItem("sp-qb-screen-session-v1"));p.d.window.close();
  p=page({registered:true});promise=p.w.QBScreenLock.ensure(p.user);assert.equal(await promise,true);assert.ok(p.calls.includes("get"));p.d.window.close();
  p=page({registered:true,cancel:true});promise=p.w.QBScreenLock.ensure(p.user);
  await until(()=>!p.w.document.querySelector("#sp-qb-action")?.hidden);
  assert.ok(p.w.document.documentElement.classList.contains("sp-qb-pending"));p.w.QBScreenLock.clear();assert.equal(await promise,false);p.d.window.close();
  p=page({registered:true,receipt});promise=p.w.QBScreenLock.ensure(p.user);assert.equal(await promise,true);assert.ok(p.calls.includes("session"));assert.ok(!p.calls.includes("get"));p.d.window.close();
  p=page({registered:true,receipt,external:true});promise=p.w.QBScreenLock.ensure(p.user);assert.equal(await promise,true);assert.ok(p.calls.includes("get"));assert.ok(!p.calls.includes("session"));p.d.window.close();
});
test("an existing school login never asks for its password again",async()=>{
  const p=page({recent:false}),promise=p.w.QBScreenLock.ensure(p.user);
  await until(()=>!p.w.document.querySelector("#sp-qb-action")?.hidden);
  assert.equal(p.w.document.querySelector("#sp-qb-lock input[type=password]"),null);
  assert.match(p.w.document.querySelector("#sp-qb-action").textContent,/Set up screen lock/);
  p.w.document.querySelector("#sp-qb-action").click();assert.equal(await promise,true);p.d.window.close();
  const returning=page({registered:true,cancel:true,recent:false}), locked=returning.w.QBScreenLock.ensure(returning.user);
  await until(()=>!returning.w.document.querySelector("#sp-qb-action")?.hidden);
  assert.equal(returning.w.document.querySelector("#sp-qb-lock input[type=password]"),null);
  assert.match(returning.w.document.querySelector("#sp-qb-action").textContent,/Try screen lock/);
  returning.w.QBScreenLock.clear();assert.equal(await locked,false);returning.d.window.close();
});

test("server-exempt administrator opens without a device prompt; others remain locked",async()=>{
  let p=page({exempt:true});p.w.PublicKeyCredential=undefined;
  assert.equal(await p.w.QBScreenLock.ensure(p.user),true);
  assert.deepEqual(p.calls,["status"]);assert.ok(!p.w.document.documentElement.classList.contains("sp-qb-pending"));p.d.window.close();
  p=page({registered:true});p.w.PublicKeyCredential=undefined;
  const pending=p.w.QBScreenLock.ensure(p.user);
  await until(()=>p.w.document.querySelector("#sp-qb-lock-text")?.textContent.includes("unavailable"));
  assert.ok(p.w.document.documentElement.classList.contains("sp-qb-pending"));p.w.QBScreenLock.clear();assert.equal(await pending,false);p.d.window.close();
});
