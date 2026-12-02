"use strict";
const crypto = require("node:crypto");
const { PassThrough } = require("node:stream");
const IN_CHARGE = "messiah.sastry@stpatricksschool.com";
const GROUPS = {
  Nursery: "nursery-lkg-ukg",
  LKG: "nursery-lkg-ukg",
  UKG: "nursery-lkg-ukg",
  "1st Class": "class-1-2",
  "2nd Class": "class-1-2",
  "3rd Class": "class-3-5",
  "4th Class": "class-3-5",
  "5th Class": "class-3-5",
  "6th Class": "class-6-9",
  "7th Class": "class-6-9",
  "8th Class": "class-6-9",
  "9th Class": "class-6-9",
  "10th Class": "class-10",
};
function fail(message, status = 400) {
  const e = new Error(message);
  e.status = status;
  throw e;
}
function text(value, max = 200) {
  if (typeof value !== "string" || !value.trim() || value.length > max)
    fail("Invalid or missing text field.");
  return value.trim();
}
function id(value) {
  const v = text(value, 180);
  if (v.includes("/") || v === "." || v === "..") fail("Invalid identifier.");
  return v;
}
function paperSet(value) {
  if (value === undefined || value === null || value === "") return "1";
  const v = String(value);
  if (!/^[1-9][0-9]{0,5}$/.test(v)) fail("Invalid question paper set.");
  return v;
}
function context(value, student = false) {
  const v = {};
  for (const k of ["year", "classId", "sectionId", "examId"])
    v[k] = id(value[k]);
  v.subject = text(value.subject, 120);
  v.paperSet = paperSet(value.paperSet);
  if (student) v.studentId = id(value.studentId);
  return v;
}
function key(kind, c) {
  return (
    kind +
    "_" +
    crypto
      .createHash("sha256")
      .update(
        JSON.stringify([
          c.year,
          c.classId,
          c.sectionId,
          c.examId,
          c.subject,
          ...(kind === "script" ? [c.studentId] : paperSet(c.paperSet) === "1" ? [] : ["set", paperSet(c.paperSet)]),
        ]),
      )
      .digest("hex")
  );
}
function isInCharge(user) {
  return (
    String(user?.email || "")
      .trim()
      .toLowerCase() === IN_CHARGE
  );
}
function canRead(user, record) {
  return isInCharge(user) || record.ownerUid === user.uid;
}
function validateReviewModels(value) {
  if (!Array.isArray(value.models) || value.models.length > 100)
    fail("Invalid review-model list.");
  const seen = new Set(), models = [];
  for (const row of value.models) {
    const modelId = text(row?.id, 120);
    if (seen.has(modelId)) continue;
    seen.add(modelId);
    models.push({ id: modelId, name: text(row.name || modelId, 180) });
  }
  const defaultModel = value.defaultModel
    ? text(value.defaultModel, 120) : models[0]?.id || "";
  if (defaultModel && !models.some((m) => m.id === defaultModel))
    fail("The default review model is not in the available model list.");
  return { models, defaultModel, ready: value.ready === true && models.length > 0,
    ...(typeof value.reviewMethodology==="string"&&/^visual-teacher-v\d{1,3}$/.test(value.reviewMethodology)?{reviewMethodology:value.reviewMethodology}:{}) };
}
function mergeExams(base, classOverrides, sectionOverrides) {
  const map = new Map(base.map((x) => [x.id, { ...x }]));
  for (const rows of [classOverrides, sectionOverrides])
    for (const row of rows) {
      if (row.hidden === true) {
        map.delete(row.id);
        continue;
      }
      const old = map.get(row.id);
      if (!old || ["class-only", "section-only"].includes(row.origin)) {
        map.set(row.id, { ...row });
        continue;
      }
      map.set(row.id, {
        ...old,
        ...row,
        subjects:
          Array.isArray(row.subjects) && row.subjects.length
            ? row.subjects
            : old.subjects,
      });
    }
  return [...map.values()].sort((a, b) =>
    String(a.name || a.id).localeCompare(String(b.name || b.id)),
  );
}
function subjects(exam) {
  return (exam.subjects || [])
    .map((s) => (typeof s === "string" ? s : s?.name))
    .filter(Boolean);
}
function sealBox(secret) {
  if (!secret) fail("Review encryption is not configured.", 503);
  const encryptionKey = crypto
    .createHash("sha256")
    .update("stpatricks-descriptive-review-v1\0" + secret)
    .digest();
  return {
    seal(bytes, aad) {
      const iv = crypto.randomBytes(12),
        cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey, iv);
      cipher.setAAD(Buffer.from(aad));
      const data = Buffer.concat([cipher.update(bytes), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), data]);
    },
    open(bytes, aad) {
      const b = Buffer.from(bytes);
      if (b.length < 28) fail("Stored review data is damaged.", 503);
      const cipher = crypto.createDecipheriv(
        "aes-256-gcm",
        encryptionKey,
        b.subarray(0, 12),
      );
      cipher.setAAD(Buffer.from(aad));
      cipher.setAuthTag(b.subarray(12, 28));
      return Buffer.concat([cipher.update(b.subarray(28)), cipher.final()]);
    },
  };
}
function checkFile(file, pdf = false) {
  const b = file?.buffer;
  if (!Buffer.isBuffer(b) || !b.length) fail("Choose a non-empty file.");
  if (pdf) {
    if (
      b.length > 20 * 1024 * 1024 ||
      !b.subarray(0, 5).equals(Buffer.from("%PDF-"))
    )
      fail("Upload a PDF smaller than 20 MB.");
    return "application/pdf";
  }
  if (b.length > 5 * 1024 * 1024)
    fail("Each answer image must be smaller than 5 MB.");
  if (b.length >= 3 && b[0] === 255 && b[1] === 216 && b[2] === 255)
    return "image/jpeg";
  if (
    b.length >= 8 &&
    b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  )
    return "image/png";
  if (
    b.length >= 12 &&
    b.subarray(0, 4).toString() === "RIFF" &&
    b.subarray(8, 12).toString() === "WEBP"
  )
    return "image/webp";
  fail("Only JPEG, PNG and WebP answer images are supported.");
}
function number(n, max = 1000) {
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > max)
    fail("AI returned invalid marks.");
  return n;
}
function strings(a) {
  if (
    !Array.isArray(a) ||
    a.length > 100 ||
    a.some((x) => typeof x !== "string" || x.length > 4000)
  )
    fail("AI returned invalid observations.");
  return a;
}
function referenceSources(value) {
  const hosts=new Set(["cse.ap.gov.in","samagrashiksha.ap.gov.in","scert.ap.gov.in","apscert.gov.in","scert.telangana.gov.in","ncert.nic.in","epathshala.nic.in","diksha.gov.in"]);
  if(!Array.isArray(value))return [];
  return value.slice(0,4).flatMap(source=>{
    if(!source||typeof source.title!=="string"||!source.title.trim()||typeof source.url!=="string"||source.url.length>1500||!Array.isArray(source.pages)||(!source.pages.length&&source.basis!=="online_reference_search")||source.pages.length>12||source.pages.some(n=>!Number.isInteger(n)||n<1||n>800)||!["online_reference_search","verified_reference_note"].includes(source.basis))return [];
    let url;try{url=new URL(source.url);}catch{return [];}
    if(url.protocol!=="https:"||url.username||url.password||url.port||!hosts.has(url.hostname.replace(/^www\./,"")))return [];
    return [{title:source.title.trim().slice(0,300),url:url.href,pages:[...new Set(source.pages)],basis:source.basis,
      ...(typeof source.verifiedAt==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(source.verifiedAt)?{verifiedAt:source.verifiedAt}:{}),
      ...(typeof source.sha256==="string"&&/^[a-f0-9]{64}$/.test(source.sha256)?{sha256:source.sha256}:{})}];
  });
}
// Printed main questions, independently scored rows, and required attempts are
// different units. Subparts share a main identifier; OR alternatives can share it.
function mainQuestionId(q) {
  const label = String(typeof q.mainNumber === "string" && q.mainNumber.trim() ? q.mainNumber : q.number).trim().replace(/^q(?:uestion)?\.?\s*(?=\d)/i,"");
  const m = label.match(/^(?:(?:section\s+)?([a-z])[\s:.-]+)?(\d+)(?=$|[a-z\s.():-])/i);
  return m ? (m[1] ? m[1].toUpperCase()+":" : "")+String(Number(m[2])) : label.toUpperCase();
}
function printedCountProblem(inv) {
  if (inv.printedCount == null) return "";
  if (!Number.isInteger(inv.printedCount) || inv.printedCount < 1) return "Printed question count is invalid.";
  const mainCount = new Set(inv.questions.map(mainQuestionId)).size;
  // Determine required main-question count only when the flat choice groups
  // establish it unambiguously. Do not conflate subpart rows with main questions.
  const mandatory = new Set(inv.questions.filter(q=>!q.choiceGroup).map(mainQuestionId));
  const fixed = new Set(mandatory);
  let variable = 0, ambiguous = false;
  const variableIds = new Set();
  for (const g of inv.choiceGroups) {
    const members = inv.questions.filter(q=>q.choiceGroup===g.id);
    const ids = new Set(members.map(mainQuestionId));
    if (ids.size === 1) {
      const id = [...ids][0];
      if (variableIds.has(id)) ambiguous=true;
      fixed.add(id);
    } else if (ids.size === members.length && g.requiredCount === members.length) {
      for(const id of ids){if(variableIds.has(id)) ambiguous=true;fixed.add(id);}
    } else if (ids.size === members.length && Number.isInteger(g.requiredCount) && g.requiredCount>0 && g.requiredCount<ids.size) {
      if ([...ids].some(id=>fixed.has(id)||variableIds.has(id))) ambiguous=true;
      for(const id of ids) variableIds.add(id);
      variable+=g.requiredCount;
    } else ambiguous=true;
  }
  const required = ambiguous ? null : fixed.size+variable;
  const basis = inv.printedCountBasis;
  const ok = basis === "main" ? mainCount === inv.printedCount
    : basis === "required_main" ? required === inv.printedCount
    : basis == null ? (mainCount === inv.printedCount || required === inv.printedCount) : false;
  return ok ? "" : "Printed question count could not be reconciled: printed "+inv.printedCount+", identified "+mainCount+" main question(s)"+(required==null?"":", "+required+" required main question(s)")+".";
}
function coverageProblem(r) {
  const inv = r?.inventory;
  if (!r || !Array.isArray(r.questions) || !Array.isArray(r.choiceGroups) ||
      !inv || !Array.isArray(inv.questions) || !Array.isArray(inv.choiceGroups) ||
      inv.questions.some(q=>!q || typeof q.number!=="string") || inv.choiceGroups.some(g=>!g || typeof g.id!=="string") ||
      r.questions.some(q=>!q || typeof q.number!=="string") || r.choiceGroups.some(g=>!g || typeof g.id!=="string") ||
      typeof inv.coverageIncomplete !== "boolean" || typeof inv.scopeEvidence !== "string" || !inv.scopeEvidence.trim())
    return "Independent printed question inventory or assessment scope is missing.";
  if (inv.printedPaperTotal != null && (!Number.isFinite(inv.printedPaperTotal) || inv.printedPaperTotal < 0 || inv.printedPaperTotal > 1000))
    return "Invalid printed whole-paper maximum.";
  if (!Number.isFinite(inv.separateMarks) || inv.separateMarks < 0 || inv.separateMarks > 1000 ||
      (inv.separateMarks > 0 && (typeof inv.exclusionEvidence !== "string" || !inv.exclusionEvidence.trim())))
    return "Separately assessed OMR/internal marks require explicit printed evidence.";
  if (inv.printedPaperTotal != null && inv.separateMarks > inv.printedPaperTotal)
    return "Separate assessment exceeds the printed maximum.";
  if (inv.printedPaperTotal != null && r.printedDescriptiveTotal !== inv.printedPaperTotal - inv.separateMarks)
    return "Written examination maximum does not match the independently read printed maximum.";
  if (inv.printedPaperTotal == null && inv.printedDescriptiveTotal != null &&
      (!Number.isFinite(inv.printedDescriptiveTotal) || inv.printedDescriptiveTotal < 0 || inv.printedDescriptiveTotal > 1000 || r.printedDescriptiveTotal !== inv.printedDescriptiveTotal))
    return "Written maximum differs from the independently read section total.";
  if (inv.coverageIncomplete && !r.coverageIncomplete) return "An incomplete paper inventory cannot produce a final score.";
  if (inv.questions.length !== r.questions.length || inv.choiceGroups.length !== r.choiceGroups.length)
    return "Rubric coverage differs from the printed question inventory.";
  const rows = new Map(r.questions.map(q => [q.number, q]));
  if (new Set(inv.questions.map(q => q.number)).size !== inv.questions.length)
    return "Duplicate printed question in the inventory.";
  for (const q of inv.questions) {
    const row = rows.get(q.number);
    if (!row || row.maxMarks !== q.maxMarks || (row.choiceGroup ?? null) !== (q.choiceGroup ?? null))
      return "Missing question or different marks/choice for printed question " + q.number + ".";
    if (q.unreadable === true && row.requiresManual !== true)
      return "Unreadable question " + q.number + " must remain visible and unscored.";
  }
  for (const g of inv.choiceGroups)
    if (!r.choiceGroups.some(x => x.id === g.id && x.requiredCount === g.requiredCount))
      return "Choice rule differs from the independent inventory.";
  if (!r.coverageIncomplete) {
    const problem = printedCountProblem(inv);
    if (problem) return problem;
  }
  return "";
}
function validateRubric(raw, { allowIncomplete = false, requireInventory = false } = {}) {
  if (requireInventory) {
    const problem = coverageProblem(raw);
    if (problem) fail(problem);
  }
  const incomplete = allowIncomplete && raw?.coverageIncomplete === true;
  if (
    !raw ||
    !Array.isArray(raw.questions) ||
    (!raw.questions.length && !incomplete) ||
    raw.questions.length > 200
  )
    fail("AI could not establish the questions and marking criteria.");
  const maxTotal = number(raw.maxTotal),
    seen = new Set();
  if (!maxTotal && !incomplete)
    fail("The descriptive maximum could not be established from the PDF.");
  const groups = (raw.choiceGroups || []).map((g) => ({
    id: text(g.id, 80),
    requiredCount: number(g.requiredCount, 100),
  }));
  if (
    new Set(groups.map((g) => g.id)).size !== groups.length ||
    groups.some((g) => !Number.isInteger(g.requiredCount) || !g.requiredCount)
  )
    fail("Invalid internal-choice rules.");
  const questions = raw.questions.map((q) => {
    const num = text(q.number, 80);
    if (seen.has(num)) fail("AI returned duplicate question numbers.");
    seen.add(num);
    const maxMarks = number(q.maxMarks);
    if (!maxMarks) fail("Missing question maximum.");
    const choiceGroup =
      q.choiceGroup === null || q.choiceGroup === undefined
        ? null
        : text(q.choiceGroup, 80);
    if (choiceGroup && !groups.some((g) => g.id === choiceGroup))
      fail("Unknown choice group.");
    const sources=referenceSources(q.sourceReferences);
    return {
      number: num,
      maxMarks,
      choiceGroup,
      question: text(q.question, 10000),
      criteria: text(q.criteria, 12000),
      ...(sources.length?{sourceReferences:sources}:{}),
      ...(requireInventory && q.requiresManual === true ? {requiresManual:true} : {}),
    };
  });
  let computed = questions
    .filter((q) => !q.choiceGroup)
    .reduce((sum, q) => sum + q.maxMarks, 0);
  for (const group of groups) {
    const members = questions
      .filter((q) => q.choiceGroup === group.id)
      .sort((a, b) => b.maxMarks - a.maxMarks);
    if (members.length < group.requiredCount)
      fail("Invalid internal-choice count.");
    computed += members
      .slice(0, group.requiredCount)
      .reduce((sum, q) => sum + q.maxMarks, 0);
  }
  if (Math.abs(computed - maxTotal) > 0.001)
    fail(
      "Question maxima and internal choices do not match the descriptive total.",
    );
  const printedDescriptiveTotal = allowIncomplete && raw.printedDescriptiveTotal != null ? number(raw.printedDescriptiveTotal) : null;
  if (allowIncomplete && !incomplete && printedDescriptiveTotal !== null && Math.abs(maxTotal - printedDescriptiveTotal) > 0.001) fail("Computed and printed descriptive totals disagree.");
  const paperIssues = incomplete ? strings(raw.paperIssues) : [];
  if (incomplete && !paperIssues.some(x=>x.trim())) fail("A provisional marking scheme must explain its limitations.");
  return {
    ...(allowIncomplete ? {coverageIncomplete:incomplete,printedDescriptiveTotal,paperIssues} : {}),
    ...(requireInventory ? {inventory:raw.inventory} : {}),
    maxTotal,
    questions,
    choiceGroups: groups,
    source: "AI-generated criteria from uploaded question-paper PDF",
  };
}
function validateReport(raw, rubric, pageCount) {
  if (
    !raw ||
    !Array.isArray(raw.questions) ||
    raw.questions.length !== rubric.questions.length
  )
    fail("The AI review is incomplete.");
  const seen = new Set();
  const questions = raw.questions.map((q) => {
    const expected = rubric.questions.find((x) => x.number === q.number);
    if (!expected || seen.has(q.number))
      fail("Unknown or repeated question in AI review.");
    seen.add(q.number);
    if (typeof q.counted !== "boolean" || (!expected.choiceGroup && !q.counted))
      fail("Invalid counted-question selection.");
    const aiMarks =
        expected.requiresManual || q.aiMarks === null ? null : number(q.aiMarks, expected.maxMarks),
      teacherMarks =
        q.teacherMarks === null
          ? null
          : number(q.teacherMarks, expected.maxMarks);
    if (
      !Array.isArray(q.pages) ||
      q.pages.some((p) => !Number.isInteger(p) || p < 1 || p > pageCount)
    )
      fail("Invalid supporting page reference.");
    if(aiMarks>0&&!q.pages.length)fail("Awarded marks require a supporting answer image.");
    const mappingStatuses=["numbered","content_matched","uncertain","unattempted"],
      mappingStatus=mappingStatuses.includes(q.mappingStatus)?q.mappingStatus:undefined,
      issueCodes=["answer_not_located","answer_mapping","unclear_image","missing_page","question_unreadable","subject_fact","choice_selection","verification_incomplete"],
      short=(key,max)=>typeof q[key]==="string"?q[key].trim().slice(0,max):"";
    let verificationIssue="none";
    if(aiMarks===null||q.reviewPending){
      verificationIssue=issueCodes.includes(q.verificationIssue)?q.verificationIssue:"verification_incomplete";
      if(expected.requiresManual&&verificationIssue!=="verification_incomplete")
        verificationIssue=rubric.inventory?.questions?.find(x=>x.number===q.number)?.unreadable?"question_unreadable":"subject_fact";
      if(expected.requiresManual&&!q.verificationIssue)verificationIssue="subject_fact";
    }
    const answerReason=text(q.reason,6000),
      criteriaBlocker="Question-paper content or marking criteria remain unverified. ";
    const sources=referenceSources(expected.sourceReferences||q.referenceSources);
    const assessedDeduction=q.counted&&aiMarks!==null&&!q.reviewPending&&aiMarks<expected.maxMarks,
      correctionType=["complete_answer","corrected_work","improved_excerpt"].includes(q.correctionType)?q.correctionType:"",
      correctionVerified=assessedDeduction&&q.correctionVerified===true&&!!correctionType&&!!short("correctAnswer",4000);
    return {
      number: q.number,
      maxMarks: expected.maxMarks,
      counted: q.counted,
      aiMarks,
      reviewPending: aiMarks !== null && q.reviewPending === true,
      teacherMarks,
      pages: [...new Set(q.pages)],
      ...(sources.length?{referenceSources:sources}:{}),
      ...(mappingStatus?{mappingStatus}:{}),
      numberingIssue:["none","missing","unclear","incorrect","alternative_missing"].includes(q.numberingIssue)?q.numberingIssue:"none",
      matchBasis:short("matchBasis",1000),
      verificationIssue,
      neededEvidence:verificationIssue==="none"?"":short("neededEvidence",1000)||(expected.requiresManual?expected.criteria.slice(0,1000):"The automatic question check remains unresolved."),
      topic:short("topic",160),
      creditSummary:short("creditSummary",600),
      deductionReason:assessedDeduction?short("deductionReason",1200):"",
      correctAnswer:correctionVerified?short("correctAnswer",4000):"",
      correctionType:correctionVerified?correctionType:"",
      correctionVerified,
      nextStep:aiMarks===expected.maxMarks?"":short("nextStep",600),
      reason: expected.requiresManual && !answerReason.startsWith(criteriaBlocker) && !answerReason.startsWith("Question-paper content or marking criteria require manual verification. ")
        ? (criteriaBlocker+expected.criteria+" Answer assessment: "+answerReason).slice(0,6000)
        : answerReason,
      evidence: typeof q.evidence === "string" ? q.evidence.slice(0, 3000) : "",
    };
  });
  for (const group of rubric.choiceGroups)
    if (
      questions.filter(
        (q) =>
          q.counted &&
          rubric.questions.find((x) => x.number === q.number).choiceGroup ===
            group.id,
      ).length !== group.requiredCount
    )
      fail("AI did not follow the paper’s internal-choice rules.");
  const counted = questions.filter((q) => q.counted),
    sum = (k) =>
      Math.round(counted.reduce((s, q) => s + (q[k] ?? 0), 0) * 100) / 100;
  if (counted.reduce((s, q) => s + q.maxMarks, 0) > rubric.maxTotal + 0.001)
    fail("Counted maximum exceeds the paper maximum.");
  const assessmentUnavailable = !counted.length || counted.every(q=>q.aiMarks===null);
  const provisional = assessmentUnavailable || rubric.coverageIncomplete === true || counted.some((q) => q.aiMarks === null || q.reviewPending);
  return {
    questions,
    ...(raw.reviewStrategy?{reviewStrategy:["full","affected_questions"].includes(raw.reviewStrategy)?raw.reviewStrategy:"full"}:{}),
    ...(Array.isArray(raw.reviewedQuestions)?{reviewedQuestions:[...new Set(raw.reviewedQuestions.filter(id=>typeof id==="string"&&seen.has(id)))].slice(0,200)}:{}),
    maxTotal: rubric.maxTotal,
    ...(rubric.inventory ? {printedPaperTotal:rubric.inventory.printedPaperTotal??null,printedWrittenMaximum:rubric.printedDescriptiveTotal??null,assessedMaximum:rubric.maxTotal} : {}),
    aiSubtotal: sum("aiMarks"),
    aiTotal: provisional ? null : sum("aiMarks"),
    teacherSubtotal: sum("teacherMarks"),
    teacherTotal: counted.some((q) => q.teacherMarks === null)
      ? null
      : sum("teacherMarks"),
    provisional,
    assessmentUnavailable,
    ...(rubric.coverageIncomplete ? {coverageIncomplete:true,printedDescriptiveTotal:rubric.printedDescriptiveTotal,paperIssues:rubric.paperIssues} : {}),
    summary: assessmentUnavailable ? "Assessment unavailable — no marks awarded yet. All identified counted questions remain unscored; this is not a zero score." : text(raw.summary, 10000),
    strengths: strings(raw.strengths),
    improvements: strings(raw.improvements),
    correctionReview: strings(raw.correctionReview),
    paperReview: strings(raw.paperReview),
    criteriaSource: rubric.source,
  };
}
// Firebase's HTTP framework consumes the incoming stream before Express sees it.
// Replay only its original multipart buffer; preserve the authenticated request.
function withRawBodyUpload(upload) {
  return (req, res, next) => {
    if (
      !Buffer.isBuffer(req.rawBody) ||
      !/^multipart\/form-data\b/i.test(req.headers["content-type"] || "")
    )
      return upload(req, res, next);
    const replay = new PassThrough();
    replay.headers = {
      ...req.headers,
      "content-length": String(req.rawBody.length),
    };
    delete replay.headers["transfer-encoding"];
    replay.method = req.method;
    replay.url = req.url;
    upload(replay, res, (error) => {
      if (error) return next(error);
      req.body = replay.body;
      if (replay.file) req.file = replay.file;
      if (replay.files) req.files = replay.files;
      next();
    });
    replay.end(req.rawBody);
  };
}
module.exports = {
  IN_CHARGE,
  GROUPS,
  fail,
  text,
  id,
  context,
  paperSet,
  key,
  isInCharge,
  canRead,
  validateReviewModels,
  mergeExams,
  subjects,
  sealBox,
  checkFile,
  validateRubric,
  validateReport,
  withRawBodyUpload,
};
