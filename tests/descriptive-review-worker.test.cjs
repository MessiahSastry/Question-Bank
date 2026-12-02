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
function mappingFor(q,extra={}) {return {number:q.number,pages:q.pages,mappingStatus:q.mappingStatus,numberingIssue:q.numberingIssue||"none",matchBasis:q.matchBasis,evidence:q.evidence,allPagesChecked:q.allPagesChecked??true,unmatchedWorkChecked:q.unmatchedWorkChecked??true,conflictsWith:[],...extra};}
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
  job.paper.visualRubricV9={version:REVIEW_METHODOLOGY,rubric:cachedRubric(rubric)};
  const full=await reviewJob({...args,renderPaper:mockPaperRender});
  assert.equal(full.questions[0].aiMarks,4);
  assert.equal(requests.length,1,"Confident full-credit paper uses cached rubric and one visual grading call");
  assert(requests[0].content.some(x=>x.type==="input_image"));
  outputs.push({questions:[{...initial.questions[0],aiMarks:null}]},{questions:[{...moderated.questions[0],aiMarks:null,reason:"Image unreadable"}]});
  const provisional=await reviewJob({...args,renderPaper:mockPaperRender});
  assert.equal(provisional.questions[0].aiMarks,null);
  assert.match(provisional.summary,/Verification pending/);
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
  const args={job:{id:"j",claim:"c",paper:{visualRubricV9:{version:REVIEW_METHODOLOGY,rubric:cachedRubric(rubric)}},pages:[{type:"image/jpeg"}]},call:async()=>Buffer.from("image"),accessToken:async()=>"t",model:"m",inference:async(a,b,c,d)=>{requests.push(d);return {value:outputs.shift()}}};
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
  let outputs=[{questions:[numbered,missed]},{mappings:[mappingFor(identified)]},{questions:[identified]}],requests=[];
  const args={job:{id:"j",claim:"c",paper:{visualRubricV9:{version:REVIEW_METHODOLOGY,rubric:cachedRubric(rubric)}},pages:[{type:"image/jpeg"},{type:"image/jpeg"},{type:"image/jpeg"}]},call:async()=>Buffer.from("image"),accessToken:async()=>"t",model:"m",inference:async(a,b,c,d)=>{requests.push(d);return {value:outputs.shift()}}};
  const result=await reviewJob({...args,renderPaper:mockPaperRender});
  assert.equal(result.questions[1].aiMarks,7);
  assert.match(result.questions[1].reason,/No marks deducted for numbering alone/);
  assert.deepEqual(result.questions[1].pages,[1,2]);
  assert(requests[1].filter(x=>x.type==="input_image").length===5,"Location search sees the original paper and every answer image");
  assert(requests[2].filter(x=>x.type==="input_image").length===3);
  assert.match(requests[1][0].text,/do not assume/i);
  outputs=[{questions:[numbered,missed]},{mappings:[mappingFor(missed,{mappingStatus:"uncertain",allPagesChecked:true,unmatchedWorkChecked:true})]},{questions:[missed]},{questions:[missed]}];
  const uncertain=await reviewJob({...args,renderPaper:mockPaperRender});
  assert.equal(uncertain.questions[1].aiMarks,null);
  assert.match(uncertain.summary,/Provisional subtotal: 2 \/ 10/);
  const confirmedAbsent={...missed,matchBasis:"All pages and unassigned work checked; no response matches",unmatchedWorkChecked:true};
  outputs=[{questions:[numbered,missed]},{mappings:[mappingFor(confirmedAbsent)]},{questions:[confirmedAbsent]}];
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
 const result=await reviewJob({job:{id:"j",claim:"c",paper:{visualRubricV9:{version:REVIEW_METHODOLOGY,rubric:cachedRubric(rubric)}},pages:[{type:"image/jpeg"}]},call:async()=>Buffer.from("image"),accessToken:async()=>"t",model:"m",inference:async(a,b,c,d)=>{requests.push(d);return {value:outputs.shift()}},renderPaper:mockPaperRender});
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
 const outputs=[{questions:[resolved,missing]},{mappings:[mappingFor(missing)]},{questions:[missing]},{questions:[found]}],requests=[];
 const result=await reviewJob({job:{id:"j",claim:"c",paper:{visualRubricV9:{version:REVIEW_METHODOLOGY,rubric:cachedRubric(rubric)}},pages:Array(3).fill({type:"image/jpeg"})},call:async()=>Buffer.from("image"),accessToken:async()=>"t",model:"m",inference:async(a,b,c,d)=>{requests.push(d);return {value:outputs.shift()}},renderPaper:mockPaperRender});
 assert.equal(result.questions[0].aiMarks,4);
 assert.equal(result.questions[1].aiMarks,3);
 assert.deepEqual(result.questions[1].pages,[3]);
 assert.equal(requests.length,4);
 assert(requests[3][0].text.includes('exact target question IDs only: ["5"]'));
 assert.equal(requests[3].filter(x=>x.type==="input_image").length,3);
 assert.equal(outputs.length,0);
});

test("an examiner score still flagged for verification cannot become a completed mark",async()=>{
 const {reviewJob,REVIEW_METHODOLOGY}=await import("../descriptive-review-worker/review.mjs");
 const rubric={maxTotal:4,choiceGroups:[],questions:[{number:"1",maxMarks:4,choiceGroup:null,question:"Explain",criteria:"Four marks"}]};
 const uncertain={number:"1",counted:true,aiMarks:3,pages:[1],reason:"A doubtful factual claim remains",evidence:"Visible claim",mappingStatus:"numbered",matchBasis:"Number and content match",needsVerification:true};
 const outputs=Array.from({length:3},()=>({questions:[{...uncertain}]}));
 const result=await reviewJob({job:{id:"j",claim:"c",paper:{visualRubricV9:{version:REVIEW_METHODOLOGY,rubric:cachedRubric(rubric)}},pages:[{type:"image/jpeg"}]},call:async()=>Buffer.from("image"),accessToken:async()=>"t",model:"m",inference:async()=>({value:outputs.shift()}),renderPaper:mockPaperRender});
 assert.equal(result.questions[0].aiMarks,null);
 assert.match(result.questions[0].reason,/verification remains unresolved/i);
 assert.equal(outputs.length,0);
});

test("blocked criteria are verified after reading the student's answer, then graded independently",async()=>{
 const {reviewJob,REVIEW_METHODOLOGY}=await import("../descriptive-review-worker/review.mjs");
 const rubric=cachedRubric({maxTotal:5,choiceGroups:[],questions:[{number:"4",maxMarks:4,choiceGroup:null,question:"Explain the passage",criteria:"Passage interpretation needs verification",requiresManual:true},{number:"16",maxMarks:1,choiceGroup:null,question:"Use the word in context",criteria:"One correct contextual sentence"}]});
 const repaired={...rubric.questions[0],requiresManual:false,criteria:"Two supported ideas, two marks each",verificationStatus:"verified",verificationEvidence:"The two supporting ideas are explicit in the passage on question-paper page 1",verificationPages:[1]};
 const record=(number,aiMarks)=>({number,counted:true,aiMarks,pages:[1],reason:"Correct supported response",evidence:"Visible response",mappingStatus:"numbered",matchBasis:"Number and content match"});
 const outputs=[{questions:[record("4",4),record("16",1)]},{questions:[repaired]},{questions:[record("4",4)]}],requests=[];
 let paperReads=0,saved;
 const result=await reviewJob({job:{id:"j",claim:"c",paper:{visualRubricV9:{version:REVIEW_METHODOLOGY,rubric}},pages:[{type:"image/jpeg"}]},call:async(route,b)=>{if(route.endsWith("/file")){if(b.paper)paperReads++;return Buffer.from("image");}saved=b.rubric;return {rubric:saved,rubricVersion:REVIEW_METHODOLOGY};},accessToken:async()=>"t",model:"m",inference:async(a,b,c,d)=>{requests.push(d);return {value:outputs.shift()}},renderPaper:mockPaperRender});
 assert.equal(paperReads,1);
 assert.equal(requests.length,3);
 assert(requests[1].some(item=>item.type==="input_text"&&item.text.includes("hypotheses to verify independently")));
 assert.equal(requests[1].filter(item=>item.type==="input_image").length,3,"Criteria check reads the original paper and the student's answer");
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
  const outputs=[{questions:[assessment]},{questions:[{...rubric.questions[0],requiresManual:false,criteria:"One name",verificationEvidence:"Claim without the textbook",verificationPages:[1],...repair}]}];
  const result=await reviewJob({job:{id:"j",claim:"c",paper:{visualRubricV9:{version:REVIEW_METHODOLOGY,rubric}},pages:[{type:"image/jpeg"}]},call:async()=>Buffer.from("image"),accessToken:async()=>"t",model:"m",inference:async()=>({value:outputs.shift()}),renderPaper:mockPaperRender});
  assert.equal(result.questions[0].aiMarks,null);
  assert.match(result.questions[0].reason,/textbook reference is not supplied/);
  assert.match(result.questions[0].reason,/Student wrote an author and works/);
  assert.equal(outputs.length,0);
 }
});

test("v9 refreshes old textbook criteria and applies content-based marking in both visual stages",async()=>{
 const {reviewJob,REVIEW_METHODOLOGY}=await import("../descriptive-review-worker/review.mjs");
 assert.equal(REVIEW_METHODOLOGY,"visual-teacher-v9");
 const rubric={maxTotal:2,choiceGroups:[],questions:[{number:"1",maxMarks:2,choiceGroup:null,question:"Explain condensation",criteria:"Cooling changes a gas into a liquid; credit an equivalent correct explanation"}]};
 const answer={number:"1",counted:true,aiMarks:2,pages:[1],reason:"Correct process explained in the student's own words",evidence:"Water vapour loses heat and changes into tiny drops",mappingStatus:"content_matched",numberingIssue:"missing",matchBasis:"The answer describes the exact cooling and state change asked in Q1",needsVerification:false};
 const outputs=[inventoryFor(rubric),rubric,{questions:[answer]},{mappings:[mappingFor(answer)]},{questions:[answer]}],requests=[];
 const result=await reviewJob({job:{id:"j",claim:"c",paper:{visualRubricV6:{version:"visual-teacher-v6",rubric:cachedRubric({...rubric,questions:[{...rubric.questions[0],criteria:"OLD_EXACT_TEXTBOOK_SENTENCE_REQUIRED",requiresManual:true}]})}},pages:[{type:"image/jpeg"}]},call:async(route,body)=>route.endsWith("/file")?Buffer.from("image"):({rubric:body.rubric,rubricVersion:body.rubricVersion}),accessToken:async()=>"t",model:"m",inference:async(a,b,c,d)=>{requests.push({instructions:c,content:d});return {value:outputs.shift()}},renderPaper:mockPaperRender});
 assert.equal(result.questions[0].aiMarks,2);
 assert.equal(result.rubricVersion,"visual-teacher-v9");
 assert.equal(requests.length,5,"Old criteria refresh and content matching both receive independent checks");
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
 assert.equal(result.rubricVersion,"visual-teacher-v9");
 assert.equal(requests.length,4);
 for(const request of requests){
  assert.match(request.instructions,/Do not deduct marks for writing more/);
  assert.match(request.instructions,/printed or suggested word, sentence, line and page limits as guidance/);
  assert.match(request.instructions,/Every deduction must identify an actual factual or reasoning error or missing required content/);
  assert(!JSON.stringify(request.content).includes("OLD_SENTENCE_LIMIT_PENALTY"));
 }
 assert.equal(outputs.length,0);
 const wrong={...answer,aiMarks:3,reason:"One measure gives factually incorrect advice"};
 args.job.paper={visualRubricV9:{version:REVIEW_METHODOLOGY,rubric:cachedRubric(rubric)}};
 outputs=[{questions:[wrong]},{questions:[wrong]}];
 const partial=await reviewJob(args);
 assert.equal(partial.questions[0].aiMarks,3,"Removing length penalties does not inflate marks for incorrect content");
 assert.equal(outputs.length,0);
});

test("answer reassignment rechecks both conflicting questions and leaves unrelated full marks intact",async()=>{
 const {reviewJob,REVIEW_METHODOLOGY}=await import("../descriptive-review-worker/review.mjs");
 const rubric={maxTotal:10,choiceGroups:[],questions:["5","6","9"].map((number,i)=>({number,maxMarks:i===2?2:4,choiceGroup:null,question:"Question "+number,criteria:"Correct content"}))};
 const record=(number,aiMarks,pages,evidence)=>({number,aiMarks,pages,evidence,counted:true,reason:"Visible assessment",mappingStatus:"numbered",matchBasis:"Number and distinctive content match",needsVerification:false});
 const missing={...record("5",null,[],""),mappingStatus:"uncertain",matchBasis:"A response needs locating",needsVerification:true};
 const misplaced=record("6",4,[2],"This particular visible answer explains the short-story form");
 const stable=record("9",2,[5],"Independent correct answer");
 const found={...record("5",4,[2],misplaced.evidence),mappingStatus:"content_matched",numberingIssue:"missing"};
 const corrected=record("6",3,[3],"A separate answer explains the required incident");
 const outputs=[{questions:[missing,misplaced,stable]},{mappings:[mappingFor(found,{conflictsWith:["6"]}),mappingFor(corrected,{conflictsWith:["5"]})]},{questions:[found,corrected]}],requests=[];
 const result=await reviewJob({job:{id:"j",claim:"c",paper:{visualRubricV9:{version:REVIEW_METHODOLOGY,rubric:cachedRubric(rubric)}},pages:Array(5).fill({type:"image/jpeg"})},call:async()=>Buffer.from("image"),accessToken:async()=>"t",model:"m",inference:async(a,b,c,d)=>{requests.push(d);return {value:outputs.shift()}},renderPaper:mockPaperRender});
 assert.deepEqual(result.questions.map(q=>q.aiMarks),[4,3,2]);
 assert.equal(requests.length,3);
 assert(requests[1][0].text.startsWith("Locate answers ONLY"));
 assert(requests[2][0].text.includes('exact target question IDs only: ["5","6"]'));
 assert.equal(requests[2].filter(item=>item.type==="input_image").length,4,"Only supporting pages and their neighbours are graded again");
 assert.equal(outputs.length,0);
});

test("an incomplete conflicting mapping cannot award the same work to two questions",async()=>{
 const {reviewJob,REVIEW_METHODOLOGY}=await import("../descriptive-review-worker/review.mjs");
 const rubric={maxTotal:10,choiceGroups:[],questions:["5","6","9"].map((number,i)=>({number,maxMarks:i===2?2:4,choiceGroup:null,question:"Question "+number,criteria:"Correct content"}))};
 const record=(number,aiMarks,pages,evidence)=>({number,aiMarks,pages,evidence,counted:true,reason:"Visible assessment",mappingStatus:"numbered",matchBasis:"Distinctive written content matches",needsVerification:false});
 const missing={...record("5",null,[],""),mappingStatus:"uncertain",needsVerification:true};
 const existing=record("6",4,[1],"A long and distinctive answer currently assigned to question six");
 const found={...record("5",4,[1],existing.evidence),mappingStatus:"content_matched"};
 const stable=record("9",2,[2],"Another answer");
 const outputs=[{questions:[missing,existing,stable]},{mappings:[mappingFor(found,{conflictsWith:["6"]})]},{questions:[found]},{questions:[found]}];
 const result=await reviewJob({job:{id:"j",claim:"c",paper:{visualRubricV9:{version:REVIEW_METHODOLOGY,rubric:cachedRubric(rubric)}},pages:Array(2).fill({type:"image/jpeg"})},call:async()=>Buffer.from("image"),accessToken:async()=>"t",model:"m",inference:async()=>({value:outputs.shift()}),renderPaper:mockPaperRender});
 assert.deepEqual(result.questions.map(q=>q.aiMarks),[null,null,2]);
 assert.equal(result.questions[0].verificationIssue,"answer_mapping");
 assert.equal(result.questions[1].verificationIssue,"answer_mapping");
 assert.equal(outputs.length,0);
});

test("conflicting answers on one page require explicit evidence of distinct written work",async()=>{
 const {reviewJob,REVIEW_METHODOLOGY}=await import("../descriptive-review-worker/review.mjs");
 for(const distinct of [false,true]){
  const rubric={maxTotal:8,choiceGroups:[],questions:["5","6"].map(number=>({number,maxMarks:4,choiceGroup:null,question:"Question "+number,criteria:"Correct content"}))};
  const record=(number,aiMarks)=>({number,aiMarks,pages:aiMarks===null?[]:[1],counted:true,reason:"Assessment",evidence:"A response with potentially overlapping source evidence",mappingStatus:aiMarks===null?"uncertain":"numbered",matchBasis:"Number and content",needsVerification:aiMarks===null});
  const five={...record("5",4),mappingStatus:"content_matched"},six=record("6",4);
  const checked=[five,six].map((q,i)=>({...q,...(distinct?{distinctWorkConfirmed:true,distinctWorkBasis:i?"Separate lower response after the ruled divider":"Upper response before the ruled divider"}:{})}));
  const outputs=[{questions:[record("5",null),six]},{mappings:[mappingFor(five,{conflictsWith:["6"]}),mappingFor(six,{conflictsWith:["5"]})]},{questions:checked},...(!distinct?[{questions:checked}]:[])];
  const result=await reviewJob({job:{id:"j",claim:"c",paper:{visualRubricV9:{version:REVIEW_METHODOLOGY,rubric:cachedRubric(rubric)}},pages:[{type:"image/jpeg"}]},call:async()=>Buffer.from("image"),accessToken:async()=>"t",model:"m",inference:async()=>({value:outputs.shift()}),renderPaper:mockPaperRender});
  assert.deepEqual(result.questions.map(q=>q.aiMarks),distinct?[4,4]:[null,null]);
  assert.equal(outputs.length,0);
 }
});

test("failed factual checks identify an incomplete automatic request rather than a missing textbook fact",async()=>{
 const {reviewJob,REVIEW_METHODOLOGY}=await import("../descriptive-review-worker/review.mjs");
 const rubric=cachedRubric({maxTotal:4,choiceGroups:[],questions:[{number:"4",maxMarks:4,choiceGroup:null,question:"Name the poet",criteria:"Poet identity unresolved",requiresManual:true}]});
 const answer={number:"4",counted:true,aiMarks:4,pages:[1],reason:"Candidate poet and works are visible",evidence:"A poet name",mappingStatus:"numbered",matchBasis:"Correct question number",needsVerification:false};
 let calls=0;
 const result=await reviewJob({job:{id:"j",claim:"c",paper:{visualRubricV9:{version:REVIEW_METHODOLOGY,rubric}},pages:[{type:"image/jpeg"}]},call:async()=>Buffer.from("image"),accessToken:async()=>"t",model:"m",inference:async()=>{if(calls++===0)return {value:{questions:[answer]}};throw Error("usage_limit_exceeded");},renderPaper:mockPaperRender});
 assert.equal(result.questions[0].aiMarks,null);
 assert.equal(result.questions[0].verificationIssue,"verification_incomplete");
 assert.match(result.questions[0].neededEvidence,/usage_limit_exceeded/);
 assert.match(result.questions[0].reason,/Candidate poet and works/);
 assert.equal(calls,2);
});

test("a visible main number with a missing OR label is described as an alternative designation issue",async()=>{
 const {reviewJob,REVIEW_METHODOLOGY}=await import("../descriptive-review-worker/review.mjs");
 const rubric={maxTotal:8,choiceGroups:[{id:"or7",requiredCount:1}],questions:["7","7-OR"].map(number=>({number,maxMarks:8,choiceGroup:"or7",question:"An alternative",criteria:"Correct content"}))};
 const unused={number:"7",counted:false,aiMarks:0,pages:[],reason:"Other alternative attempted",evidence:"",mappingStatus:"unattempted",matchBasis:"Only the OR answer was written",allPagesChecked:true,unmatchedWorkChecked:true};
 const attempted={number:"7-OR",counted:true,aiMarks:8,pages:[1],reason:"Correct content",evidence:"Required answer",mappingStatus:"content_matched",numberingIssue:"alternative_missing",matchBasis:"Main number 7 and the exact answer content are visible",needsVerification:false};
 const outputs=[{questions:[unused,attempted]},{mappings:[mappingFor(attempted)]},{questions:[unused,attempted]}];
 const result=await reviewJob({job:{id:"j",claim:"c",paper:{visualRubricV9:{version:REVIEW_METHODOLOGY,rubric:cachedRubric(rubric)}},pages:[{type:"image/jpeg"}]},call:async()=>Buffer.from("image"),accessToken:async()=>"t",model:"m",inference:async()=>({value:outputs.shift()}),renderPaper:mockPaperRender});
 assert.equal(result.questions[1].aiMarks,8);
 assert.match(result.questions[1].reason,/alternative designation missing/);
 assert.doesNotMatch(result.questions[1].reason,/question number missing/);
 assert.equal(outputs.length,0);
});

test("pending-only review grades its scope and preserves confirmed partial marks and confirmed zeros",async()=>{
 const {reviewJob,REVIEW_METHODOLOGY}=await import("../descriptive-review-worker/review.mjs");
 const rubric=cachedRubric({maxTotal:12,choiceGroups:[],questions:["1","2","3"].map(number=>({number,maxMarks:4,choiceGroup:null,question:"Question "+number,criteria:"Four correct ideas"}))});
 const row=(number,aiMarks)=>({number,maxMarks:4,counted:true,aiMarks,pages:aiMarks===0?[]:[1],reason:"Original assessment "+number,evidence:"Visible work "+number,mappingStatus:aiMarks===0?"unattempted":"numbered",matchBasis:"Number and content match",reviewPending:false});
 const pages=[{type:"image/jpeg",path:"immutable-photo"}],before={rubricVersion:REVIEW_METHODOLOGY,questions:[row("1",2),row("2",0),row("3",null)]};
 const resultRow={...row("3",4),reason:"Four correct ideas",topic:"Condensation",creditSummary:"Explains cooling and liquid formation",nextStep:""},requests=[];
 const job={id:"j",claim:"c",paper:{id:"paper",revision:2,visualRubricV9:{version:REVIEW_METHODOLOGY,rubric}},pages,recheckFromRevision:1,requiredMethodology:REVIEW_METHODOLOGY,recheckBaseline:{report:before,pages,model:"m",paperId:"paper",paperRevision:2}};
 const result=await reviewJob({job,call:async()=>Buffer.from("image"),accessToken:async()=>"t",model:"m",inference:async(a,b,c,d)=>{requests.push(d);return {value:{questions:[resultRow]}}},renderPaper:mockPaperRender});
 assert.equal(requests.length,1,"Confirmed partial and zero marks are not moderated again");
 const criteria=JSON.parse(requests[0][0].text.split("Marking criteria: ")[1].split("\n")[0]);
 assert.deepEqual(criteria.questions.map(q=>q.number),["3"]);
 assert.deepEqual(result.questions.map(q=>q.aiMarks),[2,0,4]);
 assert.equal(result.questions[1].reason,before.questions[1].reason,"Confirmed absence survives without private all-pages flags");
 assert.equal(result.reviewStrategy,"affected_questions");
 assert.deepEqual(result.reviewedQuestions,["3"]);
 assert.equal(result.questions[2].topic,"Condensation");
});

test("pending-only review rechecks every alternative in an affected choice group",async()=>{
 const {reviewJob,REVIEW_METHODOLOGY}=await import("../descriptive-review-worker/review.mjs");
 const rubric=cachedRubric({maxTotal:8,choiceGroups:[{id:"or",requiredCount:1}],questions:["1","2a","2b"].map(number=>({number,maxMarks:4,choiceGroup:number==="1"?null:"or",question:"Question "+number,criteria:"Correct content"}))});
 const row=(number,aiMarks,counted=true)=>({number,maxMarks:4,counted,aiMarks,pages:[1],reason:"Verified content",evidence:"Distinct answer "+number,mappingStatus:"numbered",matchBasis:"Number and content match",reviewPending:false});
 const pages=[{type:"image/jpeg",path:"immutable-photo"}],before={rubricVersion:REVIEW_METHODOLOGY,questions:[row("1",2),row("2a",null),row("2b",3,false)]},requests=[];
 const checked=[row("2a",4),row("2b",3,false)];
 const result=await reviewJob({job:{id:"j",claim:"c",paper:{id:"paper",revision:1,visualRubricV9:{version:REVIEW_METHODOLOGY,rubric}},pages,recheckFromRevision:1,requiredMethodology:REVIEW_METHODOLOGY,recheckBaseline:{report:before,pages,model:"m",paperId:"paper",paperRevision:1}},call:async()=>Buffer.from("image"),accessToken:async()=>"t",model:"m",inference:async(a,b,c,d)=>{requests.push(d);return {value:{questions:checked}}},renderPaper:mockPaperRender});
 assert.equal(requests.length,2);
 assert.deepEqual(result.questions.map(q=>q.aiMarks),[2,4,3]);
 assert.deepEqual(result.questions.map(q=>q.counted),[true,true,false]);
 assert.deepEqual(result.reviewedQuestions,["2a","2b"]);
 assert(requests.every(d=>!d[0].text.includes('exact target question IDs only: ["1"')));
});

test("pending-only review refuses mismatched models, paper revisions, images and old methodologies before grading",async()=>{
 const {reviewJob,REVIEW_METHODOLOGY}=await import("../descriptive-review-worker/review.mjs");
 const rubric=cachedRubric({maxTotal:4,choiceGroups:[],questions:[{number:"1",maxMarks:4,choiceGroup:null,question:"A",criteria:"A"}]}),pages=[{type:"image/jpeg",path:"original"}];
 const report={rubricVersion:REVIEW_METHODOLOGY,questions:[{number:"1",maxMarks:4,counted:true,aiMarks:null,pages:[1],reason:"Unclear",evidence:"Visible",mappingStatus:"numbered",matchBasis:"Number"}]};
 for(const change of [{model:"different"},{paperRevision:2},{pages:[{type:"image/jpeg",path:"replacement"}]},{report:{...report,rubricVersion:"visual-teacher-v8"}}]){
  let calls=0;
  await assert.rejects(()=>reviewJob({job:{id:"j",claim:"c",paper:{id:"paper",revision:1,visualRubricV9:{version:REVIEW_METHODOLOGY,rubric}},pages,recheckFromRevision:1,requiredMethodology:REVIEW_METHODOLOGY,recheckBaseline:{report,pages,model:"m",paperId:"paper",paperRevision:1,...change}},call:async()=>Buffer.from("image"),accessToken:async()=>"t",model:"m",inference:async()=>{calls++;return {value:{}}},renderPaper:mockPaperRender}),/previous report no longer matches/);
  assert.equal(calls,0);
 }
});

test("pending recheck follows chained assignment conflicts and reopens the complete linked choice group",async()=>{
 const {reviewJob,REVIEW_METHODOLOGY}=await import("../descriptive-review-worker/review.mjs");
 const rubric=cachedRubric({maxTotal:12,choiceGroups:[{id:"or6",requiredCount:1}],questions:["5","6a","6b","9"].map(number=>({number,maxMarks:4,choiceGroup:number.startsWith("6")?"or6":null,question:"Question "+number,criteria:"Correct content"}))});
 const row=(number,aiMarks,pages,counted=true,evidence="Separate answer "+number)=>({number,maxMarks:4,counted,aiMarks,pages,reason:"Assessment "+number,evidence,mappingStatus:"numbered",matchBasis:"Specific content and position",needsVerification:false});
 const missing={...row("5",null,[]),mappingStatus:"uncertain",needsVerification:true},six=row("6a",4,[1],true,"Distinctive short-story answer currently assigned to six"),nine=row("9",4,[2],true,"Distinctive separate response currently assigned to nine"),unused=row("6b",2,[4],false);
 const found={...row("5",4,[1],true,six.evidence),mappingStatus:"content_matched"},fixedSix=row("6a",3,[2],true,nine.evidence),fixedNine=row("9",4,[3]);
 const pages=Array.from({length:4},(_,i)=>({type:"image/jpeg",path:"photo-"+i})),before={rubricVersion:REVIEW_METHODOLOGY,questions:[missing,six,unused,nine]};
 const outputs=[{questions:[missing]},{mappings:[mappingFor(found,{conflictsWith:["6a"]}),mappingFor(fixedSix,{conflictsWith:["9"]}),mappingFor(fixedNine,{conflictsWith:["6a"]})]},{questions:[found,fixedSix,unused,fixedNine]}];
 const result=await reviewJob({job:{id:"j",claim:"c",paper:{id:"paper",revision:1,visualRubricV9:{version:REVIEW_METHODOLOGY,rubric}},pages,recheckFromRevision:1,requiredMethodology:REVIEW_METHODOLOGY,recheckBaseline:{report:before,pages,model:"m",paperId:"paper",paperRevision:1}},call:async()=>Buffer.from("image"),accessToken:async()=>"t",model:"m",inference:async()=>({value:outputs.shift()}),renderPaper:mockPaperRender});
 assert.deepEqual(result.questions.map(q=>q.aiMarks),[4,3,2,4]);
 assert.deepEqual(result.reviewedQuestions,["5","6a","6b","9"],"A conflict can reopen retained answers, including their alternatives");
 assert.equal(outputs.length,0);
});

test("online reference search uses the existing plan route and retains only sources actually returned by web search",async()=>{
 const {searchOfficialReferences,REFERENCE_DOMAINS}=await import("../descriptive-review-worker/review.mjs");
 const ref={number:"11",url:"https://scert.telangana.gov.in/PDF/publication/moduls/HIN_HB_X.pdf#page=46",title:"SCERT Hindi handbook",fact:"Raju's achievement is the gift",matchExplanation:"Same story"},text=JSON.stringify({references:[ref]});let sent;
 const terminal={output:[{type:"web_search_call",status:"completed",action:{type:"search",sources:[{url:ref.url},{url:"https://scert.telangana.gov.in.attacker.test/fake"}]}},{type:"message",content:[{type:"output_text",text,annotations:[{type:"url_citation",url:ref.url,title:ref.title}]}]}]};
 const result=await searchOfficialReferences("test-token","selected-model",[{type:"input_text",text:"Public question about Raju"}],{fetcher:async(url,options)=>{
  assert.equal(url,"https://api.openai.com/v1/responses");assert.equal(options.headers.Authorization,"Bearer test-token");sent=JSON.parse(options.body);
  return new Response('data: '+JSON.stringify({type:"response.output_text.delta",delta:text})+'\r\n\r\ndata: '+JSON.stringify({type:"response.completed",response:terminal})+'\r\n\r\n');
 }});
 assert.equal(sent.model,"selected-model");assert.equal(sent.store,false);assert.equal(sent.stream,true);
 assert.deepEqual(sent.tools,[{type:"web_search",filters:{allowed_domains:REFERENCE_DOMAINS}}]);
 assert.deepEqual(sent.include,["web_search_call.action.sources"]);
 assert.equal(result.searchUsed,true);assert.equal(result.sources.length,1);assert.equal(result.sources[0].url,ref.url);
 assert.deepEqual(result.value.references,[ref]);
 await assert.rejects(()=>searchOfficialReferences("t","m",[],{fetcher:async()=>Response.json({error:{code:"tool_not_allowed"}},{status:403})}),/tool_not_allowed/);
});

test("reference lookup binds facts to consulted official URLs and reuses matching cached references",async t=>{
 const {createReferenceLookup}=await import("../descriptive-review-worker/review.mjs"),fs=require("node:fs/promises"),path=require("node:path"),cacheDir=await fs.mkdtemp(path.join(require("node:os").tmpdir(),"review-ref-"));t.after(()=>fs.rm(cacheDir,{recursive:true,force:true}));
 let searches=0;const url="https://ncert.nic.in/textbook/pdf/jemh101.pdf";
 const search=async content=>{searches++;assert(!JSON.stringify(content).includes("PRIVATE_STUDENT"));return {searchUsed:true,sources:[{url,title:"NCERT Mathematics"}],value:{references:[{number:"1",url,title:"Ignored model title",fact:"The relevant mathematical fact",matchExplanation:"Matches the actual question"},{number:"1",url:"https://ncert.nic.in/imagined.pdf",fact:"Invented reference",matchExplanation:"No source was consulted"}]}};};
 const args={context:{className:"10th Class",subject:"Mathematics",board:"CBSE",studentName:"PRIVATE_STUDENT"},questions:[{number:"1",question:"Explain the stated property",criteria:"Verify its premise"}]};
 const first=await createReferenceLookup({search,cacheDir})(args);
 assert.equal(first.sources.length,1);assert.equal(first.sources[0].basis,"online_reference_search");assert.deepEqual(first.sources[0].pages,[]);assert.equal(first.sources[0].title,"NCERT Mathematics");
 const second=await createReferenceLookup({search,cacheDir})(args);assert.equal(searches,1);assert.equal(second.sources[0].url,url);
 const changed=await createReferenceLookup({search:async()=>{searches++;return {searchUsed:true,sources:[],value:{references:[]}}},cacheDir})({...args,context:{...args.context,className:"9th Class"}});
 assert.equal(searches,2);assert.equal(changed.sources.length,0,"A different class cannot reuse the earlier fact cache");
 const files=await fs.readdir(cacheDir),file=path.join(cacheDir,files.find(name=>name.endsWith(".json"))),saved=JSON.parse(await fs.readFile(file,"utf8"));saved.sources[0].url="http://127.0.0.1/private";await fs.writeFile(file,JSON.stringify(saved));
 await createReferenceLookup({search,cacheDir})(args);assert.equal(searches,3,"Invalid cached source URLs are rejected");
});

test("search refusal preserves a scoped verified lesson note without claiming a fresh download",async t=>{
 const {createReferenceLookup,verifiedLessonNotes}=await import("../descriptive-review-worker/review.mjs"),fs=require("node:fs/promises"),path=require("node:path"),cacheDir=await fs.mkdtemp(path.join(require("node:os").tmpdir(),"review-ref-"));t.after(()=>fs.rm(cacheDir,{recursive:true,force:true}));
 const context={className:"10th Class",subject:"Hindi"},questions=[{number:"11-आ",question:"राजू ने अपने पुराने स्कूल को किस तरह का उपहार समर्पित किया?",criteria:"Gift identity is uncertain"}];let calls=0;
 const lookup=createReferenceLookup({cacheDir,search:async()=>{calls++;throw Error("Online reference search http_403: account policy");}}),found=await lookup({context,questions});
 assert.equal(calls,1);assert.equal(found.sources.length,1);assert.equal(found.sources[0].basis,"verified_reference_note");assert.deepEqual(found.sources[0].questionNumbers,["11-आ"]);assert.match(found.content[0].text,/do not claim this run downloaded/);
 assert.match(found.issues[0],/account policy/);
 const other=await lookup({context,questions:[{number:"4",question:"Explain another author",criteria:"Uncertain fact"}]});assert.equal(other.sources.length,0);assert.equal(calls,1,"An account restriction is not retried for each question in the same run");
 assert.equal(verifiedLessonNotes({...context,className:"9th Class"},questions).length,0);
 assert.equal(verifiedLessonNotes({...context,subject:"Mathematics"},questions).length,0);
 const fake=await createReferenceLookup({cacheDir,search:async()=>({searchUsed:false,sources:[{url:found.sources[0].url}],value:{references:[]}})})({context,questions:[{number:"4",question:"Explain another author",criteria:"Uncertain fact"}]});assert.equal(fake.sources.length,0);assert.match(fake.issues[0],/No completed online reference search/);
});

test("a searched lesson fact unblocks independent marking without forcing full credit or regrading confirmed answers",async t=>{
 const {reviewJob,REVIEW_METHODOLOGY}=await import("../descriptive-review-worker/review.mjs"),fs=require("node:fs/promises"),path=require("node:path"),cacheDir=await fs.mkdtemp(path.join(require("node:os").tmpdir(),"review-ref-"));t.after(()=>fs.rm(cacheDir,{recursive:true,force:true}));
 const rubric=cachedRubric({maxTotal:12,choiceGroups:[],questions:[{number:"11-आ",maxMarks:4,choiceGroup:null,question:"राजू ने अपने पुराने स्कूल को किस तरह का उपहार समर्पित किया?",criteria:"The kind of gift requires verification",requiresManual:true},{number:"12-अ",maxMarks:8,choiceGroup:null,question:"Explain a separate concept",criteria:"Eight correct points"}]});
 const record=(number,aiMarks)=>({number,counted:true,aiMarks,pages:[number==="11-आ"?7:8],reason:"Visible content",evidence:"Distinct written response",mappingStatus:"numbered",matchBasis:"Number and content match",needsVerification:false});
 const url="https://scert.telangana.gov.in/PDF/publication/moduls/HIN_HB_X.pdf#page=46",requests=[],outputs=[{questions:[record("11-आ",4),record("12-अ",8)]},{questions:[{...rubric.questions[0],criteria:"Credit the first-rank achievement as the symbolic gift; assess the explanation and school context proportionately",requiresManual:false,verificationStatus:"verified",verificationEvidence:"The matching story establishes that the successful result itself is the gift",verificationPages:[1],sourceMatch:"confirmed",verificationReferences:[{id:"reference-1",pages:[46]}]}]},{questions:[{...record("11-आ",3),reason:"Correct achievement credited; some required explanatory context is missing"}]}];let saved,searches=0;
 const result=await reviewJob({job:{id:"j",claim:"c",context:{className:"10th Class",subject:"Hindi",studentName:"PRIVATE_STUDENT"},paper:{visualRubricV9:{version:REVIEW_METHODOLOGY,rubric}},pages:Array(8).fill({type:"image/jpeg"})},call:async(route,body)=>{if(route.endsWith("/file"))return Buffer.from("image");saved=body.rubric;return {rubric:saved,rubricVersion:REVIEW_METHODOLOGY};},accessToken:async()=>"t",model:"m",renderPaper:mockPaperRender,referenceCacheDir:cacheDir,referenceSearch:async(token,model,content)=>{searches++;assert.equal(token,"t");assert.equal(model,"m");assert(!JSON.stringify(content).includes("PRIVATE_STUDENT"));return {searchUsed:true,sources:[{url,title:"SCERT Hindi handbook"}],value:{references:[{number:"11-आ",url,fact:"Raju's first-rank result is the gift to his old school",matchExplanation:"The same story and character in this exact question"}]}};},inference:async(a,b,c,d)=>{requests.push(d);return {value:outputs.shift()}}});
 assert.equal(searches,1);assert.equal(requests.length,3);assert.equal(outputs.length,0);
 assert.equal(saved.questions[0].requiresManual,false);assert.equal(saved.questions[0].sourceReferences[0].url,url);
 assert.deepEqual(result.questions.map(q=>q.aiMarks),[3,8]);assert.equal(result.questions[0].referenceSources[0].basis,"online_reference_search");
 assert(requests[1].some(item=>item.type==="input_image"));assert(requests[1].some(item=>item.type==="input_text"&&item.text.includes("CONSULTED ONLINE REFERENCE")));
 assert(requests[2][0].text.includes('exact target question IDs only: ["11-आ"]'));
});

test("an invented reference page cannot clear a factual marking blocker",async()=>{
 const {reviewJob,REVIEW_METHODOLOGY}=await import("../descriptive-review-worker/review.mjs");
 const rubric=cachedRubric({maxTotal:4,choiceGroups:[],questions:[{number:"4",maxMarks:4,choiceGroup:null,question:"Name a poet",criteria:"Poet identity uncertain",requiresManual:true}]}),answer={number:"4",counted:true,aiMarks:4,pages:[1],reason:"A poet name is visible",evidence:"Visible name",mappingStatus:"numbered",matchBasis:"Number and content match"};
 const outputs=[{questions:[answer]},{questions:[{...rubric.questions[0],requiresManual:false,criteria:"Credit the name",verificationStatus:"verified",verificationEvidence:"Claimed verification",verificationPages:[1],sourceMatch:"confirmed",verificationReferences:[{id:"reference-1",pages:[99]}]}]}];
 const result=await reviewJob({job:{id:"j",claim:"c",paper:{visualRubricV9:{version:REVIEW_METHODOLOGY,rubric}},pages:[{type:"image/jpeg"}]},call:async()=>Buffer.from("image"),accessToken:async()=>"t",model:"m",renderPaper:mockPaperRender,referenceLookup:async()=>({sources:[{id:"reference-1",title:"Official handbook",url:"https://ncert.nic.in/textbook/pdf/book.pdf",pages:[2],basis:"online_reference_search",questionNumbers:["4"]}],content:[],issues:[]}),inference:async()=>({value:outputs.shift()})});
 assert.equal(result.questions[0].aiMarks,null);assert.equal(result.questions[0].verificationIssue,"verification_incomplete");assert.match(result.questions[0].neededEvidence,/unavailable source or page/);assert.equal(outputs.length,0);
});

test("student-friendly feedback follows the moderated answer and never retains a stale correction",async()=>{
 const {reviewJob,REVIEW_METHODOLOGY}=await import("../descriptive-review-worker/review.mjs");
 const rubric=cachedRubric({maxTotal:3,choiceGroups:[],questions:[{number:"1",maxMarks:2,choiceGroup:null,question:"Explain Mandela's role",criteria:"Sacrifices and representation, one mark each"},{number:"2",maxMarks:1,choiceGroup:null,question:"Name the event",criteria:"Inauguration"}]});
 const initial={number:"1",counted:true,aiMarks:1,pages:[1],reason:"Sacrifices explained; representation missing",evidence:"Visible answer",mappingStatus:"numbered",matchBasis:"Number and content match",creditSummary:"You explained the sacrifices.",deductionReason:"Representation is missing.",correctAnswer:"STALE INITIAL CORRECTION",correctionType:"complete_answer",correctionVerified:true,nextStep:"STALE INITIAL TIP"};
 const full={...initial,number:"2",aiMarks:1};
 for(const feedback of [true,false]){
  const moderated={number:"1",counted:true,aiMarks:1,pages:[1],reason:"Correct idea credited; a second connection is needed",evidence:"Visible answer",mappingStatus:"numbered",matchBasis:"Number and content match",...(feedback?{creditSummary:"You explained the sacrifices.",deductionReason:"You did not explain that Mandela represented their struggle.",correctAnswer:"Mandela represented the collective struggle of his people.",correctionType:"complete_answer",correctionVerified:true,nextStep:"Connect the person with the event."}:{})};
  const outputs=[{questions:[initial,full]},{questions:[moderated]}],requests=[];
  const result=await reviewJob({job:{id:"j",claim:"c",paper:{visualRubricV9:{version:REVIEW_METHODOLOGY,rubric}},pages:[{type:"image/jpeg"}]},call:async()=>Buffer.from("image"),accessToken:async()=>"t",model:"m",renderPaper:mockPaperRender,inference:async(a,b,c,d)=>{requests.push({instructions:c,content:d});return {value:outputs.shift()}}});
  assert.equal(requests.length,2,"Feedback uses the existing marking calls");assert.equal(result.questions[0].aiMarks,1);
  assert.equal(result.questions[0].correctAnswer,feedback?moderated.correctAnswer:"");assert(!JSON.stringify(result.questions).includes("STALE INITIAL CORRECTION"));
  assert.equal(result.questions[1].correctAnswer,"");assert.equal(result.questions[1].deductionReason,"");assert.equal(result.questions[1].nextStep,"");
  assert(requests.every(r=>r.instructions.includes("STUDENT-FRIENDLY FEEDBACK")));
  assert(requests.every(r=>r.content[0].text.includes("correctionVerified")));
 }
});
