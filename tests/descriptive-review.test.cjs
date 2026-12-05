"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict");
const express = require("express"),
  multer = require("multer");
const C = require("../descriptive-review/core.cjs"),
  router = require("../descriptive-review/router.cjs");
const rubric = {
  maxTotal: 12,
  choiceGroups: [],
  questions: [
    {
      number: "1",
      question: "Explain A.",
      criteria: "Four specific points.",
      maxMarks: 4,
      choiceGroup: null,
    },
    {
      number: "2",
      question: "Explain B.",
      criteria: "Eight specific points.",
      maxMarks: 8,
      choiceGroup: null,
    },
  ],
};
const report = {
  questions: [
    {
      number: "1",
      counted: true,
      aiMarks: 3,
      teacherMarks: 2,
      pages: [1],
      reason: "Three correct points.",
      evidence: "Point A",
    },
    {
      number: "2",
      counted: true,
      aiMarks: 5,
      teacherMarks: 4,
      pages: [1],
      reason: "Five correct points.",
      evidence: "Point B",
    },
  ],
  summary: "Review summary.",
  strengths: ["Correct definitions."],
  improvements: ["Explain all points."],
  correctionReview: ["Check partial credit in Q1."],
  paperReview: ["Both questions are clear."],
};
test("identity keeps subjects, sections, exams and students separate", () => {
  const c = {
      year: "2026-27",
      classId: "7",
      sectionId: "green",
      examId: "SA1",
      subject: "English 1",
      studentId: "s1",
    },
    base = C.key("script", c);
  for (const [k, v] of Object.entries({
    subject: "English 2",
    sectionId: "yellow",
    examId: "FA1",
    studentId: "s2",
    year: "2027-28",
  }))
    assert.notEqual(C.key("script", { ...c, [k]: v }), base);
  assert.throws(() => C.context({ ...c, classId: "7/other" }));
});
test("review models are validated from the connected account catalog", () => {
  const value = C.validateReviewModels({ models: [
    { id: "future-model", name: "Future model" }, { id: "future-model", name: "Duplicate" },
  ], defaultModel: "future-model", ready: true });
  assert.equal(value.models.length, 1);
  assert.equal(value.defaultModel, "future-model");
  assert.equal(value.ready, true);
  assert.equal(C.validateReviewModels({...value,reviewMethodology:"visual-teacher-v9"}).reviewMethodology,"visual-teacher-v9");
  assert.equal(C.validateReviewModels({...value,reviewMethodology:"unexpected"}).reviewMethodology,undefined);
  assert.throws(() => C.validateReviewModels({ models: [{ id: "one" }], defaultModel: "unknown" }));
  assert.throws(() => C.validateReviewModels({ models: Array(101).fill({ id: "one" }) }));
  assert.equal(C.validateReviewModels({ models: [], ready: true }).ready, false);
});
test("exam resolver follows group, class and section precedence", () => {
  const rows = C.mergeExams(
    [{ id: "SA1", name: "SA1", subjects: ["English"] }],
    [{ id: "SA1", name: "School SA1", subjects: [] }],
    [{ id: "SA1", subjects: ["English 1", "English 2"] }],
  );
  assert.equal(rows[0].name, "School SA1");
  assert.deepEqual(rows[0].subjects, ["English 1", "English 2"]);
  assert.equal(C.mergeExams(rows, [], [{ id: "SA1", hidden: true }]).length, 0);
});
test("only Messiah account is the Academic In-charge, regardless of display name", () => {
  assert(C.isInCharge({ email: C.IN_CHARGE.toUpperCase() }));
  assert(
    !C.isInCharge({
      email: "fouziya@stpatricksschool.com",
      displayName: C.IN_CHARGE,
    }),
  );
  assert(
    !C.isInCharge({ email: "teacher@stpatricksschool.com", inCharge: true }),
  );
});
test("encrypted records and media are bound to their exact storage identity", () => {
  const box = C.sealBox("test-only-key"),
    sealed = box.seal(Buffer.from("student private answer"), "path-a");
  assert(!sealed.includes(Buffer.from("student private answer")));
  assert.equal(box.open(sealed, "path-a").toString(), "student private answer");
  assert.throws(() => box.open(sealed, "path-b"));
  const tampered = Buffer.from(sealed);
  tampered[29] ^= 1;
  assert.throws(() => box.open(tampered, "path-a"));
});
test("marks are recomputed and incomplete or invalid results cannot become final totals", () => {
  const r = C.validateReport(
    { ...report, aiTotal: 999 },
    C.validateRubric(rubric),
    1,
  );
  assert.equal(r.aiTotal, 8);
  assert.equal(r.teacherTotal, 6);
  const partial = structuredClone(report);
  partial.questions[0].aiMarks = null;
  const p = C.validateReport(partial, rubric, 1);
  assert.equal(p.aiTotal, null);
  assert.equal(p.aiSubtotal, 5);
  assert(p.provisional);
  for (const mutate of [
    (r) => r.questions.pop(),
    (r) => (r.questions[0].aiMarks = 8),
    (r) => (r.questions[0].pages = [2]),
    (r) => (r.questions[1].number = "1"),
    (r) => (r.questions[0].aiMarks = "3"),
  ]) {
    const bad = structuredClone(report);
    mutate(bad);
    assert.throws(() => C.validateReport(bad, rubric, 1));
  }
});
test("OR alternatives and answer-any-N limits are enforced", () => {
  const r = C.validateRubric({
    maxTotal: 4,
    choiceGroups: [{ id: "or1", requiredCount: 1 }],
    questions: [
      {
        number: "1a",
        maxMarks: 4,
        question: "A",
        criteria: "A",
        choiceGroup: "or1",
      },
      {
        number: "1b",
        maxMarks: 4,
        question: "B",
        criteria: "B",
        choiceGroup: "or1",
      },
    ],
  });
  const raw = {
    ...report,
    questions: report.questions.map((q, i) => ({
      ...q,
      number: i ? "1b" : "1a",
      aiMarks: 2,
      teacherMarks: 2,
      counted: i === 0,
    })),
  };
  assert.equal(C.validateReport(raw, r, 1).aiTotal, 2);
  raw.questions[1].counted = true;
  assert.throws(() => C.validateReport(raw, r, 1));
  assert.throws(() => C.validateRubric({ ...rubric, maxTotal: 100 }));
});

test("incomplete verified-subset criteria never produce a final examination mark", () => {
  const partial = C.validateRubric({...rubric,coverageIncomplete:true,printedDescriptiveTotal:15,paperIssues:["Printed total does not agree with verified questions."]},{allowIncomplete:true});
  const reviewed = C.validateReport(report,partial,1);
  assert.equal(reviewed.aiTotal,null);
  assert.equal(reviewed.aiSubtotal,8);
  assert(reviewed.provisional && reviewed.coverageIncomplete);
  assert.equal(reviewed.printedDescriptiveTotal,15);
  const empty = C.validateRubric({maxTotal:0,questions:[],choiceGroups:[],coverageIncomplete:true,paperIssues:["Paper unreadable."]},{allowIncomplete:true});
  const unavailable = C.validateReport({...report,questions:[]},empty,1);
  assert(unavailable.assessmentUnavailable);
  assert.equal(unavailable.aiTotal,null);
  assert.throws(()=>C.validateRubric({...rubric,coverageIncomplete:true,paperIssues:[]},{allowIncomplete:true}));
});
function fakeDatabase() {
  const store = new Map();
  let lock = Promise.resolve();
  const clone = (x) => (x === undefined ? undefined : structuredClone(x));
  class Doc {
    constructor(path) {
      this.path = path;
      this.id = path.split("/").pop();
    }
    collection(name) {
      return new Collection(this.path + "/" + name);
    }
    async get() {
      return snap(this.path);
    }
    async set(value) {
      store.set(this.path, clone(value));
    }
  }
  const snap = (p) => ({
    id: p.split("/").pop(),
    ref: new Doc(p),
    exists: store.has(p),
    data: () => clone(store.get(p)),
  });
  class Collection {
    constructor(path, filters = []) {
      this.path = path;
      this.filters = filters;
    }
    doc(id) {
      return new Doc(this.path + "/" + id);
    }
    where(k, op, v) {
      assert.equal(op, "==");
      return new Collection(this.path, [...this.filters, [k, v]]);
    }
    async get() {
      const docs = [...store.keys()]
        .filter(
          (p) =>
            p.startsWith(this.path + "/") &&
            !p.slice(this.path.length + 1).includes("/") &&
            this.filters.every(([k, v]) => store.get(p)[k] === v),
        )
        .map(snap);
      return { docs, empty: !docs.length };
    }
  }
  return {
    store,
    collection: (p) => new Collection(p),
    runTransaction: (fn) => {
      const result = lock.then(async () => {
        const writes = [];
        const value = await fn({
          get: (r) => r.get(),
          set: (r, v) => writes.push([r.path, v]),
        });
        writes.forEach(([p, v]) => store.set(p, clone(v)));
        return value;
      });
      lock = result.catch(() => {});
      return result;
    },
  };
}
test("authenticated submission, owner controls, replacement history and complete worker lifecycle", async (t) => {
  const db = fakeDatabase(),
    objects = new Map(),
    accounts = {
      teacher: { uid: "teacher", email: "teacher@stpatricksschool.com" },
      other: { uid: "other", email: "other@stpatricksschool.com" },
      owner: { uid: "owner", email: C.IN_CHARGE },
      fouziya: { uid: "fouziya", email: "fouziya@stpatricksschool.com" },
    };
  let heldLookup = null;
  const admin = {
    auth: () => ({
      verifyIdToken: async (token) => {
        if (!accounts[token]) throw Error();
        return accounts[token];
      },
      getUser: async (uid) => {
        if (uid === "owner" && heldLookup) {
          const hold = heldLookup;
          heldLookup = null;
          hold.entered();
          await hold.release;
        }
        return accounts[uid];
      },
    }),
    storage: () => ({
      bucket: () => ({
        file: (path) => ({
          save: async (bytes) => objects.set(path, Buffer.from(bytes)),
          download: async () => [objects.get(path)],
          delete: async () => objects.delete(path),
        }),
      }),
    }),
  };
  const y = "years/2026-27/classes/c7";
  db.store.set(y, { name: "7th Class" });
  db.store.set(y + "/sections/green", { name: "Greenhouse" });
  db.store.set(y + "/sections/yellow", { name: "Yellowhouse" });
  db.store.set(y + "/sections/green/students/s1", {
    name: "Student One",
    roll: 1,
  });
  db.store.set(y + "/sections/green/students/s2", {
    name: "Student Two",
    roll: 2,
  });
  db.store.set("years/2026-27/exams/classGroups/class-6-9/SA1", {
    name: "Summative Assessment 1",
    subjects: ["English 1", "English 2"],
  });
  const app = express();
  app.use(express.json());
  app.use(
    "/review",
    router({ express, multer, admin, db, encryptionSecret: "unit-test-key" }),
  );
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + server.address().port + "/review";
  async function call(
    path,
    as = "teacher",
    body,
    method = body === undefined ? "GET" : "POST",
  ) {
    const headers = {};
    if (as)
      headers.Authorization = as.startsWith("worker.")
        ? "Bearer " + as
        : "Bearer " + as;
    if (body && !(body instanceof FormData))
      headers["Content-Type"] = "application/json";
    const response = await fetch(base + path, {
      method,
      headers,
      body:
        body === undefined
          ? undefined
          : body instanceof FormData
            ? body
            : JSON.stringify(body),
    });
    const value = response.headers
      .get("content-type")
      ?.includes("application/json")
      ? await response.json()
      : new Uint8Array(await response.arrayBuffer());
    return { status: response.status, value };
  }
  const context = {
    year: "2026-27",
    classId: "c7",
    sectionId: "green",
    examId: "SA1",
    subject: "English 1",
    studentId: "s1",
  };
  const jpeg = Buffer.from([255, 216, 255, 1, 2, 3]);
  function script(c = context, revision = 0, photo = jpeg) {
    const f = new FormData();
    f.append("context", JSON.stringify(c));
    f.append("replaceRevision", String(revision));
    f.append("pages", new Blob([photo], { type: "image/jpeg" }), "page.jpg");
    return f;
  }
  function paper(c = context, shared = false, revision = 0, content = "question paper") {
    const f = new FormData();
    f.append("context", JSON.stringify(c));
    f.append("shared", String(shared));
    f.append("replaceRevision", String(revision));
    f.append(
      "paper",
      new Blob(["%PDF-1.7\n" + content], { type: "application/pdf" }),
      "paper.pdf",
    );
    return f;
  }
  assert.equal(C.key("paper", context), C.key("paper", { ...context, paperSet: "1" }), "Legacy papers are Set 1");
  assert.notEqual(C.key("paper", context), C.key("paper", { ...context, paperSet: "2" }));
  assert.equal(C.key("script", context), C.key("script", { ...context, paperSet: "2" }), "One current script per student and exam");
  assert.equal((await call("/session", null)).status, 401);
  assert.equal(
    (await call("/catalog?" + new URLSearchParams(context))).value.students
      .length,
    2,
  );
  const teacherPaperContext = { ...context, subject: "English 2" };
  assert.equal((await call("/paper", "teacher", paper(teacherPaperContext))).status, 200);
  assert.equal((await call("/paper", "teacher", paper(teacherPaperContext, false, 1))).status, 200);
  assert.equal((await call("/paper", "fouziya", paper(teacherPaperContext, false, 2))).status, 403);
  assert.equal((await call("/paper", "teacher", paper(teacherPaperContext, true))).status, 403);
  assert.equal((await call("/paper", "owner", paper(teacherPaperContext, false, 2))).status, 200);
  const secondSet = { ...teacherPaperContext, paperSet: "2" };
  assert.equal((await call("/paper", "teacher", paper(secondSet))).status, 200);
  const setList = (await call("/paper?" + new URLSearchParams(teacherPaperContext))).value.papers;
  assert.deepEqual(setList.map(p => p.paperSet), ["1", "2"]);
  assert.notEqual(setList[0].id, setList[1].id);
  assert.equal((await call("/submissions", "teacher", script(teacherPaperContext))).status, 409);
  assert.equal((await call("/submissions", "teacher", script({ ...secondSet, paperSet: "3" }))).status, 409);
  assert.equal((await call("/paper/" + setList[1].id + "/delete", "other", { revision: 1 })).status, 403);
  assert.equal((await call("/paper/" + setList[1].id + "/delete", "teacher", { revision: 1 })).status, 200);
  const remainingSets = (await call("/paper?" + new URLSearchParams(teacherPaperContext))).value;
  assert.deepEqual(remainingSets.papers.map(p => p.paperSet), ["1"]);
  assert.equal(remainingSets.nextPaperSet, "3");
  assert.equal((await call("/paper", "teacher", paper(secondSet))).status, 409);
  assert.equal(
    (
      await call(
        "/submissions",
        "teacher",
        script({ ...context, studentId: "not-here" }),
      )
    ).status,
    400,
  );
  const uploaded = await call("/submissions", "teacher", script());
  assert.equal(uploaded.status, 201);
  const sid = uploaded.value.id;
  const sharedQuery = "/submissions?" + new URLSearchParams({year:context.year,classId:context.classId,sectionId:context.sectionId,includeShared:"true"});
  assert.equal((await call("/submissions","other")).value.submissions.length,0);
  assert.equal((await call("/submissions?includeShared=true","other")).value.submissions.length,0);
  const shared = (await call(sharedQuery,"other")).value.submissions.find(r=>r.id===sid);
  assert.equal(shared.canManage,false);
  assert.equal(shared.ownerUid,undefined);
  assert.deepEqual(shared.pages,[{}]);
  assert.equal((await call(sharedQuery+"&subject=Unknown","other")).value.submissions.length,0);
  assert.equal((await call(sharedQuery,"teacher")).value.submissions.find(r=>r.id===sid).canManage,true);
  assert.equal((await call(sharedQuery,"")).status,401);
  assert.equal((await call("/submissions/"+sid+"/pages/0?view=shared","other")).status,200);
  assert.equal((await call("/submissions/"+sid+"/pages?view=shared","other",{})).status,403);
  assert.equal((await call("/submissions/"+sid+"/recover?view=shared","other",{revision:1})).status,403);
  assert.equal(
    (await call("/submissions")).value.submissions[0].displayStatus,
    "awaiting_paper",
  );
  assert.equal((await call("/submissions/" + sid, "other")).status, 403);
  assert.equal(
    (await call("/submissions/" + sid + "/pages/0", "other")).status,
    403,
  );
  assert.equal(
    (await call("/submissions/" + sid + "/review", "teacher", { revision: 1 }))
      .status,
    409,
    "A teacher can request their own review once its question paper is available",
  );
  assert.equal(
    (await call("/submissions/" + sid + "/review", "other", { revision: 1 }))
      .status,
    403,
    "Teachers cannot start another teacher’s review",
  );
  assert.equal((await call("/pair", "teacher", {})).status, 403);
  assert.equal((await call("/workers/revoke", "teacher", {})).status, 403);
  assert.equal(
    (await call("/submissions/" + sid + "/clearer-images", "teacher", { revision: 1, note: "Clearer pages" })).status,
    403,
  );
  assert.equal((await call("/submissions", "teacher", script())).status, 409);
  assert.equal(
    (await call("/paper", "owner", paper(context, true))).status,
    200,
  );
  assert.equal(
    (await call("/submissions")).value.submissions[0].displayStatus,
    "pending",
  );
  const pid = (await call("/paper?" + new URLSearchParams(context), "owner"))
    .value.paper.id;
  assert.equal((await call("/paper/" + pid + "/file", "teacher")).status, 200);
  assert.equal(
    (await call("/submissions/" + sid + "/review", "owner", { revision: 1 }))
      .status,
    503,
    "No worker must not fake an AI review",
  );
  assert.equal(
    (await call("/submissions/" + sid + "/review", "teacher", { revision: 1 }))
      .status,
    503,
    "Teacher requests also require an available review computer",
  );
  const code = (await call("/pair", "owner", {})).value.code,
    pair = await call("/pair/complete", null, { code });
  let credential = pair.value.credential;
  assert.equal(pair.status, 200);
  assert.equal((await call("/pair/complete", null, { code })).status, 401);
  const modelCatalog = { models: [{ id: "test-model", name: "Model One" }, { id: "test-model-2", name: "Model Two" }], defaultModel: "test-model", ready: true };
  assert.equal((await call("/worker/catalog", "teacher", modelCatalog)).status, 401);
  assert.equal((await call("/worker/catalog", credential, modelCatalog)).status, 200);
  const teacherSession = (await call("/session", "teacher")).value;
  assert.equal(teacherSession.workerOnline, true);
  assert.deepEqual(teacherSession.models, []);
  assert.equal(teacherSession.defaultModel, "");
  assert.deepEqual((await call("/session", "owner")).value.models, modelCatalog.models);
  assert.equal(teacherSession.workers.length, 0);
  assert.equal((await call("/settings/model", "teacher", { model: "test-model-2" })).status, 403);
  assert.equal((await call("/settings/model", "owner", { model: "unknown-model" })).status, 409);
  assert.equal((await call("/settings/model", "owner", { model: "test-model" })).status, 200);
  assert.equal((await call("/submissions/" + sid + "/review", "teacher", { revision: 1, model: "unknown-model" })).status, 403);
  assert.equal(
    (await call("/submissions/" + sid + "/review", "teacher", { revision: 1 }))
      .status,
    200,
  );
  assert.equal(
    (await call("/submissions/" + sid)).value.submission.reviewRequestedBy,
    "teacher@stpatricksschool.com",
  );
  assert.equal(
    (await call("/submissions/" + sid + "/review", "teacher", { revision: 1 }))
      .status,
    409,
    "Repeated taps cannot queue the same version twice",
  );
  assert.equal((await call("/paper", "owner", paper(context, true, 1, "Queued corrected paper"))).status, 200);
  assert.equal((await call("/worker/catalog", credential, { ...modelCatalog, ready: false })).status, 200);
  assert.equal((await call("/worker/poll", credential, {})).value.job, null);
  const replacementCode = (await call("/pair", "owner", {})).value.code;
  const replacementPair = await call("/pair/complete", null, { code: replacementCode });
  credential = replacementPair.value.credential;
  assert.equal((await call("/worker/catalog", credential, modelCatalog)).status, 200);
  let job = (await call("/worker/poll", credential, {})).value.job;
  assert.equal(job.id, sid);
  assert.equal(job.requestedModel, "test-model");
  assert.equal(job.requestedWorkerId, "worker_" + credential.split(".")[1], "A replacement review computer can continue the selected-model job");
  assert.equal(job.paper.revision, 2, "A queued review picks up the latest replacement");
  assert.equal(
    (await call("/submissions", "teacher", script(context, 1))).status,
    409,
  );
  assert.equal(
    (
      await call("/worker/jobs/" + sid + "/file", credential, {
        claim: "wrong",
        page: 0,
      })
    ).status,
    409,
  );
  assert.deepEqual(
    Buffer.from(
      (
        await call("/worker/jobs/" + sid + "/file", credential, {
          claim: job.claim,
          page: 0,
        })
      ).value,
    ),
    jpeg,
  );
  assert.equal(
    (
      await call("/worker/jobs/" + sid + "/rubric", credential, {
        claim: job.claim,
        rubric,
      })
    ).status,
    200,
  );
  const superseded = job;
  assert.equal((await call("/paper", "owner", paper(context, true, 2, "Active review corrected paper"))).status, 200);
  assert.equal((await call("/worker/jobs/" + sid + "/file", credential, { claim: superseded.claim, paper: true })).status, 409);
  assert.equal((await call("/worker/jobs/" + sid + "/rubric", credential, { claim: superseded.claim, rubric })).status, 409);
  assert.equal(
    (await call("/worker/jobs/" + sid + "/complete", credential, {
      claim: superseded.claim, model: "old-paper-model", report,
    })).status,
    409,
    "A review cannot finish with a replaced paper",
  );
  assert.equal((await call("/submissions/" + sid)).value.submission.status, "queued");
  assert.equal((await call("/worker/jobs/" + sid + "/fail", credential, { claim: superseded.claim, message: "Stale completion" })).status, 409);
  job = (await call("/worker/poll", credential, {})).value.job;
  assert.equal(job.paper.revision, 3);
  assert.equal(job.paper.rubric, null, "New paper versions never reuse old marking criteria");
  assert.equal((await call("/worker/jobs/" + sid + "/rubric", credential, { claim: job.claim, rubric })).status, 200);
  const sharedJob = job;
  assert.equal((await call("/paper", "owner", paper(context, false, 0, "Section corrected paper"))).status, 200);
  assert.equal((await call("/worker/jobs/" + sid + "/file", credential, { claim: sharedJob.claim, paper: true })).status, 409);
  assert.equal((await call("/worker/jobs/" + sid + "/rubric", credential, { claim: sharedJob.claim, rubric })).status, 409);
  assert.equal((await call("/worker/jobs/" + sid + "/fail", credential, { claim: sharedJob.claim, message: "Question paper changed" })).status, 200);
  assert.equal((await call("/submissions/" + sid)).value.submission.status, "queued");
  job = (await call("/worker/poll", credential, {})).value.job;
  assert.notEqual(job.paper.id, sharedJob.paper.id, "A new section-specific paper supersedes a shared paper");
  assert.equal(job.paper.revision, 1);
  assert.equal(job.paper.rubric, null);
  assert.equal(
    Buffer.from((await call("/worker/jobs/" + sid + "/file", credential, { claim: job.claim, paper: true })).value).toString(),
    "%PDF-1.7\nSection corrected paper",
  );
  assert.equal((await call("/worker/jobs/" + sid + "/rubric", credential, { claim: job.claim, rubric })).status, 200);
  const invalid = structuredClone(report);
  invalid.questions[0].aiMarks = 99;
  assert.equal(
    (
      await call("/worker/jobs/" + sid + "/complete", credential, {
        claim: job.claim,
        model: "test-model",
        report: invalid,
      })
    ).status,
    400,
  );
  assert.equal(
    (await call("/submissions/" + sid)).value.submission.status,
    "reviewing",
  );
  assert.equal((await call("/worker/jobs/" + sid + "/complete", credential, {
    claim: job.claim, model: "wrong-model", report,
  })).status, 409, "A different model cannot be reported as the selected model");
  assert.equal(
    (
      await call("/worker/jobs/" + sid + "/complete", credential, {
        claim: job.claim,
        model: "test-model",
        report,
      })
    ).status,
    200,
  );
  const completed = (await call("/submissions/" + sid)).value.submission;
  assert.equal(completed.status, "completed");
  assert.equal(completed.report.aiTotal, 8);
  const sharedCompleted=(await call(sharedQuery,"other")).value.submissions.find(r=>r.id===sid);
  assert.equal(sharedCompleted.report.aiTotal,8);
  assert.equal(sharedCompleted.canManage,false);
  assert.equal((await call("/submissions/"+sid+"/versions/1/pages/0?view=shared","other")).status,200);
  assert.equal(completed.report.teacherTotal, 6);
  assert.equal(completed.paperOutdated, false);
  assert.equal((await call("/paper", "owner", paper(context, true, 3, "Other sections corrected paper"))).status, 200);
  assert.equal((await call("/submissions/" + sid)).value.submission.paperOutdated, false,
    "Updating a shared fallback cannot invalidate a section’s own current paper");
  assert.equal((await call("/paper", "owner", paper(context, false, 1, "Final corrected paper"))).status, 200);
  const outdated = (await call("/submissions/" + sid)).value.submission;
  assert.equal(outdated.displayStatus, "paper_updated");
  assert.equal(outdated.paperOutdated, true);
  assert.equal(outdated.report.aiTotal, 8, "Earlier reports are retained as historical results");
  assert.equal((await call("/worker/catalog", credential, {
    models: [{ id: "test-model-2", name: "Model Two" }], defaultModel: "test-model-2", ready: true,
  })).status, 200);
  assert.deepEqual((await call("/session", "owner")).value.models.map((m) => m.id), ["test-model-2"]);
  assert.equal((await call("/session", "owner")).value.defaultModel, "test-model", "Catalog refresh must not overwrite the administrator setting");
  assert.equal((await call("/submissions/" + sid + "/review", "teacher", { revision: 1, again: true })).status, 503);
  assert.equal((await call("/settings/model", "owner", { model: "test-model-2" })).status, 200);
  assert.equal((await call("/session", "owner")).value.defaultModel, "test-model-2");
  assert.equal((await call("/submissions/" + sid + "/review", "teacher", {
    revision: 1, again: true, model: "test-model",
  })).status, 403, "Teachers cannot override the configured model");
  assert.equal((await call("/submissions?status=paper_updated")).value.submissions.length, 1);
  assert.equal((await call("/submissions?status=completed")).value.submissions.length, 0);
  assert.equal(
    (await call("/submissions/" + sid + "/review", "teacher", { revision: 1 })).status,
    409,
    "A completed report requires an explicit review-again request",
  );
  assert.equal(
    (await call("/submissions/" + sid + "/review", "other", { revision: 1, again: true })).status,
    403,
    "A teacher cannot re-review another teacher’s submission",
  );
  const repeated = await Promise.all([
    call("/submissions/" + sid + "/review", "teacher", { revision: 1, again: true }),
    call("/submissions/" + sid + "/review", "teacher", { revision: 1, again: true }),
  ]);
  assert.deepEqual(repeated.map((r) => r.status).sort(), [200, 409]);
  const reviewingAgain = (await call("/submissions/" + sid)).value.submission;
  assert.equal(reviewingAgain.revision, 2);
  assert.equal(reviewingAgain.status, "queued");
  assert.equal(reviewingAgain.report, undefined);
  assert.deepEqual(reviewingAgain.pages, completed.pages, "Re-review reuses the uploaded pages");
  const earlier = (await call("/submissions/" + sid + "/history")).value.versions;
  assert.equal(earlier.length, 1);
  assert.equal(earlier[0].report.aiTotal, 8);
  assert.equal(earlier[0].archivedReason, "review_again");
  assert.equal(earlier[0].paperRevision, completed.paperRevision);
  assert.equal(earlier[0].model, "test-model");
  assert.equal(earlier[0].paperOutdated, true);
  assert.equal((await call("/submissions/" + sid + "/history", "other")).status, 403);
  const againJob = (await call("/worker/poll", credential, {})).value.job;
  assert.equal(againJob.revision, 2);
  assert.equal((await call("/paper/" + againJob.paper.id + "/delete", "owner", { revision: againJob.paper.revision })).status, 409);
  assert.equal(againJob.requestedModel, "test-model-2");
  assert.equal(againJob.paper.revision, 2, "Re-review uses only the final corrected question paper");
  assert.equal(againJob.paper.rubric, null);
  assert.equal((await call("/worker/jobs/" + sid + "/rubric", credential, { claim: againJob.claim, rubric })).status, 200);
  const upgradedRubric = await call("/worker/jobs/" + sid + "/rubric", credential, { claim: againJob.claim, rubricVersion:"visual-teacher-v2", rubric:{...rubric,paperReview:["Clear paper"]} });
  assert.equal(upgradedRubric.status,200);
  assert.equal(upgradedRubric.value.rubricVersion,"visual-teacher-v2");
  assert.deepEqual(upgradedRubric.value.rubric.paperReview,["Clear paper"]);
  const contentRubric={...rubric,printedDescriptiveTotal:12,inventory:{printedPaperTotal:12,separateMarks:0,scopeEvidence:"All questions answered in the booklet",coverageIncomplete:false,choiceGroups:[],questions:rubric.questions.map(({number,maxMarks,choiceGroup})=>({number,maxMarks,choiceGroup}))}};
  const contentCriteria=await call("/worker/jobs/"+sid+"/rubric",credential,{claim:againJob.claim,rubricVersion:"visual-teacher-v9",rubric:contentRubric});
  assert.equal(contentCriteria.status,200);
  assert.equal(contentCriteria.value.rubricVersion,"visual-teacher-v9");
  assert.equal(
    (await call("/worker/jobs/" + sid + "/complete", credential, {
      claim: job.claim, model: "stale-model", report,
    })).status,
    409,
    "The earlier review’s claim cannot overwrite a new review",
  );
  assert.equal(
    (await call("/worker/jobs/" + sid + "/fail", credential, {
      claim: againJob.claim, message: "Temporary connection error",
    })).status,
    200,
  );
  assert.equal((await call("/submissions/" + sid)).value.submission.status, "failed");
  assert.equal((await call("/submissions/" + sid + "/history")).value.versions[0].report.aiTotal, 8);
  assert.equal((await call("/submissions/" + sid + "/review", "teacher", { revision: 2 })).status, 200);
  const retryJob = (await call("/worker/poll", credential, {})).value.job;
  assert.equal(retryJob.paper.visualRubricV9.version,"visual-teacher-v9");
  const freshReport = structuredClone(report);
  freshReport.questions[0].aiMarks = 2;
  freshReport.summary = "Second independent review.";
  assert.equal(
    (await call("/worker/jobs/" + sid + "/complete", credential, {
      claim: retryJob.claim, model: "test-model-2", report: {...freshReport,rubricVersion:"visual-teacher-v9"},
    })).status,
    200,
  );
  assert.equal((await call("/submissions/" + sid)).value.submission.report.aiTotal, 7);
  assert.equal((await call("/submissions/" + sid)).value.submission.report.rubricVersion,"visual-teacher-v9");
  assert.equal((await call("/submissions/" + sid)).value.submission.paperOutdated, false);
  const replacementJpeg=Buffer.from([255,216,255,9,8,7]);
  const replacements = await Promise.all([
    call("/submissions", "teacher", script(context, 2,replacementJpeg)),
    call("/submissions", "teacher", script(context, 2,replacementJpeg)),
  ]);
  assert.deepEqual(replacements.map((r) => r.status).sort(), [201, 409]);
  assert.deepEqual(Buffer.from((await call("/submissions/"+sid+"/pages/0")).value),replacementJpeg);
  assert.deepEqual(Buffer.from((await call("/submissions/"+sid+"/versions/2/pages/0")).value),jpeg,"An earlier report opens the original image even after replacement");
  assert.equal((await call("/submissions/"+sid+"/versions/2/pages/0","other")).status,403);
  assert.equal((await call("/submissions/"+sid+"/versions/2/pages/0?view=shared","other")).status,404);
  assert.equal((await call("/submissions/"+sid+"/versions/99/pages/0")).status,404);
  assert.equal((await call("/submissions/"+sid+"/versions/2/pages/99")).status,404);
  assert.equal(
    (await call("/submissions/" + sid + "/history")).value.versions[0].report
      .aiTotal,
    7,
  );
  assert.equal(
    (await call("/submissions/" + sid + "/review", "owner", { revision: 3 }))
      .status,
    200,
    "The Academic In-charge retains access to all teachers’ reviews",
  );
  assert.equal(
    (
      await call(
        "/submissions",
        "teacher",
        script({ ...context, subject: "English 2" }),
      )
    ).status,
    201,
  );
  assert.equal(
    (
      await call(
        "/submissions",
        "other",
        script({ ...context, studentId: "s2" }),
      )
    ).status,
    201,
  );
  assert.equal((await call("/submissions")).value.submissions.length, 2);
  assert.equal(
    (await call("/submissions", "owner")).value.submissions.length,
    3,
  );
  const extraSet = { ...teacherPaperContext, paperSet: "3" };
  assert.equal((await call("/paper", "teacher", paper(extraSet))).status, 200);
  const extraPaper = (await call("/paper?" + new URLSearchParams(extraSet))).value.paper;
  const pendingScript = (await call("/submissions")).value.submissions.find(r => r.context.subject === "English 2");
  assert.equal((await call("/paper/" + setList[0].id + "/delete", "teacher", { revision: 3 })).status, 409);
  assert.equal((await call("/submissions/" + pendingScript.id + "/paper-set", "teacher", { revision: pendingScript.revision, paperSet: "3" })).status, 200);
  const reassigned = (await call("/submissions/" + pendingScript.id)).value.submission;
  assert.equal(reassigned.context.paperSet, "3");
  assert.deepEqual(reassigned.pages, pendingScript.pages);
  assert.equal((await call("/paper/" + setList[0].id + "/delete", "teacher", { revision: 3 })).status, 200);
  assert.equal((await call("/paper/" + extraPaper.id + "/delete", "teacher", { revision: 1 })).status, 409);
  let releaseLookup, enteredLookup;
  const entered = new Promise((resolve) => {
    enteredLookup = resolve;
  });
  heldLookup = {
    entered: enteredLookup,
    release: new Promise((resolve) => {
      releaseLookup = resolve;
    }),
  };
  const pollDuringRevocation = call("/worker/poll", credential, {});
  await entered;
  assert.equal((await call("/workers/revoke", "owner", {})).status, 200);
  releaseLookup();
  assert.equal(
    (await pollDuringRevocation).status,
    401,
    "A stale heartbeat cannot undo the in-charge’s revocation",
  );
  assert.equal((await call("/worker/poll", credential, {})).status, 401);
  for (const bytes of objects.values())
    assert(
      !bytes.subarray(0, 5).equals(Buffer.from("%PDF-")),
      "Question papers are encrypted at rest",
    );
  for (const value of db.store.values())
    if (value.kind)
      assert(
        !JSON.stringify(value).includes("Student One"),
        "Student data is encrypted at rest",
      );
});
async function appendFixture(t,{status="completed",pageCount=2,existingBytes}={}) {
  const db=fakeDatabase(),objects=new Map(),secret="append-pages-test-key",box=C.sealBox(secret),
    jpeg=Buffer.from([255,216,255,1,2,3]),id="script_append_test",
    accounts={teacher:{uid:"teacher",email:"teacher@stpatricksschool.com"},other:{uid:"other",email:"other@stpatricksschool.com"},owner:{uid:"owner",email:C.IN_CHARGE}};
  const pages=Array.from({length:pageCount},(_,i)=>{
    const path="descriptive-review/v1/existing-"+i;
    objects.set(path,box.seal(jpeg,path));
    return {path,type:"image/jpeg",name:"page-"+i+".jpg",size:i===0&&existingBytes!==undefined?existingBytes:jpeg.length};
  });
  const original={id,kind:"script",ownerUid:"teacher",submittedBy:accounts.teacher.email,context:{year:"2026-27",classId:"c7",sectionId:"green",examId:"SA1",subject:"English 1",studentId:"s1",paperSet:"2"},revision:1,status,pages,submittedAt:1,updatedAt:2,
    ...(status==="completed"?{report:C.validateReport(structuredClone(report),C.validateRubric(rubric),pageCount),reviewedAt:2,model:"test-model"}:{}),requestedModel:"test-model",requestedWorkerId:"old-worker",claim:"old-claim",leaseUntil:123};
  db.store.set("campusDescriptiveReviewsV1/"+id,{kind:"script",ownerUid:"teacher",status,sealed:box.seal(Buffer.from(JSON.stringify(original)),id).toString("base64")});
  const admin={auth:()=>({verifyIdToken:async token=>{if(!accounts[token])throw Error();return accounts[token];},getUser:async uid=>accounts[uid]}),storage:()=>({bucket:()=>({file:path=>({save:async bytes=>objects.set(path,Buffer.from(bytes)),download:async()=>[objects.get(path)],delete:async()=>objects.delete(path)})})})};
  const app=express();app.use(express.json());app.use("/review",router({express,multer,admin,db,encryptionSecret:secret}));
  const server=app.listen(0,"127.0.0.1");await new Promise(resolve=>server.once("listening",resolve));t.after(()=>server.close());
  async function rootCall(path,as="teacher",body){
    const json=body!==undefined&&!(body instanceof FormData);
    const response=await fetch("http://127.0.0.1:"+server.address().port+"/review"+path,{method:body===undefined?"GET":"POST",headers:{Authorization:"Bearer "+as,...(json?{"Content-Type":"application/json"}:{})},body:json?JSON.stringify(body):body});
    return {status:response.status,value:response.headers.get("content-type")?.includes("application/json")?await response.json():Buffer.from(await response.arrayBuffer())};
  }
  const call=(path,as="teacher",body)=>rootCall("/submissions/"+id+path,as,body);
  function put(record){db.store.set("campusDescriptiveReviewsV1/"+record.id,{kind:record.kind,ownerUid:record.ownerUid||"",status:record.status||"",sealed:box.seal(Buffer.from(JSON.stringify(record)),record.id).toString("base64")});}
  function get(recordId){const row=db.store.get("campusDescriptiveReviewsV1/"+recordId);return row?JSON.parse(box.open(Buffer.from(row.sealed,"base64"),recordId).toString()):null;}
  function upload(revision=1,count=1,type="image/jpeg"){
    const form=new FormData();form.append("revision",String(revision));
    for(let i=0;i<count;i++)form.append("pages",new Blob([type==="image/jpeg"?jpeg:Buffer.from("%PDF-1.7")],{type}),"added-"+i+".jpg");
    return form;
  }
  return {call,rootCall,put,get,upload,original,objects,jpeg};
}

test("report validation keeps bounded evidence and revision feedback and rejects marks without images",()=>{
 const raw=structuredClone(report);Object.assign(raw.questions[0],{mappingStatus:"content_matched",numberingIssue:"alternative_missing",matchBasis:"Distinctive answer content",topic:"Condensation",creditSummary:"Correct state change",nextStep:"Explain cooling"});
 Object.assign(raw.questions[1],{aiMarks:null,verificationIssue:"missing_page",neededEvidence:"The continuation after page 1 is not visible"});
 raw.reviewStrategy="affected_questions";raw.reviewedQuestions=["1","1","unrelated"];
 const saved=C.validateReport(raw,C.validateRubric(rubric),1);
 assert.equal(saved.questions[0].mappingStatus,"content_matched");
 assert.equal(saved.questions[0].numberingIssue,"alternative_missing");
 assert.equal(saved.questions[0].topic,"Condensation");
 assert.equal(saved.questions[1].verificationIssue,"missing_page");
 assert.match(saved.questions[1].neededEvidence,/continuation/);
 assert.deepEqual(saved.reviewedQuestions,["1"]);
 raw.questions[0].pages=[];
 assert.throws(()=>C.validateReport(raw,C.validateRubric(rubric),1),/supporting answer image/);
 raw.questions[0].pages=[1];raw.questions[0].topic="x".repeat(200);raw.questions[1].verificationIssue="invented";
 const bounded=C.validateReport(raw,C.validateRubric(rubric),1);
 assert.equal(bounded.questions[0].topic.length,160);
 assert.equal(bounded.questions[1].verificationIssue,"verification_incomplete");
});

test("reference provenance survives saved criteria and reports while unsafe links are excluded",()=>{
 const online={title:"Official SCERT reference",url:"https://scert.telangana.gov.in/PDF/publication/moduls/HIN_HB_X.pdf",pages:[],basis:"online_reference_search",verifiedAt:"2026-12-02"},note={...online,pages:[46],basis:"verified_reference_note"};
 const criteria=C.validateRubric({...rubric,questions:rubric.questions.map((q,i)=>({...q,sourceReferences:i?[note]:[online,{...online,url:"javascript:alert(1)"},{...online,url:"https://ncert.nic.in.attacker.test/fake"}]}))});
 assert.equal(criteria.questions[0].sourceReferences.length,1);assert.deepEqual(criteria.questions[0].sourceReferences[0].pages,[]);
 const result=C.validateReport({...report,questions:report.questions.map(q=>({...q,referenceSources:[{...online,url:"https://ncert.nic.in/forged.pdf"}]}))},criteria,1);
 assert.equal(result.questions[0].referenceSources[0].url,online.url,"Report links come from the independently verified criteria");
 assert.deepEqual(result.questions[1].referenceSources[0].pages,[46]);
 assert.equal(result.questions[1].referenceSources[0].basis,"verified_reference_note");
});

test("student corrections are retained only for verified assessed deductions",()=>{
 const raw=structuredClone(report),correction={creditSummary:"You explained the sacrifices.",deductionReason:"You did not connect them to Mandela's role.",correctAnswer:"Mandela represented their collective struggle.",correctionType:"complete_answer",correctionVerified:true,nextStep:"Connect the person with the event."};
 Object.assign(raw.questions[0],correction);
 const criteria=C.validateRubric(rubric),saved=C.validateReport(raw,criteria,1);
 assert.equal(saved.questions[0].aiMarks,3);assert.equal(saved.questions[0].correctAnswer,correction.correctAnswer);assert.equal(saved.questions[0].correctionType,"complete_answer");
 raw.questions[0].correctionVerified=false;
 assert.equal(C.validateReport(raw,criteria,1).questions[0].correctAnswer,"");
 raw.questions[0].correctionVerified=true;raw.questions[0].reviewPending=true;
 assert.equal(C.validateReport(raw,criteria,1).questions[0].correctAnswer,"");
 raw.questions[0].reviewPending=false;raw.questions[0].aiMarks=4;
 const full=C.validateReport(raw,criteria,1).questions[0];assert.equal(full.deductionReason,"");assert.equal(full.correctAnswer,"");assert.equal(full.nextStep,"");
 raw.questions[0].aiMarks=3;raw.questions[0].correctionType="invented";
 assert.equal(C.validateReport(raw,criteria,1).questions[0].correctAnswer,"");
 raw.questions[0].correctionType="corrected_work";raw.questions[0].correctAnswer="x".repeat(4500);raw.questions[0].deductionReason="y".repeat(1500);
 const bounded=C.validateReport(raw,criteria,1).questions[0];assert.equal(bounded.correctAnswer.length,4000);assert.equal(bounded.deductionReason.length,1200);
 const blocked={...criteria,questions:criteria.questions.map((q,i)=>i?q:{...q,requiresManual:true})};
 assert.equal(C.validateReport(raw,blocked,1).questions[0].correctAnswer,"");
});

async function pendingFixture(t){
 const f=await appendFixture(t),crypto=require("node:crypto"),uuid=crypto.randomUUID(),token="test-worker-token",workerId="worker_"+uuid,credential="worker."+uuid+"."+token;
 const criteria=C.validateRubric(rubric),paperId=C.key("paper",f.original.context),current=structuredClone(f.original);
 current.report={...C.validateReport({...report,questions:report.questions.map((q,i)=>({...q,aiMarks:i?null:3,reviewPending:false,mappingStatus:"numbered",matchBasis:"Number and content match"}))},criteria,2),rubricVersion:"visual-teacher-v9"};
 current.paperId=paperId;current.paperRevision=1;delete current.claim;delete current.leaseUntil;
 f.put(current);f.put({id:paperId,kind:"paper",ownerUid:"teacher",context:current.context,revision:1,file:{path:"question-paper",type:"application/pdf",name:"paper.pdf"},visualRubricV9:{version:"visual-teacher-v9",rubric:criteria}});
 f.put({id:workerId,kind:"worker",ownerUid:"owner",tokenHash:crypto.createHash("sha256").update(token).digest("hex"),expiresAt:Date.now()+86400000,lastSeen:Date.now(),modelSelectionSupported:true,models:[{id:"test-model",name:"Test model"}],defaultModel:"test-model",ready:true});
 return {...f,credential,workerId,paperId,current};
}

test("pending-question API requires a current worker and protects retained marks on completion",async t=>{
 const f=await pendingFixture(t),body={revision:1,again:true,pendingOnly:true};
 assert.equal((await f.call("/review","teacher",body)).status,503,"Older workers cannot run pending-only jobs");
 const catalog={models:[{id:"test-model",name:"Test model"}],defaultModel:"test-model",ready:true,reviewMethodology:"visual-teacher-v9"};
 assert.equal((await f.rootCall("/worker/catalog",f.credential,catalog)).status,200);
 assert.equal((await f.call("/review","other",body)).status,403);
 assert.equal((await f.call("/review","teacher",{...body,revision:0})).status,409);
 assert.equal((await f.call("/review","teacher",body)).status,200);
 assert.equal((await f.call("/history")).value.versions[0].report.aiSubtotal,3);
 // An older instance publishing again must clear its advertised capability.
 const {reviewMethodology,...oldCatalog}=catalog;
 await f.rootCall("/worker/catalog",f.credential,oldCatalog);
 assert.equal((await f.rootCall("/worker/poll",f.credential,{})).value.job,null);
 await f.rootCall("/worker/catalog",f.credential,catalog);
 const job=(await f.rootCall("/worker/poll",f.credential,{})).value.job;
 assert.equal(job.requiredMethodology,"visual-teacher-v9");
 assert.equal(job.recheckFromRevision,1);
 assert.equal(job.recheckBaseline.report.questions[0].aiMarks,3);
 const result={...report,rubricVersion:"visual-teacher-v9",reviewStrategy:"affected_questions",reviewedQuestions:["2"],questions:report.questions.map((q,i)=>({...q,aiMarks:i?8:4}))};
 const complete=()=>f.rootCall("/worker/jobs/"+job.id+"/complete",f.credential,{claim:job.claim,model:"test-model",report:result});
 assert.equal((await complete()).status,409,"Confirmed question 1 may not change outside the recheck scope");
 result.questions[0].aiMarks=3;result.reviewedQuestions=[];
 assert.equal((await complete()).status,409,"The pending question must be checked");
 result.reviewedQuestions=["2"];
 assert.equal((await complete()).status,200);
 const after=(await f.call("")).value.submission;
 assert.equal(after.revision,2);assert.equal(after.report.aiTotal,11);
 assert.equal(after.report.questions[0].aiMarks,3);
 assert.equal(after.report.reviewStrategy,"affected_questions");
 assert.equal((await f.call("/review","teacher",{...body,revision:2})).status,409,"A final report has no pending scope");
});

test("a pending recheck refuses changed source images, paper or model settings",async t=>{
 const catalog={models:[{id:"test-model",name:"Test model"}],defaultModel:"test-model",ready:true,reviewMethodology:"visual-teacher-v9"};
 for(const change of ["paper","model","coverage"]){
  const f=await pendingFixture(t);await f.rootCall("/worker/catalog",f.credential,catalog);
  const current=f.get(f.original.id);
  if(change==="paper")current.paperRevision=2;
  if(change==="model")current.model="other-model";
  if(change==="coverage")current.report.coverageIncomplete=true;
  f.put(current);
  assert.equal((await f.call("/review","teacher",{revision:1,again:true,pendingOnly:true})).status,409);
 }
 const f=await pendingFixture(t);await f.rootCall("/worker/catalog",f.credential,catalog);
 await f.call("/review","teacher",{revision:1,again:true,pendingOnly:true});
 const archived=f.get(f.original.id+"_v1");archived.pages[0].path="replacement-image";f.put(archived);
 assert.equal((await f.rootCall("/worker/poll",f.credential,{})).value.job,null);
 const failed=(await f.call("")).value.submission;
 assert.equal(failed.status,"failed");assert.match(failed.failure,/full review/);
});

test("expired reviews expose recovery and restart once with the same saved pages and revision",async t=>{
 const f=await pendingFixture(t),old=f.get(f.original.id);
 old.status="reviewing";old.claim="old-claim";old.workerId=f.workerId;old.leaseUntil=Date.now()-1000;old.attempts=3;delete old.report;f.put(old);
 const shown=(await f.call("")).value.submission;
 assert.equal(shown.status,"reviewing");assert.equal(shown.displayStatus,"failed");assert.equal(shown.reviewLeaseExpired,true);
 assert.equal(shown.reviewLastContactAt,old.leaseUntil-10*60000);
 const listed=(await f.rootCall("/submissions?status=failed")).value.submissions;
 assert.equal(listed.length,1);assert.equal(listed[0].reviewLeaseExpired,true);
 assert.equal((await f.call("/recover","other",{revision:1})).status,403);
 assert.equal((await f.call("/recover","teacher",{revision:0})).status,409);
 const attempts=await Promise.all([f.call("/recover","teacher",{revision:1}),f.call("/recover","teacher",{revision:1})]);
 assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409]);
 const queued=(await f.call("")).value.submission;
 assert.equal(queued.status,"queued");assert.equal(queued.revision,1);assert.equal(queued.attempts,0);
 assert.deepEqual(queued.pages,old.pages);assert.equal(queued.paperId,old.paperId);assert.equal(queued.requestedModel,old.requestedModel);
 assert.equal(queued.claim,undefined);assert.equal(queued.leaseUntil,undefined);
 assert.equal((await f.call("/history")).value.versions.length,0);
 assert.deepEqual((await f.call("/pages/0")).value,f.jpeg);
 assert.equal((await f.rootCall("/worker/jobs/"+old.id+"/heartbeat",f.credential,{claim:"old-claim"})).status,409);
 const job=(await f.rootCall("/worker/poll",f.credential,{})).value.job;
 assert.equal(job.id,old.id);assert.equal(job.attempts,1);assert.notEqual(job.claim,"old-claim");
 for(const route of ["heartbeat","complete","fail"])
  assert.equal((await f.rootCall("/worker/jobs/"+old.id+"/"+route,f.credential,{claim:"old-claim",model:"test-model",report,message:"old failure"})).status,409,"A late "+route+" from the stopped run cannot change the new claim");
 assert.equal((await f.rootCall("/worker/jobs/"+old.id+"/heartbeat",f.credential,{claim:job.claim})).status,200);
 const active=(await f.call("")).value.submission;
 assert.equal(active.displayStatus,"reviewing");assert.equal(active.reviewLeaseExpired,false);
 assert(Date.now()-active.reviewLastContactAt<5000);
 assert.equal((await f.call("/recover","owner",{revision:1})).status,409,"A current heartbeat protects an active run");
});

test("a missing lease is recoverable and a completed report cannot be restarted through recovery",async t=>{
 for(const missing of [undefined,null]){
  const f=await pendingFixture(t),old=f.get(f.original.id);old.status="reviewing";old.leaseUntil=missing;old.attempts=0;delete old.report;f.put(old);
  assert.equal((await f.call("")).value.submission.reviewLeaseExpired,true);
  const job=(await f.rootCall("/worker/poll",f.credential,{})).value.job;
  assert.equal(job.id,old.id,"The worker automatically reclaims legacy jobs with no valid lease");
 }
 const f=await pendingFixture(t),before=(await f.call("")).value.submission;
 assert.equal((await f.call("/recover","owner",{revision:1})).status,409);
 assert.deepEqual((await f.call("")).value.submission.report,before.report);
 const active=f.get(f.original.id);active.status="reviewing";active.leaseUntil=Date.now()+600000;delete active.report;f.put(active);
 assert.equal((await f.call("/recover","teacher",{revision:1})).status,409);
 assert.equal(f.get(active.id).leaseUntil,active.leaseUntil);
});

test("Add Pages retains existing images, student, owner, paper set and earlier report",async t=>{
  const f=await appendFixture(t);
  assert.equal((await f.call("/pages","other",f.upload())).status,403);
  const result=await f.call("/pages","teacher",f.upload());
  assert.equal(result.status,201);
  assert.equal(result.value.pageCount,3);
  const current=(await f.call("")).value.submission;
  assert.deepEqual(current.pages.slice(0,2),f.original.pages);
  assert.deepEqual(current.context,f.original.context);
  assert.equal(current.ownerUid,"teacher");
  assert.equal(current.submittedBy,f.original.submittedBy);
  assert.equal(current.revision,2);
  assert.equal(current.status,"pending");
  for(const key of ["report","reviewedAt","model","claim","leaseUntil","requestedModel","requestedWorkerId"])assert.equal(current[key],undefined);
  assert.deepEqual((await f.call("/pages/0")).value,f.jpeg);
  assert.deepEqual((await f.call("/pages/2")).value,f.jpeg);
  const history=(await f.call("/history")).value.versions;
  assert.equal(history.length,1);
  assert.equal(history[0].archivedReason,"pages_added");
  assert.equal(history[0].report.aiTotal,f.original.report.aiTotal);
  assert.equal(f.objects.size,3);
  assert.equal((await f.call("/pages","owner",f.upload(2))).status,201);
  const ownerUpdated=(await f.call("")).value.submission;
  assert.equal(ownerUpdated.pages.length,4);
  assert.equal(ownerUpdated.ownerUid,"teacher");
});

test("concurrent Add Pages requests append once and clean up only rejected new uploads",async t=>{
  const f=await appendFixture(t,{status:"pending"});
  const results=await Promise.all([f.call("/pages","teacher",f.upload()),f.call("/pages","teacher",f.upload())]);
  assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);
  const current=(await f.call("")).value.submission;
  assert.equal(current.pages.length,3);
  assert.equal(current.revision,2);
  assert.equal(f.objects.size,3,"Rejected request leaves no orphan image or deletion of existing pages");
  assert.equal((await f.call("/pages","teacher",f.upload())).status,409);
  assert.deepEqual((await f.call("/pages/0")).value,f.jpeg);
});

test("Add Pages enforces cumulative page and size limits and validates image content",async t=>{
  const full=await appendFixture(t,{pageCount:30});
  assert.equal((await full.call("/pages","teacher",full.upload())).status,400);
  assert.equal(full.objects.size,30);
  const large=await appendFixture(t,{pageCount:1,existingBytes:28*1024*1024-1});
  assert.equal((await large.call("/pages","teacher",large.upload())).status,400);
  assert.equal(large.objects.size,1);
  const normal=await appendFixture(t);
  assert.equal((await normal.call("/pages","teacher",normal.upload(1,0))).status,400);
  assert.equal((await normal.call("/pages","teacher",normal.upload(1,1,"application/pdf"))).status,400);
  assert.equal(normal.objects.size,2);
  assert.equal((await normal.call("")).value.submission.revision,1);
});

test("Add Pages cannot alter queued or reviewing submissions",async t=>{
  for(const status of ["queued","reviewing"]){
    const f=await appendFixture(t,{status});
    assert.equal((await f.call("/pages","owner",f.upload())).status,409);
    const current=(await f.call("")).value.submission;
    assert.equal(current.status,status);
    assert.equal(current.revision,1);
    assert.equal(current.pages.length,2);
    assert.equal(f.objects.size,2);
  }
});

test("Section Tools placement is immediately after OMR and carries selected context", () => {
  const fs = require("node:fs"),
    html = fs.readFileSync(
      require("node:path").join(__dirname, "../students.html"),
      "utf8",
    );
  assert.match(
    html,
    /id="omrScannerBtn">OMR Scanner<\/button>\s*<button[^>]*id="descriptiveReviewBtn"/,
  );
  assert.match(
    html,
    /year: academicYear, classId: currentClassId, sectionId: currentSectionId/,
  );
});

test(
  "multipart files survive Firebase raw-body parsing and keep the authenticated request",
  { timeout: 5000 },
  async (t) => {
    const app = express();
    app.use(async (req, res, next) => {
      req.user = { uid: "teacher" };
      if (req.url.startsWith("/cloud")) {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        req.rawBody = Buffer.concat(chunks);
      }
      next();
    });
    const upload = C.withRawBodyUpload(
      multer({
        storage: multer.memoryStorage(),
        limits: { fileSize: 20 },
      }).array("pages", 2),
    );
    for (const route of ["/ordinary", "/cloud"])
      app.post(route, upload, (req, res) =>
        res.json({
          uid: req.user.uid,
          context: req.body.context,
          data: req.files.map((f) => f.buffer.toString("hex")),
        }),
      );
    app.use((err, req, res, next) =>
      res.status(400).json({ error: err.code || err.message }),
    );
    const server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    t.after(() => server.close());
    for (const route of ["/ordinary", "/cloud"]) {
      const f = new FormData();
      f.append("context", "selected student");
      f.append(
        "pages",
        new Blob([Buffer.from([255, 216, 255, 1])]),
        "answer.jpg",
      );
      const r = await fetch(
        "http://127.0.0.1:" + server.address().port + route,
        { method: "POST", body: f },
      );
      assert.equal(r.status, 200);
      assert.deepEqual(await r.json(), {
        uid: "teacher",
        context: "selected student",
        data: ["ffd8ff01"],
      });
    }
    const oversized = new FormData();
    oversized.append("pages", new Blob([Buffer.alloc(21)]), "too-large.jpg");
    const r = await fetch(
      "http://127.0.0.1:" + server.address().port + "/cloud",
      { method: "POST", body: oversized },
    );
    assert.equal(r.status, 400);
    assert.equal((await r.json()).error, "LIMIT_FILE_SIZE");
  },
);

test("v4 backend rejects shortened written-paper rubrics and keeps unreadable known questions unscored", () => {
  const options={allowIncomplete:true,requireInventory:true};
  const inventory={printedPaperTotal:12,separateMarks:0,scopeEvidence:"Answer all questions in the answer booklet",coverageIncomplete:false,printedCount:2,choiceGroups:[],questions:[{number:"1",maxMarks:4,choiceGroup:null},{number:"2",maxMarks:8,choiceGroup:null,unreadable:true}]};
  const full={...rubric,printedDescriptiveTotal:12,inventory,coverageIncomplete:false,questions:[rubric.questions[0],{...rubric.questions[1],requiresManual:true}]};
  assert.throws(()=>C.validateRubric({...full,maxTotal:4,questions:full.questions.slice(0,1)},options),/coverage differs/);
  assert.throws(()=>C.validateRubric({...full,printedDescriptiveTotal:4},options),/maximum/);
  const verified=C.validateRubric(full,options);
  const assessed=C.validateReport(report,verified,1);
  assert.equal(assessed.maxTotal,12);
  assert.equal(assessed.questions.length,2);
  assert.equal(assessed.questions[1].aiMarks,null);
  assert.match(assessed.questions[1].reason,/marking criteria remain unverified/);
  assert.match(assessed.questions[1].reason,/Five correct points/);
  assert.equal(assessed.questions[1].evidence,"Point B");
  assert.equal(assessed.aiTotal,null);
  assert.equal(assessed.aiSubtotal,3);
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
test("backend validates English main-question count independently of subpart rows and alternatives", () => {
  for (const split of [false,true]) {
    const r=englishStructure(split);
    const inventory={printedPaperTotal:100,printedDescriptiveTotal:100,separateMarks:0,scopeEvidence:"37 main questions, all written, Q35–37 have OR alternatives",printedCount:37,printedCountBasis:"main",coverageIncomplete:false,paperIssues:[],questions:r.questions.map(({number,maxMarks,choiceGroup})=>({number,maxMarks,choiceGroup})),choiceGroups:r.choiceGroups};
    const raw={...r,inventory,printedDescriptiveTotal:100,coverageIncomplete:false};
    const opts={allowIncomplete:true,requireInventory:true};
    const verified=C.validateRubric(raw,opts);
    const result=C.validateReport({ ...report,questions:r.questions.map(q=>({number:q.number,counted:!q.choiceGroup||q.number.endsWith("A"),aiMarks:q.maxMarks,teacherMarks:null,pages:[1],reason:"Correct answer",evidence:"Visible work"}))},verified,1);
    assert.equal(result.aiTotal,100);
    assert.throws(()=>C.validateRubric({...raw,inventory:{...inventory,printedCount:38}},opts),/Printed question count/);
    const incomplete=C.validateRubric({...raw,coverageIncomplete:true,paperIssues:["Printed count requires verification."],inventory:{...inventory,coverageIncomplete:true,printedCount:38}},opts);
    const partial=C.validateReport({...report,questions:result.questions},incomplete,1);
    assert.equal(partial.aiTotal,null);
    assert.equal(partial.aiSubtotal,100);
    assert.equal(partial.maxTotal,100);
    assert(partial.provisional);
  }
});

test("printed exam maximum remains separate from assessed subset in adaptive reports",()=>{
 const r={maxTotal:4,questions:[rubric.questions[0]],choiceGroups:[],coverageIncomplete:true,printedDescriptiveTotal:12,paperIssues:["Other questions require verification."]};
 const inventory={printedPaperTotal:12,printedDescriptiveTotal:12,separateMarks:0,scopeEvidence:"All written",coverageIncomplete:true,paperIssues:r.paperIssues,questions:r.questions.map(({number,maxMarks,choiceGroup})=>({number,maxMarks,choiceGroup})),choiceGroups:[]};
 const verified=C.validateRubric({...r,inventory},{allowIncomplete:true,requireInventory:true});
 const result=C.validateReport({...report,questions:report.questions.slice(0,1)},verified,1);
 assert.equal(result.printedPaperTotal,12);assert.equal(result.assessedMaximum,4);assert.equal(result.aiTotal,null);
});

test("all unscored answers are unavailable, while genuine assessed zero remains a score",()=>{
 const verified=C.validateRubric(rubric);
 const unscored={...report,questions:report.questions.map(q=>({...q,aiMarks:null}))};
 const result=C.validateReport(unscored,verified,1);
 assert(result.assessmentUnavailable);
 assert(result.provisional);
 assert.equal(result.aiTotal,null);
 assert.match(result.summary,/not a zero score/);
 const zero=C.validateReport({...unscored,questions:unscored.questions.map(q=>({...q,aiMarks:0}))},verified,1);
 assert.equal(zero.aiTotal,0);
 assert.equal(zero.assessmentUnavailable,false);
});

test("retained initial marks remain provisional until senior verification",()=>{
 const verified=C.validateRubric(rubric);
 const raw={...report,questions:report.questions.map((q,i)=>({...q,reviewPending:i===0}))};
 const result=C.validateReport(raw,verified,1);
 assert.equal(result.questions[0].reviewPending,true);
 assert.equal(result.aiTotal,null);
 assert.equal(result.provisional,true);
 assert.equal(result.assessmentUnavailable,false);
});
