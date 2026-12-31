"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), crypto = require("node:crypto"), fs = require("node:fs"), path = require("node:path");
const express = require("express"), multer = require("multer"), { JSDOM, VirtualConsole } = require("jsdom");
const createRouter = require("../descriptive-review/question-papers.cjs");
const Q = require("../question-paper-client.js");
const ADMIN = "messiah.sastry@stpatricksschool.com", PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC", "base64");
const context = { year: "2026-27", classId: "c6", sectionId: "a", examId: "fa3", subject: "Biology" };

function harness() {
  const data = new Map([
    ["years/2026-27", { name: "2026-27" }], ["years/2026-27/classes/c6", { name: "6th Class" }],
    ["years/2026-27/classes/c7", { name: "7th Class" }], ["years/2026-27/classes/c6/sections/a", { name: "A" }],
    ["years/2026-27/classes/c6/sections/b", { name: "B" }],
    ["years/2026-27/exams/classGroups/class-6-9/fa3", { name: "FA3", subjects: [{ name: "Biology" }, { name: "English 1" }, { name: "English 2" }] }],
    ["years/2026-27/exams/classGroups/class-6-9/hidden", { name: "Hidden Exam", subjects: ["Biology"] }],
    ["years/2026-27/classes/c6/examOverrides/hidden", { hidden: true }],
    ["years/2026-27/classes/c6/sections/b/examOverrides/fa3", { subjects: [{ name: "Math 1" }, { name: "Math 2" }] }],
  ]);
  const objects = new Map(), accounts = { teacher: { uid: "t1", email: "teacher@stpatricksschool.com", name: "Teacher One" }, teacher2: { uid: "t2", email: "another@stpatricksschool.com" }, admin: { uid: "admin", email: ADMIN }, otherAdmin: { uid: "other", email: "fouziya@stpatricksschool.com" }, outsider: { uid: "out", email: "out@example.com" } };
  const snap = key => ({ id: key.split("/").at(-1), exists: data.has(key), data: () => data.get(key), ref: ref(key) });
  function ref(key) { return { id: key.split("/").at(-1), collection: name => collection(key + "/" + name), get: async () => snap(key), set: async value => { data.set(key, value); }, delete: async () => { data.delete(key); } }; }
  function collection(key) { return { doc: id => ref(key + "/" + id), get: async () => ({ docs: [...data.keys()].filter(k => k.startsWith(key + "/") && !k.slice(key.length + 1).includes("/")).map(snap) }) }; }
  let chain = Promise.resolve();
  const db = { collection, runTransaction(fn) { const task = chain.then(() => fn({ get: r => r.get(), set: (r, value) => r.set(value) })); chain = task.catch(() => {}); return task; } };
  let saveCount = 0, failAt = Infinity;
  const admin = { auth: () => ({ verifyIdToken: async token => { if (!accounts[token]) throw Error("bad token"); return accounts[token]; }, getUser: async uid => Object.values(accounts).find(a => a.uid === uid) }), storage: () => ({ bucket: () => ({ file: key => ({ save: async (bytes, metadata) => { saveCount++; objects.set(key, { bytes, metadata }); if (saveCount === failAt) throw Error("storage failed"); }, download: async () => [objects.get(key).bytes], delete: async () => { objects.delete(key); } }) }) }) };
  const app = express(); app.use(express.json()); app.use(createRouter({ express, multer, admin, db, encryptionSecret: "private-test-key-only" }));
  return { app, data, objects, accounts, failOnNextSecondSave: () => { failAt = saveCount + 2; } };
}
async function server(t) {
  const h = harness(), listening = h.app.listen(0, "127.0.0.1"); await new Promise(resolve => listening.once("listening", resolve));
  t.after(() => new Promise(resolve => listening.close(resolve)));
  h.request = (pathname, token = "admin", init = {}) => fetch("http://127.0.0.1:" + listening.address().port + pathname, { ...init, headers: { ...(token ? { Authorization: "Bearer " + token } : {}), ...init.headers } });
  return h;
}
async function upload(h, c = context, { token = "teacher", requestId = crypto.randomUUID(), pages = [PNG], names = [], rawBody = false } = {}) {
  const form = new FormData(); form.append("context", JSON.stringify(c)); form.append("requestId", requestId);
  pages.forEach((bytes, i) => form.append("pages", new Blob([bytes], { type: "image/png" }), names[i] || "page.png"));
  if (!rawBody) return h.request("/submissions", token, { method: "POST", body: form });
  const request = new Request("http://unused", { method: "POST", body: form });
  const body = Buffer.from(await request.arrayBuffer());
  const app = express(); app.use(express.raw({ type: () => true }));
  app.use((req, res, next) => { req.rawBody = req.body; next(); }); app.use(h.app);
  const listener = app.listen(0, "127.0.0.1"); await new Promise(resolve => listener.once("listening", resolve));
  try { return await fetch("http://127.0.0.1:" + listener.address().port + "/submissions", { method: "POST", headers: { "Content-Type": request.headers.get("Content-Type"), Authorization: "Bearer " + token }, body }); }
  finally { await new Promise(resolve => listener.close(resolve)); }
}

test("teachers can open their own uploads; only the exact admin can list all uploads", async t => {
  const h = await server(t), response = await upload(h);
  assert.equal(response.status, 201); const receipt = await response.json(); assert.equal(receipt.pageCount, 1); assert.equal(receipt.maxMarks, null);
  for (const token of ["teacher2", "otherAdmin"]) for (const url of ["/submissions", "/submissions/" + receipt.id, "/submissions/" + receipt.id + "/pages/0"]) assert.equal((await h.request(url, token)).status, 403, token + " " + url);
  assert.equal((await h.request('/submissions','teacher')).status,403);
  assert.equal((await h.request('/submissions/'+receipt.id,'teacher')).status,200);
  assert.equal((await h.request('/submissions/'+receipt.id+'/pages/0','teacher')).status,200);
  const own = await (await h.request('/my-submissions','teacher')).json(); assert.equal(own.submissions.length,1);
  const other = await (await h.request('/my-submissions','teacher2')).json(); assert.equal(other.submissions.length,0);
  const list = await (await h.request("/submissions?year=2026-27&classId=c6&examId=fa3&subject=Biology")).json();
  assert.equal(list.submissions.length, 1); assert.equal(list.submissions[0].context.examName, "FA3"); assert.equal(list.submissions[0].pageCount, 1);
  assert.ok(!JSON.stringify(list).includes("question-paper-uploads/v1"));
  const image = await h.request("/submissions/" + receipt.id + "/pages/0"); assert.equal(image.headers.get("content-type"), "image/png"); assert.match(image.headers.get("cache-control"), /no-store/); assert.deepEqual(Buffer.from(await image.arrayBuffer()), PNG);
  assert.equal((await h.request("/submissions/" + receipt.id + "/pages/-1")).status, 404);
});
test("stored records and images expose no plain question-paper content or download tokens", async t => {
  const h = await server(t); assert.equal((await upload(h)).status, 201);
  const stored = [...h.data].filter(([key]) => key.startsWith("campusQuestionPaperUploadsV1/")); assert.equal(stored.length, 1);
  assert.deepEqual(Object.keys(stored[0][1]), ["sealed"]); assert.ok(!JSON.stringify(stored[0][1]).includes("Biology"));
  const object = [...h.objects.values()][0]; assert.notDeepEqual(object.bytes, PNG); assert.equal(object.metadata.metadata.contentType, "application/octet-stream"); assert.ok(!JSON.stringify(object.metadata).includes("firebaseStorageDownloadTokens"));
});
test("authentication, saved exam overrides, exact subjects and image-only validation are enforced", async t => {
  const h = await server(t);
  assert.equal((await h.request("/catalog", null)).status, 401); assert.equal((await h.request("/catalog", "outsider")).status, 403);
  h.accounts.teacher.disabled = true; assert.equal((await h.request("/catalog", "teacher")).status, 403); h.accounts.teacher.disabled = false;
  const data = await (await h.request("/catalog?year=2026-27&className=6th+Class&sectionId=b", "teacher")).json();
  assert.deepEqual(data.exams.map(e => e.id), ["fa3"]); assert.deepEqual(data.exams[0].subjects, ["Math 1", "Math 2"]);
  for (const c of [{ ...context, examId: "unknown" }, { ...context, subject: "English" }, { ...context, sectionId: "b", subject: "Biology" }, { ...context, classId: "unknown" }]) assert.equal((await upload(h, c)).status, 400);
  assert.equal((await upload(h, context, { pages: [Buffer.from("%PDF-1.7 paper")], names: ["fake.png"] })).status, 400);
  assert.equal(h.objects.size, 0);
});
test("a retry is idempotent; the same request cannot be reused for changed images", async t => {
  const h = await server(t), requestId = crypto.randomUUID();
  const first = await (await upload(h, context, { requestId })).json();
  const retry = await upload(h, context, { requestId }); assert.equal(retry.status, 200); assert.equal((await retry.json()).id, first.id); assert.equal(h.objects.size, 1);
  assert.equal((await upload(h, { ...context, subject: "English 1" }, { requestId })).status, 409);
  assert.equal((await upload(h, context, { requestId, token: "teacher2" })).status, 409);
});
test("Max Marks survive saving, listing, opening and retries without duplicating the paper", async t => {
  const h = await server(t), requestId = crypto.randomUUID(), c = { ...context, maxMarks: 20 };
  const first = await upload(h, c, { requestId }); assert.equal(first.status, 201);
  const receipt = await first.json(); assert.equal(receipt.maxMarks, 20);
  const list = await (await h.request('/submissions')).json(); assert.equal(list.submissions[0].maxMarks, 20);
  const saved = await (await h.request('/submissions/' + receipt.id)).json(); assert.equal(saved.maxMarks, 20);
  const retry = await upload(h, c, { requestId }); assert.equal(retry.status, 200); assert.equal((await retry.json()).maxMarks, 20);
  assert.equal((await upload(h, { ...c, maxMarks: 40 }, { requestId })).status, 409);
  assert.equal(h.objects.size, 1);
});
test("invalid Max Marks are rejected before any image is stored", async t => {
  const h = await server(t);
  for (const maxMarks of [0, -1, 1.5, 'abc', 'Infinity', ' ', true, [], {}]) {
    const response = await upload(h, { ...context, maxMarks }); assert.equal(response.status, 400, JSON.stringify(maxMarks));
    assert.match((await response.json()).error, /Max Marks/);
  }
  assert.equal(h.objects.size, 0);
});
async function append(h, id, {token='teacher',revision=1,operationId=crypto.randomUUID(),pages=[PNG]}={}) {
  const form=new FormData(); form.append('revision',revision); form.append('operationId',operationId);
  pages.forEach((bytes,i)=>form.append('pages',new Blob([bytes],{type:'image/png'}),'added_'+i+'.png'));
  return h.request('/submissions/'+id+'/pages',token,{method:'POST',body:form});
}
const remove = (h,id,body,token='teacher',whole=false) => h.request('/submissions/'+id+(whole?'':'/pages'),token,{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
test("owned uploads support appending and both delete modes with revision and retry checks", async t => {
  const h=await server(t), first=Buffer.concat([PNG,Buffer.from('first')]), second=Buffer.concat([PNG,Buffer.from('second')]), third=Buffer.concat([PNG,Buffer.from('third')]);
  const created=await (await upload(h,{...context,maxMarks:20},{pages:[first,second]})).json(), id=created.id, operationId=crypto.randomUUID();
  const added=await append(h,id,{operationId,pages:[third]}); assert.equal(added.status,200);
  const addedReceipt=await added.json(); assert.equal(addedReceipt.pageCount,3); assert.equal(addedReceipt.revision,2); assert.equal(addedReceipt.maxMarks,20);
  assert.equal((await append(h,id,{operationId,pages:[third]})).status,200); assert.equal(h.objects.size,3);
  assert.equal((await append(h,id,{operationId,pages:[first]})).status,409);
  assert.equal((await append(h,id)).status,409); assert.equal(h.objects.size,3);
  assert.equal((await h.request('/submissions/'+id+'/pages/0?revision=1','teacher')).status,409);
  const imageOperation=crypto.randomUUID(), body={revision:2,operationId:imageOperation,pages:[1]};
  const removed=await remove(h,id,body); assert.equal(removed.status,200); const remaining=await removed.json();
  assert.equal(remaining.revision,3); assert.equal(remaining.pageCount,2); assert.equal(remaining.maxMarks,20); assert.equal(h.objects.size,2);
  const last=await h.request('/submissions/'+id+'/pages/1?revision=3','teacher'); assert.deepEqual(Buffer.from(await last.arrayBuffer()),third);
  assert.equal((await remove(h,id,body)).status,200); assert.equal(h.objects.size,2);
  assert.equal((await remove(h,id,{revision:2,operationId:crypto.randomUUID(),pages:[0]})).status,409);
  const deleteBody={revision:3,operationId:crypto.randomUUID()};
  const deleted=await remove(h,id,deleteBody,'teacher',true); assert.equal(deleted.status,200); assert.equal((await deleted.json()).deleted,true); assert.equal(h.objects.size,0);
  assert.equal((await remove(h,id,deleteBody,'teacher',true)).status,200);
  assert.equal((await h.request('/submissions/'+id,'teacher')).status,404);
  assert.equal((await (await h.request('/my-submissions','teacher')).json()).submissions.length,0);
  assert.equal((await (await h.request('/submissions')).json()).submissions.length,0);
});
test("teachers cannot read, append to or delete another teacher's paper", async t => {
  const h=await server(t), created=await (await upload(h)).json(), id=created.id;
  const second=await (await upload(h,context,{token:'teacher2'})).json();
  const own=await (await h.request('/my-submissions','teacher2')).json(); assert.deepEqual(own.submissions.map(r=>r.id),[second.id]);
  for(const token of ['teacher2','otherAdmin']) {
    assert.equal((await append(h,id,{token})).status,403);
    assert.equal((await remove(h,id,{revision:1,operationId:crypto.randomUUID(),pages:[0]},token)).status,403);
    assert.equal((await remove(h,id,{revision:1,operationId:crypto.randomUUID()},token,true)).status,403);
  }
  assert.equal(h.objects.size,2);
  assert.equal((await remove(h,id,{revision:1,operationId:crypto.randomUUID()},'admin',true)).status,200);
});
test("saved image limits, selection validation and last-image deletion are enforced", async t => {
  const h=await server(t), created=await (await upload(h,context,{pages:Array(30).fill(PNG)})).json(), id=created.id;
  assert.equal((await append(h,id)).status,400); assert.equal(h.objects.size,30);
  for(const pages of [[],[-1],[0,0],[1.5],['0'],null]) assert.equal((await remove(h,id,{revision:1,operationId:crypto.randomUUID(),pages})).status,400);
  assert.equal((await remove(h,id,{revision:1,operationId:crypto.randomUUID(),pages:[30]})).status,409);
  const removed=await remove(h,id,{revision:1,operationId:crypto.randomUUID(),pages:Array.from({length:30},(_,i)=>i)});
  assert.equal(removed.status,200); const result=await removed.json(); assert.equal(result.deleted,true); assert.equal(result.pageCount,0); assert.equal(h.objects.size,0);
});
test("partial storage failures are cleaned up, and Firebase raw multipart bodies work", async t => {
  const h = await server(t); h.failOnNextSecondSave();
  assert.equal((await upload(h, context, { pages: [PNG, PNG] })).status, 500); assert.equal(h.objects.size, 0);
  assert.equal([...h.data.keys()].filter(key => key.startsWith("campusQuestionPaperUploadsV1/")).length, 0);
  const response = await upload(h, context, { rawBody: true }); assert.equal(response.status, 201);
});
test("admin filters keep classes, exams and English 1/2 separate", async t => {
  const h = await server(t);
  await upload(h, { ...context, subject: "English 1" }); await upload(h, { ...context, subject: "English 2" });
  const list = async query => (await (await h.request("/submissions?" + query)).json()).submissions;
  assert.equal((await list("subject=English+1")).length, 1); assert.equal((await list("subject=English+2"))[0].context.subject, "English 2");
  assert.equal((await list("classId=c7")).length, 0); assert.equal((await list("examId=other")).length, 0); assert.equal((await list("sectionId=b")).length, 0);
});

function modelFixture() {
  const model = { class: "6th Class", classId: "c6", year: "2026-27", examId: "fa3", examName: "FA3", maxMarks: 12, time: 45, subjects: [{ subject: "Biology", sections: [{ label: "Section A", type: "all", mcqType: "MCQ (Single)", numQuestions: 4, marksPerQuestion: 1, sourceQuestionNumbers: "1-4" }, { label: "Section B", type: "any", mcqType: "Descriptive", numQuestions: 3, attemptAny: 2, marksPerQuestion: 2 }, { label: "Section C", type: "internal", mcqType: "Descriptive", numPairs: 1, marksPerQuestion: 4 }] }] };
  return { model, paper: { id: "qp_fixture", context: { ...context, className: "6th Class", examName: "FA3" }, pageCount: 4 } };
}
test("Dot prompts preserve source selection, numbering, internal choice and counted marks", () => {
  const { model, paper } = modelFixture(), prompt = Q.buildPrompt(model, [paper]);
  assert.match(prompt, /Q1–Q4/); assert.match(prompt, /Q5–Q7/); assert.match(prompt, /final Q8;/); assert.match(prompt, /Maximum marks: 12/); assert.match(prompt, /source question numbers: 1-4/); assert.match(prompt, /editable Word document/);
  assert.throws(() => Q.buildPrompt({ ...model, maxMarks: 99 }, [paper]), /totals 12/);
  assert.throws(() => Q.buildPrompt(model, [{ ...paper, context: { ...paper.context, subject: "English 1" } }]), /matching uploaded paper/);
  assert.throws(() => Q.buildPrompt(model, [{ ...paper, context: { ...paper.context, examId: "other" } }]), /matching uploaded paper/);
  model.subjects[0].sections[0].sourceQuestionNumbers = "5-2"; assert.throws(() => Q.buildPrompt(model, [paper]), /ascending/);
});
test("ZIP packets contain valid ordered, UTF-8-named files", async () => {
  const entries = [{ name: "01_Biology/page_001.png", blob: new Blob([PNG]) }, { name: "తెలుగు.txt", blob: new Blob(["Question paper"]) }];
  const bytes = Buffer.from(await (await Q.zip(entries)).arrayBuffer());
  let offset = 0;
  for (const entry of entries) {
    assert.equal(bytes.readUInt32LE(offset), 0x04034b50); assert.equal(bytes.readUInt16LE(offset + 6), 0x800);
    const size = bytes.readUInt32LE(offset + 18), n = bytes.readUInt16LE(offset + 26); assert.equal(bytes.subarray(offset + 30, offset + 30 + n).toString(), entry.name);
    assert.deepEqual(bytes.subarray(offset + 30 + n, offset + 30 + n + size), Buffer.from(await entry.blob.arrayBuffer())); offset += 30 + n + size;
  }
  assert.equal(bytes.readUInt32LE(offset), 0x02014b50); assert.equal(bytes.readUInt32LE(bytes.length - 22), 0x06054b50); assert.equal(bytes.readUInt16LE(bytes.length - 12), 2);
});

async function builder(t, email = ADMIN) {
  const file = name => fs.readFileSync(path.join(__dirname, "..", name), "utf8"), virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => { if (!error.message.includes('navigation')) throw error; });
  const dom = new JSDOM(file("exam-builder.html"), { runScripts: "outside-only", virtualConsole, url: "https://messiahsastry.github.io/Question-Bank/exam-builder.html" });
  t.after(() => dom.window.close()); const w = dom.window, calls = [];
  w.console.log = () => {}; w.localStorage.setItem("sp_selectedYear", "2026-27");
  w.firebase = { initializeApp() {}, auth: () => ({ onAuthStateChanged(callback) { w.setTimeout(() => callback({ uid: email === ADMIN ? "admin" : "t1", email, getIdToken: async () => "token" }), 0); } }), firestore: () => ({ collection() { return this; }, where() { return this; }, get: async () => ({ forEach() {} }) }) };
  w.MutationObserver = w.MutationObserver;
  w.fetch = async url => {
    calls.push(url); const u = new URL(url); let result;
    if (u.pathname.endsWith("/submissions")) result = { submissions: [{ id: "qp_fixture", context: { ...context, className: "6th Class", sectionName: "A", examName: "FA3" }, pageCount: 4, teacherName: "Teacher One", createdAt: 1234 }] };
    else if (!u.searchParams.get("year")) result = { years: [{ id: "2026-27", name: "2026-27" }] };
    else result = { year: "2026-27", classId: "c6", className: "6th Class", classes: [{ id: "c6", name: "6th Class" }], sections: [{ id: "a", name: "A" }], exams: [{ id: "fa3", name: "FA3", subjects: ["Biology", "English 1", "English 2"] }] };
    return { ok: true, json: async () => result };
  };
  // Evaluate in one script scope so classic-script lexical declarations match a browser.
  const inline = [...dom.window.document.querySelectorAll("script:not([src])")].map(s => s.textContent).join("\n");
  // Builder tests start after the separate screen-lock gate.
  w.QBScreenLock = { ensure: async () => true, clear() {} };
  w.eval(file("question-paper-client.js") + "\n" + file("question-paper-builder.js") + "\n" + inline);
  await new Promise(resolve => setTimeout(resolve, 30));
  return { w, calls };
}
test("actual builder exposes uploaded sources only to admin and renders matching image counts", async t => {
  const { w } = await builder(t), d = w.document;
  const set = (id, value) => { const element = d.getElementById(id); element.dataset.value = value; element.dispatchEvent(new w.Event("change", { bubbles: true })); };
  assert.match(d.getElementById("exam-source-dropdown").textContent, /Uploaded Paper Images/);
  set("class-dropdown", "6th Class"); d.getElementById("exam-name-input").value = "FA3"; set("exam-source-dropdown", "Uploaded Paper Images");
  await new Promise(resolve => setTimeout(resolve, 30));
  const checkbox = d.querySelector('#subjects-multiselect input[value="Biology"]'); checkbox.click();
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.match(d.getElementById("qp-builder-papers").textContent, /Biology — 4 images/); assert.equal(d.querySelectorAll(".subject-block").length, 1);
  d.querySelector(".num-questions-input").value = "4"; d.querySelector(".marks-per-question-input").value = "1"; d.getElementById("max-marks-input").value = "4"; d.querySelector(".qp-source-numbers").value = "1-4";
  d.getElementById("qp-builder-prepare").click(); assert.equal(d.getElementById("qp-builder-handoff").hidden, false); assert.match(d.getElementById("qp-builder-prompt").value, /source question numbers: 1-4/);
  assert.equal(w.QuestionPaperBuilder.validateForBuild(), true);
  d.querySelector(".num-questions-input").value = "5"; assert.throws(() => w.QuestionPaperBuilder.validateForBuild(), /totals 5/);
  assert.equal(d.getElementById("global-paste-wrap").style.display, "block");
  d.querySelector('.num-questions-input').value = '4';
  // The returned plain text follows the existing allocator without shuffling.
  d.getElementById('global-paste-area').value = '1. First question A) One B) Two C) Three D) Four\n2. Second question\n3. Third question\n4. Fourth question';
  d.getElementById('exam-setup-form').dispatchEvent(new w.Event('submit', {bubbles:true, cancelable:true}));
  await new Promise(resolve => setTimeout(resolve, 20));
  const saved = JSON.parse(w.sessionStorage.getItem('examPaper'));
  assert.equal(saved.subjects[0].sections[0].questions.length, 4);
  assert.match(saved.subjects[0].sections[0].questions[0].text, /First question/);
  assert.deepEqual(Array.from(saved.subjects[0].sections[0].questions[0].options), ['One','Two','Three','Four']);
  assert.match(saved.subjects[0].sections[0].questions[3].text, /Fourth question/);
});
test("teacher builder has no uploaded source and makes no private listing requests", async t => {
  const { w, calls } = await builder(t, "teacher@stpatricksschool.com"); assert.doesNotMatch(w.document.getElementById("exam-source-dropdown").textContent, /Uploaded Paper Images/);
  assert.equal(w.document.getElementById("qp-builder-panel").hidden, true); assert.equal(calls.length, 0);
});

