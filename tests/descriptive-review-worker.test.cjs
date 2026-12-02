"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict");
test("ChatGPT stream must reach response.completed, including split CRLF boundaries", async () => {
  const { readResponseStream } = await import(
    "../descriptive-review-worker/chatgpt.mjs"
  );
  async function* stream(text) {
    for (let i = 0; i < text.length; i += 3)
      yield Buffer.from(text.slice(i, i + 3));
  }
  const completed =
    "data: " +
    JSON.stringify({
      type: "response.output_text.delta",
      delta: '{"ok":true}',
    }) +
    "\r\n\r\ndata: " +
    JSON.stringify({
      type: "response.completed",
      response: { usage: { input_tokens: 1 } },
    }) +
    "\r\n\r\n";
  const value = await readResponseStream(stream(completed));
  assert.equal(value.output, '{"ok":true}');
  await assert.rejects(
    () =>
      readResponseStream(
        stream(
          'data: {"type":"response.output_text.delta","delta":"partial"}\n\n',
        ),
      ),
    /before the review completed/,
  );
  await assert.rejects(
    () =>
      readResponseStream(
        stream(
          'data: {"type":"response.failed","response":{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}}\n\n',
        ),
      ),
    /usage_limit_exceeded/,
  );
});
test("ChatGPT registration uses PKCE, state, nonce and persistent host ID, without an API key", async () => {
  const { beginSignIn } = await import(
    "../descriptive-review-worker/chatgpt.mjs"
  );
  const p = beginSignIn(
      "urn:uuid:test-host",
      "http://127.0.0.1:14551/auth/callback",
    ),
    u = new URL(p.url);
  assert.equal(u.origin, "https://auth.openai.com");
  assert.equal(u.searchParams.get("client_id"), "dynamic_agent_client");
  assert.equal(u.searchParams.get("ext_agent_host_id"), "urn:uuid:test-host");
  assert.equal(u.searchParams.get("code_challenge_method"), "S256");
  assert(u.searchParams.get("scope").includes("chatgpt.tokens.use.direct"));
  assert(p.state && p.nonce && p.verifier);
  const returning = beginSignIn(
    "urn:uuid:test-host",
    "http://127.0.0.1:14551/auth/callback",
    {
      client_id: "oaiapp_existing",
      id_token: "test-hint",
      email: "owner@example.test",
    },
  );
  assert.equal(
    new URL(returning.url).searchParams.get("client_id"),
    "oaiapp_existing",
  );
  assert(!new URL(returning.url).searchParams.has("agent_name_hint"));
});
test("ChatGPT callback verifies signature, audience, nonce, identity and granted plan scope", async () => {
  const { beginSignIn, finishSignIn } = await import(
    "../descriptive-review-worker/chatgpt.mjs"
  );
  const josePath = require.resolve("jose", {
      paths: [
        require("node:path").join(__dirname, "../descriptive-review-worker"),
      ],
    }),
    { generateKeyPair, exportJWK, SignJWT } = await import(josePath);
  const { privateKey, publicKey } = await generateKeyPair("RS256"),
    jwk = await exportJWK(publicKey);
  jwk.kid = "test-key";
  jwk.alg = "RS256";
  const oldFetch = global.fetch;
  let pending,
    override = {},
    scopes = "openid email resource.invoke chatgpt.tokens.use.direct";
  global.fetch = async (url) => {
    url = String(url);
    if (url.endsWith("/.well-known/openid-configuration"))
      return Response.json({
        issuer: "https://auth.openai.com",
        jwks_uri: "https://auth.openai.com/test-jwks",
      });
    if (url.endsWith("/test-jwks")) return Response.json({ keys: [jwk] });
    if (url.endsWith("/oauth/token")) {
      const jwt = await new SignJWT({
        sub: "account-owner",
        email: "owner@example.test",
        nonce: pending.nonce,
        ...override,
      })
        .setProtectedHeader({ alg: "RS256", kid: "test-key" })
        .setIssuer("https://auth.openai.com")
        .setAudience(override.aud || "oaiapp_test")
        .setExpirationTime("5m")
        .sign(privateKey);
      return Response.json({
        id_token: jwt,
        access_token: "test-only-access",
        refresh_token: "test-only-refresh",
        expires_in: 3600,
        scope: scopes,
      });
    }
    throw Error("Unexpected network request.");
  };
  try {
    pending = beginSignIn(
      "urn:uuid:test",
      "http://127.0.0.1:14551/auth/callback",
    );
    let q = new URLSearchParams({
      state: pending.state,
      code: "test-code",
      client_id: "oaiapp_test",
    });
    const p = await finishSignIn(pending, q);
    assert.equal(p.subject, "account-owner");
    assert.equal(p.client_id, "oaiapp_test");
    await assert.rejects(
      () =>
        finishSignIn(
          pending,
          new URLSearchParams({ ...Object.fromEntries(q), state: "wrong" }),
        ),
      /did not match/,
    );
    override = { nonce: "wrong" };
    await assert.rejects(
      () => finishSignIn(pending, q),
      /identity could not be verified/,
    );
    override = { aud: "different-client" };
    await assert.rejects(() => finishSignIn(pending, q));
    override = {};
    scopes = "openid email";
    await assert.rejects(
      () => finishSignIn(pending, q),
      /did not grant ChatGPT plan usage/,
    );
  } finally {
    global.fetch = oldFetch;
  }
});
const mockPaperRender=async()=>({pageCount:2,pages:[1,2].map(page=>({page,width:1820,height:2573,png:"iVBORw0KGgo="}))});
function inventoryFor(rubric, extra={}) {
  return {printedPaperTotal:rubric.maxTotal,printedDescriptiveTotal:rubric.maxTotal,printedCount:null,separateMarks:0,exclusionEvidence:"",scopeEvidence:"All questions are written in the answer booklet.",coverageIncomplete:false,paperIssues:[],choiceGroups:rubric.choiceGroups,questions:rubric.questions.map(({number,maxMarks,choiceGroup})=>({number,maxMarks,choiceGroup,unreadable:false})),...extra};
}
function cachedRubric(rubric) {return {...rubric,printedDescriptiveTotal:rubric.maxTotal,inventory:inventoryFor(rubric)};}
test("direct visual teacher marking uses original images for grading and moderation; old cache is regenerated", async () => {
  const {reviewJob,REVIEW_METHODOLOGY}=await import("../descriptive-review-worker/review.mjs");
  const rubric={maxTotal:4,choiceGroups:[],questions:[{number:"1",question:"Explain A",maxMarks:4,choiceGroup:null,criteria:"Four points"}],paperReview:["Clear question"]};
  const initial={questions:[{number:"1",counted:true,aiMarks:2,pages:[1],reason:"Two points",evidence:"Visible work",mappingStatus:"numbered",matchBasis:"Visible numbered answer",needsVerification:true}]};
  const moderated={questions:[{number:"1",counted:true,aiMarks:3,pages:[1],reason:"Three valid points",evidence:"Visible work",mappingStatus:"numbered",matchBasis:"Visible numbered answer"}]};
  const outputs=[inventoryFor(rubric),rubric,initial,moderated], requests=[];
  const inference=async (token,model,instructions,content)=>{
    requests.push({model,instructions,content}); return {value:outputs.shift()};
  };
  const call=async (route,body,binary)=>{
    if(route.endsWith("/file")){assert(binary);return Buffer.from(body.paper?"%PDF-test":"original-image");}
    if(route.endsWith("/rubric")){assert.equal(body.rubricVersion,REVIEW_METHODOLOGY);return {rubric:body.rubric,rubricVersion:REVIEW_METHODOLOGY};}
    throw Error("Unexpected school request");
  };
  const job={id:"test",claim:"claim",context:{className:"7th Class",subject:"Mathematics",examName:"SA1"},paper:{rubric:{...rubric,maxTotal:99}},pages:[{type:"image/jpeg"}]};
  const args={job,call,accessToken:async()=>"token",model:"test-model",inference};
  const result=await reviewJob({...args,renderPaper:mockPaperRender});
  assert.equal(result.questions[0].aiMarks,3);
  assert.equal(result.questions[0].teacherMarks,null);
  assert.equal(result.rubricVersion,REVIEW_METHODOLOGY);
  assert.match(result.summary,/3 \/ 4/);
  assert.deepEqual(result.paperReview,["Clear question"]);
  assert.equal(requests.length,4);
  assert(requests.every(r=>r.model==="test-model"));
  assert.equal(requests[0].content.filter(x=>x.type==="input_image").length,2);
  assert(requests[0].content.some(x=>x.type==="input_text"&&x.text.includes("ORIGINAL QUESTION PAPER — page 2 of 2")));
  assert(requests[1].content.filter(x=>x.type==="input_image").length===2);
  assert(!requests.some(r=>r.content.some(x=>x.type==="input_file")));
  for(const request of requests.slice(2)){
    assert(request.content.some(x=>x.type==="input_image"));
    assert(request.content.some(x=>x.type==="input_text"&&x.text.includes("Original answer-script page 1")));
  }
  assert.match(requests[2].content[0].text,/DIRECTLY FROM THE ORIGINAL ANSWER IMAGES/);
  for(const subject of ["MATHEMATICS","PHYSICS","CHEMISTRY","BIOLOGY","ENGLISH","TELUGU","HINDI","SOCIAL STUDIES"])assert(requests[2].content[0].text.includes(subject));
  assert.equal(outputs.length,0);
  requests.length=0; outputs.push({questions:[{...initial.questions[0],aiMarks:4,needsVerification:false}]});
  job.paper.visualRubricV8={version:REVIEW_METHODOLOGY,rubric:cachedRubric(rubric)};
  const full=await reviewJob({...args,renderPaper:mockPaperRender});
  assert.equal(full.questions[0].aiMarks,4);
  assert.equal(requests.length,1,"Confident full-credit paper uses cached rubric and one visual grading call");
  assert(requests[0].content.some(x=>x.type==="input_image"));
  outputs.push({questions:[{...initial.questions[0],aiMarks:null}]},{questions:[{...moderated.questions[0],aiMarks:null,reason:"Image unreadable"}]});
  const provisional=await reviewJob({...args,renderPaper:mockPaperRender});
  assert.equal(provisional.questions[0].aiMarks,null);
  assert.match(provisional.summary,/Manual verification required/);
});
test("rubric recovery reopens original PDF and returns a provisional report rather than inventing marks", async () => {
  const {reviewJob,REVIEW_METHODOLOGY}=await import("../descriptive-review-worker/review.mjs");
  const base={maxTotal:4,choiceGroups:[],questions:[{number:"1",question:"Explain A",maxMarks:4,choiceGroup:null,criteria:"Four points"}],paperReview:[]};
  const bad={...base,maxTotal:10};
  const subset={...base,coverageIncomplete:true,printedDescriptiveTotal:10,paperIssues:["Q2 marks unreadable"]};
  const partialInventory=inventoryFor(base,{printedPaperTotal:10,printedDescriptiveTotal:10,coverageIncomplete:true,paperIssues:["Q2 marks unreadable"]});
  let outputs=[partialInventory,bad,subset,{questions:[{number:"1",counted:true,aiMarks:4,pages:[1],reason:"Four correct points",evidence:"Visible work",mappingStatus:"numbered",matchBasis:"Visible numbered answer"}]}],requests=[];
  const args={job:{id:"j",claim:"c",paper:{},pages:[{type:"image/jpeg"}]},call:async(route,b)=>route.endsWith("/file")?Buffer.from("mock"):({rubric:b.rubric,rubricVersion:b.rubricVersion}),accessToken:async()=>"t",model:"m",inference:async(a,b,c,d)=>{requests.push(d);return {value:outputs.shift()}}};
  const partial=await reviewJob({...args,renderPaper:mockPaperRender});
  assert.equal(requests.length,4);
  assert.equal(requests[2].filter(x=>x.type==="input_image").length,2);
  assert.match(partial.summary,/verified subset only/);
  assert.equal(partial.questions[0].aiMarks,4);
  requests=[];outputs=[bad,bad];
  const unavailable=await reviewJob({...args,renderPaper:mockPaperRender});
  assert.equal(unavailable.questions.length,0);
  assert.match(unavailable.summary,/not a zero score/);
  assert.equal(requests.length,2);
});
test("invalid OR selections are recovered visually or withheld in a provisional report", async () => {
  const {reviewJob,REVIEW_METHODOLOGY}=await import("../descriptive-review-worker/review.mjs");
  const rubric={maxTotal:6,choiceGroups:[{id:"or",requiredCount:1}],questions:[{number:"1",maxMarks:2,question:"A",criteria:"A",choiceGroup:null},{number:"2a",maxMarks:4,question:"B",criteria:"B",choiceGroup:"or"},{number:"2b",maxMarks:4,question:"C",criteria:"C",choiceGroup:"or"}],paperReview:[]};
  const record=(number,aiMarks,counted=true)=>({number,aiMarks,counted,pages:[1],reason:"Visible work",evidence:"Evidence",mappingStatus:"numbered",matchBasis:"Visible numbered answer"});
  const initial={questions:[record("1",2),record("2a",4),record("2b",3)]};
  let outputs=[initial,{questions:[record("2a",4,true),record("2b",3,false)]}], requests=[];
  const args={job:{id:"j",claim:"c",paper:{visualRubricV8:{version:REVIEW_METHODOLOGY,rubric:cachedRubric(rubric)}},pages:[{type:"image/jpeg"}]},call:async()=>Buffer.from("image"),accessToken:async()=>"t",model:"m",inference:async(a,b,c,d)=>{requests.push(d);return {value:outputs.shift()}}};
  const recovered=await reviewJob({...args,renderPaper:mockPaperRender});
  assert.equal(recovered.questions.filter(q=>q.counted).length,2);
  assert.match(recovered.summary,/6 \/ 6/);
  assert(requests[1].some(x=>x.type==="input_image"));
  outputs=[initial,{questions:[record("2a",4,true),record("2b",3,true)]}];
  const unresolved=await reviewJob({...args,renderPaper:mockPaperRender});
  assert.equal(unresolved.questions[0].aiMarks,2);
  assert(unresolved.questions.slice(1).every(q=>q.aiMarks===null));
  assert.equal(unresolved.questions.filter(q=>q.counted).length,2);
  assert.match(unresolved.summary,/Provisional subtotal: 2 \/ 6/);
  assert(unresolved.paperReview.some(s=>s.includes("Internal choice could not be verified")));
});
test("unnumbered and reordered graph answers are assessed by content; uncertain absence never becomes zero", async () => {
  const {reviewJob,REVIEW_METHODOLOGY}=await import("../descriptive-review-worker/review.mjs");
  const rubric={maxTotal:10,choiceGroups:[],questions:[{number:"1",maxMarks:2,question:"Define a variable",criteria:"Definition",choiceGroup:null},{number:"33a",maxMarks:8,question:"Graph x-y+1=0 and 3x+2y-12=0",criteria:"Graph and solution",choiceGroup:null}]};
  const numbered={number:"1",aiMarks:2,counted:true,pages:[3],reason:"Correct definition",evidence:"Definition",mappingStatus:"numbered",matchBasis:"Numbered definition on page 3"};
  const missed={number:"33a",aiMarks:0,counted:true,pages:[],reason:"Not located",evidence:"",mappingStatus:"unattempted",matchBasis:"No number found",allPagesChecked:true,unmatchedWorkChecked:false};
  const identified={...missed,aiMarks:7,pages:[1,2],reason:"Correct equations and graph; one error",mappingStatus:"content_matched",numberingIssue:"missing",matchBasis:"Both exact equations and intersection appear on pages 1 and 2"};
  let outputs=[{questions:[numbered,missed]},{questions:[numbered,identified]}],requests=[];
  const args={job:{id:"j",claim:"c",paper:{visualRubricV8:{version:REVIEW_METHODOLOGY,rubric:cachedRubric(rubric)}},pages:[{type:"image/jpeg"},{type:"image/jpeg"},{type:"image/jpeg"}]},call:async()=>Buffer.from("image"),accessToken:async()=>"t",model:"m",inference:async(a,b,c,d)=>{requests.push(d);return {value:outputs.shift()}}};
  const result=await reviewJob({...args,renderPaper:mockPaperRender});
  assert.equal(result.questions[1].aiMarks,7);
  assert.match(result.questions[1].reason,/No marks deducted for numbering alone/);
  assert.deepEqual(result.questions[1].pages,[1,2]);
  assert(requests[1].filter(x=>x.type==="input_image").length===3);
  assert.match(requests[1][0].text,/do not assume/i);
  outputs=[{questions:[numbered,missed]},{questions:[numbered,missed]}];
  const uncertain=await reviewJob({...args,renderPaper:mockPaperRender});
  assert.equal(uncertain.questions[1].aiMarks,null);
  assert.match(uncertain.summary,/Provisional subtotal: 2 \/ 10/);
  outputs=[{questions:[numbered,missed]},{questions:[numbered,{...missed,matchBasis:"All pages and unassigned work checked; no response matches",unmatchedWorkChecked:true}]}];
  const absent=await reviewJob({...args,renderPaper:mockPaperRender});
  assert.equal(absent.questions[1].aiMarks,0);
});
test("review-model selection never silently substitutes an unavailable model", async () => {
  const { chooseReviewModel } = await import("../descriptive-review-worker/review.mjs");
  const models = [{ id: "new-model" }, { id: "default-model" }];
  assert.equal(chooseReviewModel("new-model", models, "default-model"), "new-model");
  assert.equal(chooseReviewModel("", models, "default-model"), "default-model");
  assert.throws(() => chooseReviewModel("removed-model", models, "default-model"), /no longer available/);
});

test("full written paper inventory prevents silently dropping seven one-mark questions", async () => {
  const {reviewJob,REVIEW_METHODOLOGY}=await import("../descriptive-review-worker/review.mjs");
  const rows=Array.from({length:33},(_,i)=>({number:String(i+1),maxMarks:i<12?1:i<20?2:i<28?4:8,choiceGroup:null,question:"Written question "+(i+1),criteria:"Correct answer"}));
  const complete={maxTotal:100,choiceGroups:[],questions:rows,paperReview:[]};
  const omitted=new Set(["1","5","6","7","8","10","12"]);
  const shortened={...complete,maxTotal:93,questions:rows.filter(q=>!omitted.has(q.number))};
  const grade={questions:rows.map(q=>({number:q.number,counted:true,aiMarks:q.maxMarks,pages:[1],reason:"Correct visible answer",evidence:"Visible work",mappingStatus:"numbered",matchBasis:"Numbered answer"}))};
  const outputs=[inventoryFor(complete,{printedCount:33}),shortened,complete,grade], requests=[];
  let saved;
  const report=await reviewJob({renderPaper:mockPaperRender,job:{id:"j",claim:"c",paper:{visualRubricV3:{version:"visual-teacher-v3",rubric:shortened}},pages:[{type:"image/jpeg"}]},call:async(route,b)=>route.endsWith("/file")?Buffer.from("mock"): (saved=b.rubric,{rubric:saved,rubricVersion:REVIEW_METHODOLOGY}),accessToken:async()=>"t",model:"m",inference:async(a,b,c,d)=>{requests.push(d);return {value:outputs.shift()}}});
  assert.equal(saved.maxTotal,100);
  assert.equal(report.questions.length,33);
  assert.match(report.summary,/100 \/ 100/);
  assert(requests[0][0].text.includes("A one-mark or objective-format question is NOT automatically OMR"));
  assert.equal(requests.length,4);
});

function englishStructure(split=false) {
  const questions=[], choiceGroups=[];
  const parts={16:[1,1,1,1,1],21:[1,1],22:[1,1,1,1],23:[1,1],24:[1,1],25:[1,1],27:[1,1,1,1],28:[1,1,1,1],29:[1,1],30:[1,1],31:[1,1],32:[1,1],33:[1,1],34:[0.5,0.5,0.5,0.5]};
  const row=(number,maxMarks,choiceGroup=null)=>({number,maxMarks,choiceGroup,question:"Question "+number,criteria:"Verified item(s)"});
  for(let i=1;i<=34;i++){
    const marks=i<=5?2:i<=15?1:i<=17?5:[22,27,28].includes(i)?4:2;
    if(split&&parts[i])parts[i].forEach((m,j)=>questions.push(row(i+"("+String.fromCharCode(97+j)+")",m)));
    else questions.push(row(String(i),marks));
  }
  for(let i=35;i<=37;i++){
    choiceGroups.push({id:"or"+i,requiredCount:1});
    for(const alt of ["A","B"])questions.push(row(i+alt,10,"or"+i));
  }
  return {maxTotal:100,questions,choiceGroups,paperReview:[]};
}
test("English paper 37 main questions, 100 marks: grouped or split compulsory subparts and three OR pairs", async () => {
  const {reviewJob,REVIEW_METHODOLOGY}=await import("../descriptive-review-worker/review.mjs");
  for (const split of [false,true]) {
    const r=englishStructure(split);
    const inv=inventoryFor(r,{printedCount:37,printedCountBasis:"main"});
    const grade={questions:r.questions.map(q=>({number:q.number,counted:!q.choiceGroup||q.number.endsWith("A"),aiMarks:q.maxMarks,pages:[1],reason:"All items correct",evidence:"Visible answer",mappingStatus:"numbered",matchBasis:"Visible answer"}))};
    const outputs=[inv,r,grade]; let saved;
    const report=await reviewJob({renderPaper:mockPaperRender,job:{id:"j",claim:"c",paper:{},pages:[{type:"image/jpeg"}]},call:async(route,b)=>route.endsWith("/file")?Buffer.from("mock"): (saved=b.rubric,{rubric:saved,rubricVersion:REVIEW_METHODOLOGY}),accessToken:async()=>"",model:"m",inference:async()=>({value:outputs.shift()})});
    assert.equal(saved.maxTotal,100);
    assert.equal(saved.coverageIncomplete,false);
    assert.equal(report.questions.filter(q=>q.counted).reduce((n,q)=>n+q.aiMarks,0),100);
    assert.match(report.summary,/100 \/ 100/);
    assert.equal(outputs.length,0);
  }
});
test("count-only discrepancy persists in a provisional report instead of stopping", async () => {
  const {reviewJob,REVIEW_METHODOLOGY}=await import("../descriptive-review-worker/review.mjs");
  const r=englishStructure(false),inv=inventoryFor(r,{printedCount:38,printedCountBasis:"main"});
  const grade={questions:r.questions.map(q=>({number:q.number,counted:!q.choiceGroup||q.number.endsWith("A"),aiMarks:q.maxMarks,pages:[1],reason:"All items correct",evidence:"Visible answer",mappingStatus:"numbered",matchBasis:"Visible answer"}))};
  const outputs=[inv,inv,r,grade];let saved;
  const report=await reviewJob({renderPaper:mockPaperRender,job:{id:"j",claim:"c",paper:{},pages:[{type:"image/jpeg"}]},call:async(route,b)=>route.endsWith("/file")?Buffer.from("mock"): (saved=b.rubric,{rubric:saved,rubricVersion:REVIEW_METHODOLOGY}),accessToken:async()=>"",model:"m",inference:async()=>({value:outputs.shift()})});
  assert(saved.coverageIncomplete);
  assert(saved.paperIssues.some(x=>x.includes("38")&&x.includes("37")));
  assert.match(report.summary,/Provisional/);
  assert.equal(saved.maxTotal,100);
  assert.equal(outputs.length,0);
});

test("adaptive recovery retains independent questions across ambiguous choice rules", async () => {
  const {reviewJob,REVIEW_METHODOLOGY}=await import("../descriptive-review-worker/review.mjs");
  const row=(number,maxMarks,choiceGroup=null)=>({number,maxMarks,choiceGroup,question:"Question "+number,criteria:"Verified"});
  const q=row("Section I: 1",2), x=row("Section II: 1(a)",8,"choice"), y=row("Section II: 1(b)",8,"choice");
  const inv={printedPaperTotal:10,printedDescriptiveTotal:10,separateMarks:0,printedCount:null,scopeEvidence:"Answer in booklet",coverageIncomplete:false,paperIssues:[],questions:[q,x,y],choiceGroups:[{id:"choice",requiredCount:3}]};
  const subset={maxTotal:2,questions:[q],choiceGroups:[],coverageIncomplete:true,paperIssues:["Choice instructions unclear."]};
  const grade={questions:[{number:q.number,counted:true,aiMarks:2,pages:[1],reason:"Correct",evidence:"Visible",mappingStatus:"numbered",matchBasis:"Visible numbered answer"}]};
  let saved;const outputs=[inv,inv,subset,grade];
  const result=await reviewJob({renderPaper:mockPaperRender,job:{id:"j",claim:"c",paper:{},pages:[{type:"image/jpeg"}]},call:async(route,b)=>route.endsWith("/file")?Buffer.from("mock"):({rubric:saved=b.rubric,rubricVersion:REVIEW_METHODOLOGY}),accessToken:async()=>"",model:"m",inference:async()=>({value:outputs.shift()})});
  assert.equal(saved.maxTotal,2);assert.equal(saved.printedDescriptiveTotal,10);assert(saved.coverageIncomplete);
  assert.equal(result.questions[0].aiMarks,2);assert.match(result.summary,/Provisional/);
  assert(saved.paperIssues.some(s=>s.includes("excluded")));assert.equal(outputs.length,0);
});

test("visual paper evidence refuses omitted or reordered pages",async()=>{
 const {paperImageEvidence}=await import("../descriptive-review-worker/review.mjs");
 const valid=await mockPaperRender();
 assert.equal(paperImageEvidence(valid).filter(x=>x.type==="input_image").length,2);
 assert.throws(()=>paperImageEvidence({...valid,pages:valid.pages.slice(0,1)}),/coverage is incomplete/);
 assert.throws(()=>paperImageEvidence({...valid,pages:[...valid.pages].reverse()}),/Invalid rendered/);
});

test("senior examiner partial batches preserve accepted records and retry only unresolved IDs",async()=>{
 const {reviewJob,REVIEW_METHODOLOGY}=await import("../descriptive-review-worker/review.mjs");
 const rows=Array.from({length:12},(_,i)=>({number:String(i+1),maxMarks:2,choiceGroup:null,question:"Question "+(i+1),criteria:"Two marks"}));
 const rubric={maxTotal:24,choiceGroups:[],questions:rows,paperReview:[]};
 const initial=rows.map(q=>({number:q.number,counted:true,aiMarks:1,pages:[1],reason:"Initial valid partial credit",evidence:"Visible answer "+q.number,mappingStatus:"numbered",matchBasis:"Correct number and content"}));
 const verified=q=>({...q,aiMarks:2,reason:"Verified full credit"});
 const outputs=[{questions:initial},{questions:initial.slice(0,5).map(verified)},{questions:[verified(initial[5])]},{questions:initial.slice(6,11).map(verified)},{questions:[]}];
 const requests=[];
 const result=await reviewJob({job:{id:"j",claim:"c",paper:{visualRubricV8:{version:REVIEW_METHODOLOGY,rubric:cachedRubric(rubric)}},pages:[{type:"image/jpeg"}]},call:async()=>Buffer.from("image"),accessToken:async()=>"t",model:"m",inference:async(a,b,c,d)=>{requests.push(d);return {value:outputs.shift()}},renderPaper:mockPaperRender});
 assert.equal(result.questions.filter(q=>q.aiMarks===2).length,11);
 assert.equal(result.questions[11].aiMarks,1);
 assert.equal(result.questions[11].reviewPending,true);
 assert.match(result.summary,/Provisional subtotal: 23 \/ 24/);
 assert(requests[2][0].text.includes('exact target question IDs only: ["6"]'));
 assert(requests[4][0].text.includes('exact target question IDs only: ["12"]'));
 assert.equal(outputs.length,0);
});

test("valid but unresolved examiner records receive one targeted retry without rerunning resolved questions",async()=>{
 const {reviewJob,REVIEW_METHODOLOGY}=await import("../descriptive-review-worker/review.mjs");
 const rubric={maxTotal:8,choiceGroups:[],questions:["1","5"].map(number=>({number,maxMarks:4,choiceGroup:null,question:"Question "+number,criteria:"Four marks"}))};
 const resolved={number:"1",counted:true,aiMarks:4,pages:[1],reason:"Four correct points",evidence:"Visible answer",mappingStatus:"numbered",matchBasis:"Number and content match"};
 const missing={number:"5",counted:true,aiMarks:null,pages:[],reason:"Answer not located",evidence:"",mappingStatus:"uncertain",matchBasis:"Unnumbered continuation needs another look",needsVerification:true};
 const found={...resolved,number:"5",aiMarks:3,pages:[3],reason:"Three creditworthy points on the continuation",mappingStatus:"content_matched",numberingIssue:"missing",matchBasis:"Exact names and explanation match Q5 on page 3",needsVerification:false};
 const outputs=[{questions:[resolved,missing]},{questions:[resolved,missing]},{questions:[found]}],requests=[];
 const result=await reviewJob({job:{id:"j",claim:"c",paper:{visualRubricV8:{version:REVIEW_METHODOLOGY,rubric:cachedRubric(rubric)}},pages:Array(3).fill({type:"image/jpeg"})},call:async()=>Buffer.from("image"),accessToken:async()=>"t",model:"m",inference:async(a,b,c,d)=>{requests.push(d);return {value:outputs.shift()}},renderPaper:mockPaperRender});
 assert.equal(result.questions[0].aiMarks,4);
 assert.equal(result.questions[1].aiMarks,3);
 assert.deepEqual(result.questions[1].pages,[3]);
 assert.equal(requests.length,3);
 assert(requests[2][0].text.includes('exact target question IDs only: ["5"]'));
 assert.equal(requests[2].filter(x=>x.type==="input_image").length,3);
 assert.equal(outputs.length,0);
});

test("an examiner score still flagged for verification cannot become a completed mark",async()=>{
 const {reviewJob,REVIEW_METHODOLOGY}=await import("../descriptive-review-worker/review.mjs");
 const rubric={maxTotal:4,choiceGroups:[],questions:[{number:"1",maxMarks:4,choiceGroup:null,question:"Explain",criteria:"Four marks"}]};
 const uncertain={number:"1",counted:true,aiMarks:3,pages:[1],reason:"A doubtful factual claim remains",evidence:"Visible claim",mappingStatus:"numbered",matchBasis:"Number and content match",needsVerification:true};
 const outputs=Array.from({length:3},()=>({questions:[{...uncertain}]}));
 const result=await reviewJob({job:{id:"j",claim:"c",paper:{visualRubricV8:{version:REVIEW_METHODOLOGY,rubric:cachedRubric(rubric)}},pages:[{type:"image/jpeg"}]},call:async()=>Buffer.from("image"),accessToken:async()=>"t",model:"m",inference:async()=>({value:outputs.shift()}),renderPaper:mockPaperRender});
 assert.equal(result.questions[0].aiMarks,null);
 assert.match(result.questions[0].reason,/verification remains unresolved/i);
 assert.equal(outputs.length,0);
});

test("blocked cached criteria are rechecked individually before marking; verified paper structure is reused",async()=>{
 const {reviewJob,REVIEW_METHODOLOGY}=await import("../descriptive-review-worker/review.mjs");
 const rubric=cachedRubric({maxTotal:5,choiceGroups:[],questions:[{number:"4",maxMarks:4,choiceGroup:null,question:"Explain the passage",criteria:"Passage interpretation needs verification",requiresManual:true},{number:"16",maxMarks:1,choiceGroup:null,question:"Use the word in context",criteria:"One correct contextual sentence"}]});
 const repaired={...rubric.questions[0],requiresManual:false,criteria:"Two supported ideas, two marks each",verificationStatus:"verified",verificationEvidence:"The two supporting ideas are explicit in the passage on question-paper page 1",verificationPages:[1]};
 const record=(number,aiMarks)=>({number,counted:true,aiMarks,pages:[1],reason:"Correct supported response",evidence:"Visible response",mappingStatus:"numbered",matchBasis:"Number and content match"});
 const outputs=[{questions:[repaired]},{questions:[record("4",4),record("16",1)]}],requests=[];
 let paperReads=0,saved;
 const result=await reviewJob({job:{id:"j",claim:"c",paper:{visualRubricV8:{version:REVIEW_METHODOLOGY,rubric}},pages:[{type:"image/jpeg"}]},call:async(route,b)=>{if(route.endsWith("/file")){if(b.paper)paperReads++;return Buffer.from("image");}saved=b.rubric;return {rubric:saved,rubricVersion:REVIEW_METHODOLOGY};},accessToken:async()=>"t",model:"m",inference:async(a,b,c,d)=>{requests.push(d);return {value:outputs.shift()}},renderPaper:mockPaperRender});
 assert.equal(paperReads,1);
 assert.equal(requests.length,2);
 assert.equal(saved.maxTotal,5);
 assert.equal(saved.questions[0].requiresManual,false);
 assert.deepEqual(saved.inventory,rubric.inventory);
 assert.equal(result.questions[0].aiMarks,4);
 assert.equal(result.questions[1].aiMarks,1);
 assert.equal(outputs.length,0);
});

test("criteria repair cannot invent a new maximum or remove a textbook-reference blocker",async()=>{
 const {reviewJob,REVIEW_METHODOLOGY}=await import("../descriptive-review-worker/review.mjs");
 for(const repair of [{maxMarks:8,verificationStatus:"verified"},{maxMarks:4,verificationStatus:"reference_required"}]){
  const rubric=cachedRubric({maxTotal:4,choiceGroups:[],questions:[{number:"4",maxMarks:4,choiceGroup:null,question:"Name the textbook author",criteria:"The textbook reference is not supplied",requiresManual:true}]});
  const assessment={number:"4",counted:true,aiMarks:4,pages:[1],reason:"Student wrote an author and works",evidence:"Visible author name",mappingStatus:"numbered",matchBasis:"Number and content match",needsVerification:false};
  const outputs=[{questions:[{...rubric.questions[0],requiresManual:false,criteria:"One name",verificationEvidence:"Claim without the textbook",verificationPages:[1],...repair}]},{questions:[assessment]}];
  const result=await reviewJob({job:{id:"j",claim:"c",paper:{visualRubricV8:{version:REVIEW_METHODOLOGY,rubric}},pages:[{type:"image/jpeg"}]},call:async()=>Buffer.from("image"),accessToken:async()=>"t",model:"m",inference:async()=>({value:outputs.shift()}),renderPaper:mockPaperRender});
  assert.equal(result.questions[0].aiMarks,null);
  assert.match(result.questions[0].reason,/textbook reference is not supplied/);
  assert.match(result.questions[0].reason,/Student wrote an author and works/);
  assert.equal(outputs.length,0);
 }
});

test("v8 refreshes old textbook criteria and applies content-based marking in both visual stages",async()=>{
 const {reviewJob,REVIEW_METHODOLOGY}=await import("../descriptive-review-worker/review.mjs");
 assert.equal(REVIEW_METHODOLOGY,"visual-teacher-v8");
 const rubric={maxTotal:2,choiceGroups:[],questions:[{number:"1",maxMarks:2,choiceGroup:null,question:"Explain condensation",criteria:"Cooling changes a gas into a liquid; credit an equivalent correct explanation"}]};
 const answer={number:"1",counted:true,aiMarks:2,pages:[1],reason:"Correct process explained in the student's own words",evidence:"Water vapour loses heat and changes into tiny drops",mappingStatus:"content_matched",numberingIssue:"missing",matchBasis:"The answer describes the exact cooling and state change asked in Q1",needsVerification:false};
 const outputs=[inventoryFor(rubric),rubric,{questions:[answer]},{questions:[answer]}],requests=[];
 const result=await reviewJob({job:{id:"j",claim:"c",paper:{visualRubricV6:{version:"visual-teacher-v6",rubric:cachedRubric({...rubric,questions:[{...rubric.questions[0],criteria:"OLD_EXACT_TEXTBOOK_SENTENCE_REQUIRED",requiresManual:true}]})}},pages:[{type:"image/jpeg"}]},call:async(route,body)=>route.endsWith("/file")?Buffer.from("image"):({rubric:body.rubric,rubricVersion:body.rubricVersion}),accessToken:async()=>"t",model:"m",inference:async(a,b,c,d)=>{requests.push({instructions:c,content:d});return {value:outputs.shift()}},renderPaper:mockPaperRender});
 assert.equal(result.questions[0].aiMarks,2);
 assert.equal(result.rubricVersion,"visual-teacher-v8");
 assert.equal(requests.length,4,"An old methodology cannot retain strict cached textbook criteria");
 for(const request of requests){
  assert.match(request.instructions,/student's own words/);
  assert.match(request.instructions,/absence of a textbook copy or official answer key alone is not a reason to withhold marks/i);
  assert.match(request.instructions,/same topic is not automatically correct/);
  assert(request.content.some(item=>item.type==="input_image"));
  assert(!JSON.stringify(request.content).includes("OLD_EXACT_TEXTBOOK_SENTENCE_REQUIRED"));
 }
 assert.match(result.questions[0].reason,/No marks deducted for numbering alone/);
 assert.equal(outputs.length,0);
});

test("long correct answers lose no marks for sentence limits and old length criteria are refreshed",async()=>{
 const {reviewJob,REVIEW_METHODOLOGY}=await import("../descriptive-review-worker/review.mjs");
 const rubric={maxTotal:4,choiceGroups:[],questions:[{number:"1",maxMarks:4,choiceGroup:null,question:"Explain four ways to save water in not more than ten sentences",criteria:"One mark for each correct measure; accept additional correct explanations"}]};
 const answer={number:"1",counted:true,aiMarks:3.5,pages:[1],reason:"Four correct measures; half a mark deducted for writing fifteen sentences",evidence:"Correct measures with additional explanations",mappingStatus:"numbered",matchBasis:"The numbered answer addresses the four requested measures",needsVerification:false};
 const corrected={...answer,aiMarks:4,reason:"All four required measures are correct; additional explanation earns no penalty"};
 let outputs=[inventoryFor(rubric),rubric,{questions:[answer]},{questions:[corrected]}],requests=[];
 const args={job:{id:"j",claim:"c",paper:{visualRubricV7:{version:"visual-teacher-v7",rubric:cachedRubric({...rubric,questions:[{...rubric.questions[0],criteria:"OLD_SENTENCE_LIMIT_PENALTY: deduct half a mark above ten sentences"}]})}},pages:[{type:"image/jpeg"}]},call:async(route,body)=>route.endsWith("/file")?Buffer.from("image"):({rubric:body.rubric,rubricVersion:body.rubricVersion}),accessToken:async()=>"t",model:"m",inference:async(a,b,c,d)=>{requests.push({instructions:c,content:d});return {value:outputs.shift()}},renderPaper:mockPaperRender};
 const result=await reviewJob(args);
 assert.equal(result.questions[0].aiMarks,4);
 assert.equal(result.rubricVersion,"visual-teacher-v8");
 assert.equal(requests.length,4);
 for(const request of requests){
  assert.match(request.instructions,/Do not deduct marks for writing more/);
  assert.match(request.instructions,/printed or suggested word, sentence, line and page limits as guidance/);
  assert.match(request.instructions,/Every deduction must identify an actual factual or reasoning error or missing required content/);
  assert(!JSON.stringify(request.content).includes("OLD_SENTENCE_LIMIT_PENALTY"));
 }
 assert.equal(outputs.length,0);
 const wrong={...answer,aiMarks:3,reason:"One measure gives factually incorrect advice"};
 args.job.paper={visualRubricV8:{version:REVIEW_METHODOLOGY,rubric:cachedRubric(rubric)}};
 outputs=[{questions:[wrong]},{questions:[wrong]}];
 const partial=await reviewJob(args);
 assert.equal(partial.questions[0].aiMarks,3,"Removing length penalties does not inflate marks for incorrect content");
 assert.equal(outputs.length,0);
});
