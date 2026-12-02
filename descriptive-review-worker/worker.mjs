import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  beginSignIn,
  finishSignIn,
  refresh,
  revoke,
  models,
} from "./chatgpt.mjs";
import { reviewJob, chooseReviewModel, REVIEW_METHODOLOGY } from "./review.mjs";
const BASE =
  "https://asia-south1-stpatricks-questionbank.cloudfunctions.net/descriptiveReviewApi/api/v1/descriptive-reviews";
const PORT = Number(process.env.CAMPUS_REVIEW_PORT || 14551),
  ORIGIN = "http://127.0.0.1:" + PORT;
const DIR =
    process.env.CAMPUS_REVIEW_CONFIG_DIR ||
    path.join(os.homedir(), ".config", "campus-connect-review"),
  FILE = path.join(DIR, "credentials.json");
await fs.mkdir(DIR, { recursive: true, mode: 0o700 });
let cfg;
try {
  cfg = JSON.parse(await fs.readFile(FILE, "utf8"));
} catch (e) {
  if (e.code !== "ENOENT")
    throw Error(
      "The protected settings file cannot be read. Restore it before continuing.",
    );
  cfg = {
    hostId: "urn:uuid:" + crypto.randomUUID(),
    profiles: [],
    active: null,
    model: "",
    workerCredential: null,
  };
}
async function save() {
  const temp = FILE + "." + crypto.randomUUID() + ".tmp";
  await fs.writeFile(temp, JSON.stringify(cfg), { mode: 0o600 });
  await fs.rename(temp, FILE);
  await fs.chmod(FILE, 0o600);
}
await save();
const nonce = crypto.randomBytes(32).toString("base64url");
let pending = null,
  currentJob = null,
  lastMessage = "Connect your ChatGPT plan and enter the school pairing code.",
  catalog = [],
  busy = false,
  refreshPromise = null,
  catalogPromise = null,
  catalogUpdatedAt = 0,
  catalogPublishedAt = 0;
const active = () => cfg.profiles.find((p) => p.client_id === cfg.active);
async function token() {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    const p = active();
    if (!p) throw Error("Sign in to ChatGPT first.");
    const replacement = await refresh(p);
    if (replacement !== p) {
      cfg.profiles[cfg.profiles.indexOf(p)] = replacement;
      await save();
    }
    return replacement.access_token;
  })();
  try {
    return await refreshPromise;
  } finally {
    refreshPromise = null;
  }
}
async function call(route, body, binary = false) {
  if (!cfg.workerCredential)
    throw Error("Enter a pairing code from the Academic In-charge page first.");
  const r = await fetch(BASE + route, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + cfg.workerCredential,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(binary ? 120000 : 45000),
  });
  if (!r.ok) {
    let d = {};
    try {
      d = await r.json();
    } catch {}
    if (r.status === 401) {
      cfg.workerCredential = null;
      await save();
    }
    throw Error(
      d.error || "The school review service returned HTTP " + r.status,
    );
  }
  return binary ? r.arrayBuffer() : r.json();
}
async function updateCatalog() {
  if (catalogPromise) return catalogPromise;
  catalogPromise = (async () => {
    catalog = await models(await token());
    if (!catalog.length)
      throw Error("No models are available under this account’s authorised plan.");
    if (!catalog.some((m) => m.id === cfg.model)) {
      cfg.model = catalog[0].id;
      await save();
    }
    catalogUpdatedAt = Date.now();
    await publishCatalog();
  })();
  try { return await catalogPromise; }
  finally { catalogPromise = null; }
}
async function publishCatalog() {
  if (!cfg.workerCredential) return;
  await call("/worker/catalog", {
    models: catalog, defaultModel: cfg.model,
    ready: !!active() && catalog.length > 0,
    reviewMethodology: REVIEW_METHODOLOGY,
  });
  catalogPublishedAt = Date.now();
}
const escape = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
function page() {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Campus Connect Review Computer</title><style>body{font-family:system-ui;background:#f2f6fa;color:#17334d;margin:30px auto;padding:0 18px;max-width:780px}section{background:white;padding:23px;border-radius:14px;margin:20px 0;border:1px solid #dce6ef}h1{font-size:25px}button,input,select{font:inherit;padding:11px;border-radius:8px;border:1px solid #c5d5e5;margin:5px 4px 5px 0}button{cursor:pointer;background:#164d80;color:white}input{width:min(95%,560px)}p{line-height:1.55}small{color:#5a7186}#message{white-space:pre-wrap}a{color:#164d80}</style></head><body><h1>Campus Connect · Review Computer</h1><p>Academic In-charge’s personal review client. Teachers submit scripts and start reviews in Campus Connect; this computer processes the queue.</p><section><h2>ChatGPT plan</h2><p id="account"></p><label>Saved account <select id="profile"></select></label><div><button id="signin">Continue with ChatGPT</button><button id="add">Add another account</button><button id="signout">Sign out</button></div><label>Default review model <select id="model"></select></label><p><a href="https://chatgpt.com/settings/usage" target="_blank" rel="noopener">Manage ChatGPT usage</a></p></section><section><h2>School pairing</h2><p>On the Academic In-charge page, choose <strong>Connect Review Computer</strong>. Enter its one-time code here.</p><input id="code" autocomplete="off" placeholder="One-time school pairing code"><button id="pair">Pair this computer</button><p id="paired"></p></section><section><h2>Review status</h2><p id="message"></p><small>Keep this program running while reviewing. Your ChatGPT credentials stay in protected storage on this computer. This client uses your authorised ChatGPT allowance and has no API-key fallback.</small></section><script nonce="${nonce}">const token=${JSON.stringify(nonce)};async function api(route,body={}){const r=await fetch(route,{method:'POST',headers:{'Content-Type':'application/json','X-Local-Control':token},body:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw Error(d.error);return d;}async function state(){const r=await api('/state');document.getElementById('account').textContent=r.email?'Using ChatGPT plan · '+r.email:'ChatGPT is not connected.';document.getElementById('paired').textContent=r.paired?'School pairing active.':'School pairing not connected.';document.getElementById('message').textContent=r.message;for(const[id,rows,value]of[['profile',r.profiles,r.active],['model',r.models,r.model]]){const el=document.getElementById(id);el.replaceChildren();for(const row of rows)el.add(new Option(row.name,row.id));el.value=value||'';el.disabled=r.busy;}}async function run(fn){try{await fn();await state();}catch(e){document.getElementById('message').textContent=e.message;}}document.getElementById('signin').onclick=()=>run(async()=>{const d=await api('/signin');location.assign(d.url);});document.getElementById('add').onclick=()=>run(async()=>{const d=await api('/signin',{newAccount:true});location.assign(d.url);});document.getElementById('profile').onchange=e=>run(()=>api('/select',{id:e.target.value}));document.getElementById('model').onchange=e=>run(()=>api('/model',{id:e.target.value}));document.getElementById('signout').onclick=()=>run(()=>api('/signout'));document.getElementById('pair').onclick=()=>run(async()=>{await api('/pair',{code:document.getElementById('code').value.trim()});document.getElementById('code').value='';});state().catch(e=>document.getElementById('message').textContent=e.message);setInterval(()=>state().catch(()=>{}),5000);</script></body></html>`;
}
async function body(req) {
  let s = "";
  for await (const b of req) {
    s += b;
    if (s.length > 8192) throw Error("Request too large.");
  }
  return JSON.parse(s || "{}");
}
const server = http.createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader(
    "Content-Security-Policy",
    `default-src 'self'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`,
  );
  if (req.headers.host !== "127.0.0.1:" + PORT) {
    res.writeHead(403);
    res.end("Local connections only.");
    return;
  }
  const url = new URL(req.url, ORIGIN);
  function json(data, status = 200) {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(data));
  }
  try {
    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(page());
      return;
    }
    if (req.method === "GET" && url.pathname === "/auth/callback") {
      const attempt = pending;
      pending = null;
      const p = await finishSignIn(attempt, url.searchParams),
        i = cfg.profiles.findIndex(
          (x) => x.client_id === p.client_id && x.subject === p.subject,
        );
      if (i < 0) cfg.profiles.push(p);
      else cfg.profiles[i] = p;
      cfg.active = p.client_id;
      await save();
      await updateCatalog();
      lastMessage =
        "ChatGPT plan connected. Pair with the Academic In-charge page to receive reviews.";
      res.writeHead(303, { Location: "/" });
      res.end();
      return;
    }
    if (
      req.method !== "POST" ||
      req.headers.origin !== ORIGIN ||
      req.headers["x-local-control"] !== nonce
    ) {
      res.writeHead(403);
      res.end("Request not authorised.");
      return;
    }
    const data = await body(req);
    if (url.pathname === "/state") {
      json({
        email: active()?.email,
        profiles: cfg.profiles.map((p) => ({
          id: p.client_id,
          name: (p.email || "ChatGPT account") + " · " + p.client_id.slice(-6),
        })),
        active: cfg.active,
        model: cfg.model,
        models: catalog,
        paired: !!cfg.workerCredential,
        busy,
        message: lastMessage,
      });
      return;
    }
    if (busy)
      throw Error(
        "A review is running. Wait until it finishes before changing accounts or settings.",
      );
    if (url.pathname === "/signin") {
      pending = beginSignIn(
        cfg.hostId,
        ORIGIN + "/auth/callback",
        data.newAccount ? null : active(),
      );
      json({ url: pending.url });
      return;
    }
    if (url.pathname === "/select") {
      if (!cfg.profiles.some((p) => p.client_id === data.id))
        throw Error("Unknown saved account.");
      cfg.active = data.id;
      catalog = [];
      catalogUpdatedAt = 0;
      await save();
      await updateCatalog();
      json({ ok: true });
      return;
    }
    if (url.pathname === "/model") {
      if (!catalog.some((m) => m.id === data.id))
        throw Error("Choose a model available to this ChatGPT account.");
      cfg.model = data.id;
      await save();
      await publishCatalog();
      json({ ok: true });
      return;
    }
    if (url.pathname === "/signout") {
      const p = active();
      let warning = "";
      if (p) {
        try {
          await revoke(p);
        } catch (e) {
          warning = e.message;
        }
        cfg.profiles = cfg.profiles.filter((x) => x.client_id !== p.client_id);
      }
      cfg.active = null;
      cfg.model = "";
      catalog = [];
      await save();
      await publishCatalog();
      lastMessage = warning || "Signed out. Reviews are paused.";
      json({ ok: true });
      return;
    }
    if (url.pathname === "/pair") {
      if (!active()) throw Error("Connect your ChatGPT plan first.");
      if (
        typeof data.code !== "string" ||
        !/^[A-Za-z0-9_-]{40,60}$/.test(data.code)
      )
        throw Error("Enter the one-time pairing code.");
      const r = await fetch(BASE + "/pair/complete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: data.code }),
          signal: AbortSignal.timeout(30000),
        }),
        d = await r.json();
      if (!r.ok) throw Error(d.error || "School pairing failed.");
      cfg.workerCredential = d.credential;
      await save();
      await publishCatalog();
      lastMessage =
        "Connected. Start Review and Analyse from the Academic In-charge queue.";
      json({ ok: true });
      return;
    }
    json({ error: "Not found" }, 404);
  } catch (e) {
    lastMessage = e.message;
    if (url.pathname === "/auth/callback") {
      res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        "<p>" +
          escape(e.message) +
          '</p><a href="/">Return to the review computer</a>',
      );
    } else json({ error: e.message }, 400);
  }
});
server.listen(PORT, "127.0.0.1", () =>
  console.log(
    "Campus Connect review computer: " +
      ORIGIN +
      "\nCorrection methodology: " + REVIEW_METHODOLOGY +
      "\nReference search: official online sources" +
      "\nReport format: student-friendly feedback" +
      "\nOpen this local address to connect your ChatGPT plan.",
  ),
);
if (active())
  updateCatalog().catch((e) => {
    lastMessage = e.message;
  });
async function tick() {
  if (busy || !active() || !cfg.workerCredential) return;
  busy = true;
  let heartbeat;
  try {
    await token();
    if (!cfg.model || Date.now() - catalogUpdatedAt > 60000) await updateCatalog();
    else if (Date.now() - catalogPublishedAt > 60000) await publishCatalog();
    const { job } = await call("/worker/poll", {});
    if (!job) {
      lastMessage =
        "Connected · Waiting for a teacher or the Academic In-charge to start a review.";
      return;
    }
    currentJob = job;
    await updateCatalog();
    const reviewModel = chooseReviewModel(job.requestedModel, catalog, cfg.model);
    lastMessage =
      "Reviewing " + job.context.studentName + " · " + job.context.subject;
    heartbeat = setInterval(
      () =>
        call("/worker/jobs/" + job.id + "/heartbeat", {
          claim: job.claim,
        }).catch(() => {}),
      20000,
    );
    const report = await reviewJob({
      job,
      call,
      accessToken: token,
      model: reviewModel,
      referenceCacheDir: path.join(DIR,"textbook-cache"),
      progress: (message) => {
        lastMessage = job.context.studentName + " · " + message;
      },
    });
    await call("/worker/jobs/" + job.id + "/complete", {
      claim: job.claim,
      report,
      model: reviewModel,
    });
    lastMessage = "Review completed. The PDF is available in Campus Connect.";
  } catch (e) {
    lastMessage = e.message;
    if (currentJob)
      try {
        await call("/worker/jobs/" + currentJob.id + "/fail", {
          claim: currentJob.claim,
          message: e.message.slice(0, 500),
        });
      } catch {}
  } finally {
    clearInterval(heartbeat);
    currentJob = null;
    busy = false;
  }
}
setInterval(tick, 5000);
