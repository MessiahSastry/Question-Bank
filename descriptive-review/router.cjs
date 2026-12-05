"use strict";
const crypto = require("node:crypto");
const C = require("./core.cjs");
const random = () => crypto.randomBytes(32).toString("base64url");
const digest = (s) => crypto.createHash("sha256").update(s).digest("hex");
const REVIEW_LEASE_MS = 10 * 60000;
const leaseExpired = (script) => !Number.isFinite(script.leaseUntil) || script.leaseUntil <= Date.now();
module.exports = function createReviewRouter({
  express,
  multer,
  admin,
  db,
  encryptionSecret,
  bucketName,
}) {
  const router = express.Router(),
    box = C.sealBox(encryptionSecret),
    records = db.collection("campusDescriptiveReviewsV1");
  const bucket = admin
    .storage()
    .bucket(bucketName || "stpatricks-questionbank.firebasestorage.app");
  const asyncRoute = (fn) => (req, res, next) =>
    Promise.resolve(fn(req, res)).catch(next);
  const encode = (r) => {
    const bytes = Buffer.from(JSON.stringify(r));
    if (bytes.length > 700000) C.fail("Review is too large to save.");
    return {
      kind: r.kind,
      ownerUid: r.ownerUid || "",
      status: r.status || "",
      updatedAt: r.updatedAt || Date.now(),
      sealed: box.seal(bytes, r.id).toString("base64"),
    };
  };
  const decode = (s) =>
    s.exists
      ? JSON.parse(
          box.open(Buffer.from(s.data().sealed, "base64"), s.id).toString(),
        )
      : null;
  const read = async (id) => decode(await records.doc(id).get());
  const write = (r) => records.doc(r.id).set(encode(r));
  const transaction = async (id, fn) =>
    db.runTransaction(async (tx) => {
      const ref = records.doc(id),
        old = decode(await tx.get(ref));
      const next = await fn(old, tx);
      if (next) tx.set(ref, encode(next));
      return next;
    });
  const owner = (req) => {
    if (!C.isInCharge(req.user))
      C.fail("Only the Academic In-charge can perform this action.", 403);
  };
  const schoolAuth = asyncRoute(async (req, res) => {
    const match = /^Bearer (.+)$/.exec(req.headers.authorization || "");
    if (!match) C.fail("Please sign in through Campus Connect.", 401);
    let user;
    try {
      user = await admin.auth().verifyIdToken(match[1], true);
    } catch {
      C.fail("Your school sign-in has expired. Please sign in again.", 401);
    }
    if (
      !String(user.email || "")
        .toLowerCase()
        .endsWith("@stpatricksschool.com")
    )
      C.fail("Use your school account.", 403);
    const account = await admin.auth().getUser(user.uid);
    if (
      account.disabled ||
      String(account.email || "").toLowerCase() !==
        String(user.email || "").toLowerCase()
    )
      C.fail("School account is not available.", 403);
    req.user = user;
    req.reviewNext();
  });
  const auth = (req, res, next) => {
    req.reviewNext = next;
    schoolAuth(req, res, next);
  };
  const paperUpload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: 20 * 1024 * 1024,
      files: 1,
      fields: 8,
      fieldSize: 16384,
    },
  });
  const pageUpload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: 5 * 1024 * 1024,
      files: 30,
      fields: 8,
      fieldSize: 16384,
    },
  });
  async function catalog(c) {
    const clsRef = db
        .collection("years")
        .doc(c.year)
        .collection("classes")
        .doc(c.classId),
      cls = await clsRef.get();
    if (!cls.exists) C.fail("Class not found.");
    const section = await clsRef.collection("sections").doc(c.sectionId).get();
    if (!section.exists) C.fail("Section not found.");
    const group = C.GROUPS[cls.data().name] || "default";
    const snapshots = await Promise.all([
      db
        .collection("years")
        .doc(c.year)
        .collection("exams")
        .doc("classGroups")
        .collection(group)
        .get(),
      clsRef.collection("examOverrides").get(),
      section.ref.collection("examOverrides").get(),
    ]);
    const rows = (s) => s.docs.map((d) => ({ ...d.data(), id: d.id })),
      exams = C.mergeExams(...snapshots.map(rows));
    return {
      className: cls.data().name || c.classId,
      sectionName: section.data().name || c.sectionId,
      exams,
      sectionRef: section.ref,
    };
  }
  async function validatedContext(raw, student = false) {
    const c = C.context(raw, student),
      cat = await catalog(c),
      exam = cat.exams.find((e) => e.id === c.examId);
    if (!exam || !C.subjects(exam).includes(c.subject))
      C.fail("Select a saved exam and one of its configured subjects.");
    const result = {
      ...c,
      className: cat.className,
      sectionName: cat.sectionName,
      examName: exam.name || exam.id,
    };
    if (student) {
      const st = await cat.sectionRef
        .collection("students")
        .doc(c.studentId)
        .get();
      if (!st.exists || st.data().isDeleted)
        C.fail("Student is not in the selected section.");
      result.studentName = st.data().name || "";
      result.roll = String(st.data().roll ?? "");
    }
    return result;
  }
  async function paperFor(c, tx, includeArchived = false) {
    const get = async (id) =>
      tx ? decode(await tx.get(records.doc(id))) : read(id);
    const local = await get(C.key("paper", c));
    if (local) return local.archivedAt && !includeArchived ? null : local;
    const shared = await get(C.key("paper", { ...c, sectionId: "*" }));
    return shared?.archivedAt && !includeArchived ? null : shared;
  }
  // Archived papers remain hidden from new submissions. Only explicitly approved
  // re-reviews (and retries of those jobs) can use them.
  async function reviewPaperFor(script, tx) {
    return paperFor(script.context, tx, script.allowArchivedPaper === true);
  }
  async function submissionPaper(script) {
    if (script.paperId && script.paperRevision) {
      const current = await read(script.paperId);
      if (current?.revision === script.paperRevision) return current;
      const historical = await read(script.paperId + "_v" + script.paperRevision);
      if (historical?.kind === "paper_history" && historical.revision === script.paperRevision) return historical;
      C.fail("The exact question-paper version used for this submission is unavailable.", 404);
    }
    const paper = await paperFor(script.context);
    if (!paper) C.fail("Upload the matching question-paper PDF first.", 404);
    return paper;
  }
  function paperMetadata(paper, user) {
    return paper && !paper.archivedAt ? {
      id: paper.id, revision: paper.revision, name: paper.file.name,
      paperSet: C.paperSet(paper.context.paperSet),
      shared: paper.context.sectionId === "*",
      canReplace: C.isInCharge(user) || (paper.context.sectionId !== "*" && paper.ownerUid === user.uid),
      canDelete: C.isInCharge(user) || (paper.context.sectionId !== "*" && paper.ownerUid === user.uid),
      updatedAt: paper.updatedAt,
    } : null;
  }
  async function paperSetsFor(c, user) {
    const snap = await records.where("kind", "==", "paper").get(), bySet = new Map();
    for (const doc of snap.docs) {
      const paper = decode(doc);
      if (!paper || paper.kind !== "paper" ||
          !["year", "classId", "examId", "subject"].every(k => paper.context[k] === c[k]) ||
          ![c.sectionId, "*"].includes(paper.context.sectionId)) continue;
      const set = C.paperSet(paper.context.paperSet);
      if (!bySet.has(set) || paper.context.sectionId === c.sectionId) bySet.set(set, paper);
    }
    return [...bySet.values()].filter(p => !p.archivedAt).sort((a,b) => Number(C.paperSet(a.context.paperSet)) - Number(C.paperSet(b.context.paperSet))).map(p => paperMetadata(p,user));
  }
  async function nextPaperSet(c) {
    const snap = await records.where("kind", "==", "paper").get();
    let max = 0;
    for (const doc of snap.docs) {
      const p = decode(doc);
      if (p && ["year", "classId", "examId", "subject"].every(k => p.context[k] === c[k]) &&
          [c.sectionId, "*"].includes(p.context.sectionId))
        max = Math.max(max, Number(C.paperSet(p.context.paperSet)));
    }
    return max < 999999 ? String(max + 1) : "";
  }
  async function reportPaperState(script, paper) {
    if (script.report && script.paperId && !matchesPaper(script, paper)) {
      const original = await read(script.paperId);
      if (original?.archivedAt) {
        return { paperArchived: true, paperOutdated: script.paperRevision !== original.revision, displayStatus: script.status === "completed" && reportNeedsVerification(script.report) ? "verification_required" : script.status };
      }
    }
    return { ...paperState(script, paper), paperArchived: false };
  }
  function matchesPaper(script, paper) {
    return !!paper && script.paperId === paper.id && script.paperRevision === paper.revision;
  }
  function reportNeedsVerification(report) {
    return !!report && (report.assessmentUnavailable === true || report.provisional === true || (Array.isArray(report.questions) && !report.questions.some(q=>q.counted && q.aiMarks!=null)));
  }
  function paperState(script, paper) {
    const paperOutdated = !!script.report && !matchesPaper(script, paper);
    let displayStatus = script.status;
    if (script.status === "pending" && !paper) displayStatus = "awaiting_paper";
    if (script.status === "completed" && paperOutdated) displayStatus = "paper_updated";
    else if(script.status==="completed" && reportNeedsVerification(script.report)) displayStatus="verification_required";
    const reviewLeaseExpired=script.status==="reviewing" && leaseExpired(script);
    if(reviewLeaseExpired)displayStatus="failed";
    const reviewLastContactAt=script.status==="reviewing"&&Number.isFinite(script.leaseUntil)?script.leaseUntil-REVIEW_LEASE_MS:null;
    return { paperOutdated, displayStatus, reviewLeaseExpired, reviewLastContactAt };
  }
  function resetForPaper(script, paper) {
    delete script.recheckFromRevision;
    delete script.requiredMethodology;
    script.status = paper ? "queued" : "pending";
    if (paper) {
      script.paperId = paper.id;
      script.paperRevision = paper.revision;
    } else {
      delete script.paperId;
      delete script.paperRevision;
    }
    if (!paper || !paper.archivedAt) delete script.allowArchivedPaper;
    script.attempts = 0;
    script.updatedAt = Date.now();
    delete script.claim;
    delete script.workerId;
    delete script.leaseUntil;
    delete script.failure;
    return script;
  }
  function baselineMatches(source,current,paper,model) {
    return ["script","script_history"].includes(source?.kind) && Array.isArray(source.report?.questions) && source.report.rubricVersion==="visual-teacher-v9" && !source.report.coverageIncomplete &&
      source.ownerUid===current.ownerUid && source.model===model && source.paperId===paper?.id && source.paperRevision===paper?.revision &&
      Array.isArray(source.pages)&&source.pages.length===current.pages.length&&source.pages.every((page,i)=>page.path===current.pages[i].path&&page.type===current.pages[i].type);
  }
  async function saveFile(file, type) {
    const path = "descriptive-review/v1/" + crypto.randomUUID();
    await bucket.file(path).save(box.seal(file.buffer, path), {
      resumable: false,
      metadata: {
        contentType: "application/octet-stream",
        cacheControl: "private, no-store",
      },
    });
    return {
      path,
      type,
      name: String(file.originalname || "file").slice(0, 180),
      size: file.buffer.length,
    };
  }
  async function bytes(file) {
    const [encrypted] = await bucket.file(file.path).download();
    return box.open(encrypted, file.path);
  }
  async function removeFiles(files) {
    await Promise.allSettled(files.map((f) => bucket.file(f.path).delete()));
  }
  async function getScript(req, viewOnly = false) {
    const r = await read(C.id(req.params.id));
    if (!r || r.kind !== "script") C.fail("Submission not found.", 404);
    if (!C.canRead(req.user, r) && !(viewOnly && req.query.view === "shared"))
      C.fail("You can only open your own submissions.", 403);
    return r;
  }
  function sendFile(res, b, type) {
    res
      .set({
        "Content-Type": type,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      })
      .send(b);
  }
  function expectedRevision(raw, old) {
    const n = raw === undefined || raw === "" ? 0 : Number(raw);
    if (!Number.isInteger(n) || n < 0 || n !== (old?.revision || 0))
      C.fail(
        "A submission or paper already exists or has changed. Refresh before replacing it.",
        409,
      );
  }

  // Worker credentials authorize only jobs explicitly queued by a submission's
  // teacher or the Academic In-charge.
  async function workerAuth(req) {
    const match = /^Bearer worker\.([a-f0-9-]+)\.([A-Za-z0-9_-]+)$/.exec(
      req.headers.authorization || "",
    );
    if (!match) C.fail("Review computer is not paired.", 401);
    const worker = await read("worker_" + match[1]);
    if (
      !worker ||
      worker.kind !== "worker" ||
      worker.revoked ||
      worker.expiresAt < Date.now() ||
      digest(match[2]) !== worker.tokenHash
    )
      C.fail("Review computer pairing has expired.", 401);
    const user = await admin.auth().getUser(worker.ownerUid);
    if (user.disabled || !C.isInCharge(user))
      C.fail("Academic In-charge account is unavailable.", 403);
    return transaction(worker.id, (latest) => {
      if (
        !latest ||
        latest.kind !== "worker" ||
        latest.revoked ||
        latest.expiresAt < Date.now() ||
        latest.ownerUid !== worker.ownerUid ||
        latest.tokenHash !== digest(match[2])
      )
        C.fail("Review computer pairing has expired.", 401);
      latest.lastSeen = Date.now();
      return latest;
    });
  }
  async function claimed(req, worker) {
    const r = await read(C.id(req.params.id));
    if (
      !r ||
      r.kind !== "script" ||
      r.status !== "reviewing" ||
      r.workerId !== worker.id ||
      !req.body.claim ||
      r.claim !== req.body.claim ||
      leaseExpired(r)
    )
      C.fail("Review job has changed or its lease expired.", 409);
    return r;
  }
  async function onlineWorkers() {
    const snap = await records.where("kind", "==", "worker").get();
    return snap.docs.map(decode).filter((w) =>
      w?.kind === "worker" && !w.revoked && w.ready !== false &&
      w.expiresAt > Date.now() && w.lastSeen > Date.now() - 45000,
    ).sort((a, b) => b.lastSeen - a.lastSeen);
  }
  router.post(
    "/pair/complete",
    asyncRoute(async (req, res) => {
      const code = C.text(req.body.code, 100),
        pairId = "pair_" + digest(code),
        token = random(),
        workerId = crypto.randomUUID();
      await transaction(pairId, (old) => {
        if (
          !old ||
          old.kind !== "pair" ||
          old.used ||
          old.expiresAt < Date.now()
        )
          C.fail("Pairing code is invalid or expired.", 401);
        old.used = true;
        return old;
      });
      const pair = await read(pairId);
      const account = await admin.auth().getUser(pair.ownerUid);
      if (account.disabled || !C.isInCharge(account))
        C.fail("Academic In-charge account is unavailable.", 403);
      await write({
        id: "worker_" + workerId,
        kind: "worker",
        ownerUid: pair.ownerUid,
        tokenHash: digest(token),
        lastSeen: Date.now(),
        expiresAt: Date.now() + 30 * 86400000,
        revoked: false,
      });
      res.json({
        credential: "worker." + workerId + "." + token,
        expiresAt: Date.now() + 30 * 86400000,
      });
    }),
  );
  router.post(
    "/worker/catalog",
    asyncRoute(async (req, res) => {
      const worker = await workerAuth(req),
        catalog = C.validateReviewModels(req.body);
      await transaction(worker.id, (old) => {
        if (!old || old.revoked || old.expiresAt < Date.now())
          C.fail("Review computer pairing has expired.", 401);
        Object.assign(old, catalog, {
          modelSelectionSupported: true, modelsUpdatedAt: Date.now(),
          reviewMethodology: catalog.reviewMethodology || null,
        });
        return old;
      });
      res.json({ ok: true });
    }),
  );
  router.post(
    "/worker/poll",
    asyncRoute(async (req, res) => {
      const worker = await workerAuth(req);
      if (worker.ready === false) { res.json({ job: null }); return; }
      const snap = await records.where("kind", "==", "script").get();
      let job = null;
      const rows = snap.docs
        .map(decode)
        .filter(
          (r) =>
            r?.kind === "script" &&
            (!r.requestedModel || worker.modelSelectionSupported) &&
            (!r.requiredMethodology || worker.reviewMethodology===r.requiredMethodology) &&
            (r.status === "queued" ||
              (r.status === "reviewing" && leaseExpired(r))),
        )
        .sort((a, b) => a.updatedAt - b.updatedAt);
      for (const row of rows) {
        let paper = null, recheckBaseline=null;
        const result = await transaction(row.id, async (old, tx) => {
          paper = null;
          recheckBaseline=null;
          if (
            !old ||
            (old.requestedModel && !worker.modelSelectionSupported) ||
            (old.requiredMethodology && worker.reviewMethodology!==old.requiredMethodology) ||
            !["queued", "reviewing"].includes(old.status) ||
            (old.status === "reviewing" && !leaseExpired(old))
          )
            return null;
          if (old.requestedWorkerId && old.requestedWorkerId !== worker.id) {
            const target = decode(await tx.get(records.doc(old.requestedWorkerId))),
              canRun = worker.models?.some((m) => m.id === old.requestedModel),
              targetReady = target && !target.revoked && target.ready !== false &&
                target.expiresAt > Date.now() && target.lastSeen > Date.now() - 45000 &&
                target.models?.some((m) => m.id === old.requestedModel);
            if (!canRun && targetReady) return null;
            old.requestedWorkerId = worker.id;
          }
          const latest = await reviewPaperFor(old, tx);
          if (!matchesPaper(old, latest)) resetForPaper(old, latest);
          if (!latest) return old;
          if(old.recheckFromRevision){
            const source=decode(await tx.get(records.doc(old.id+"_v"+old.recheckFromRevision)));
            if(baselineMatches(source,old,latest,old.requestedModel))recheckBaseline={report:source.report,model:source.model,paperId:source.paperId,paperRevision:source.paperRevision,pages:source.pages};
            else {
              old.status="failed";
              old.failure="The previous report no longer matches this paper, model or answer images. Start a full review instead.";
              old.updatedAt=Date.now();
              delete old.claim;delete old.leaseUntil;
              return old;
            }
          }
          if ((old.attempts || 0) >= 3) {
            old.status = "failed";
            old.failure =
              "Review was interrupted repeatedly. Academic In-charge can retry.";
            old.updatedAt = Date.now();
            return old;
          }
          old.status = "reviewing";
          old.workerId = worker.id;
          old.claim = random();
          old.leaseUntil = Date.now() + REVIEW_LEASE_MS;
          old.attempts = (old.attempts || 0) + 1;
          old.updatedAt = Date.now();
          paper = latest;
          return old;
        });
        if (result?.status === "reviewing") {
          job = {
            ...result,
            ...(recheckBaseline?{recheckBaseline}:{}),
            paper: {
              id: paper.id,
              revision: paper.revision,
              file: paper.file,
              rubric: paper.rubric || null,
              visualRubric: paper.visualRubric || null,
              visualRubricV3: paper.visualRubricV3 || null,
              visualRubricV4: paper.visualRubricV4 || null,
              visualRubricV5: paper.visualRubricV5 || null,
              visualRubricV6: paper.visualRubricV6 || null,
              visualRubricV7: paper.visualRubricV7 || null,
              visualRubricV8: paper.visualRubricV8 || null,
              visualRubricV9: paper.visualRubricV9 || null,
            },
          };
          break;
        }
      }
      res.json({ job });
    }),
  );
  router.post(
    "/worker/jobs/:id/heartbeat",
    asyncRoute(async (req, res) => {
      const worker = await workerAuth(req);
      await transaction(C.id(req.params.id), (old) => {
        if (
          !old ||
          old.status !== "reviewing" ||
          old.workerId !== worker.id ||
          old.claim !== req.body.claim
        )
          C.fail("Review job changed.", 409);
        old.leaseUntil = Date.now() + REVIEW_LEASE_MS;
        return old;
      });
      res.json({ ok: true });
    }),
  );
  router.post(
    "/worker/jobs/:id/file",
    asyncRoute(async (req, res) => {
      const worker = await workerAuth(req),
        r = await claimed(req, worker);
      const paper = await reviewPaperFor(r);
      if (!matchesPaper(r, paper)) C.fail("Question paper changed. The latest paper must be used.", 409);
      let file;
      if (req.body.paper === true) {
        file = paper.file;
      } else {
        if (!Number.isInteger(req.body.page)) C.fail("Invalid page.");
        file = r.pages[req.body.page];
      }
      if (!file) C.fail("Page not found.", 404);
      sendFile(res, await bytes(file), file.type);
    }),
  );
  router.post(
    "/worker/jobs/:id/rubric",
    asyncRoute(async (req, res) => {
      const worker = await workerAuth(req),
        r = await claimed(req, worker);
      const version = req.body.rubricVersion;
      if (version !== undefined && !["visual-teacher-v2","visual-teacher-v3","visual-teacher-v4","visual-teacher-v5","visual-teacher-v6","visual-teacher-v7","visual-teacher-v8","visual-teacher-v9"].includes(version)) C.fail("Unsupported marking methodology.", 409);
      const rubric = C.validateRubric(req.body.rubric,{allowIncomplete:["visual-teacher-v3","visual-teacher-v4","visual-teacher-v5","visual-teacher-v6","visual-teacher-v7","visual-teacher-v8","visual-teacher-v9"].includes(version),requireInventory:["visual-teacher-v4","visual-teacher-v5","visual-teacher-v6","visual-teacher-v7","visual-teacher-v8","visual-teacher-v9"].includes(version)});
      if (version) rubric.paperReview = Array.isArray(req.body.rubric.paperReview) ? req.body.rubric.paperReview.filter(x=>typeof x==="string").slice(0,30).map(x=>x.slice(0,3000)) : [];
      let actual;
      await transaction(r.paperId, async (old, tx) => {
        const latest = await reviewPaperFor(r, tx);
        if (!old || old.revision !== r.paperRevision || !matchesPaper(r, latest))
          C.fail("Question paper changed.", 409);
        if (version) {
          const slot = version === "visual-teacher-v9" ? "visualRubricV9" : version === "visual-teacher-v8" ? "visualRubricV8" : version === "visual-teacher-v7" ? "visualRubricV7" : version === "visual-teacher-v6" ? "visualRubricV6" : version === "visual-teacher-v5" ? "visualRubricV5" : version === "visual-teacher-v4" ? "visualRubricV4" : version === "visual-teacher-v3" ? "visualRubricV3" : "visualRubric";
          actual = old[slot]?.version === version && (!["visual-teacher-v4","visual-teacher-v5","visual-teacher-v6","visual-teacher-v7","visual-teacher-v8","visual-teacher-v9"].includes(version) || (!old[slot].rubric.coverageIncomplete && !old[slot].rubric.questions.some(q=>q.requiresManual))) ? old[slot].rubric : rubric;
          old[slot] = {version,rubric:actual};
        } else {
          actual = old.rubric || rubric;
          old.rubric = actual;
        }
        return old;
      });
      res.json({ rubric: actual, ...(version ? {rubricVersion:version} : {}) });
    }),
  );
  router.post(
    "/worker/jobs/:id/complete",
    asyncRoute(async (req, res) => {
      const worker = await workerAuth(req),
        r = await claimed(req, worker);
      let paperChanged = false;
      await transaction(r.id, async (old, tx) => {
        paperChanged = false;
        if (
          !old ||
          old.revision !== r.revision ||
          old.claim !== r.claim ||
          old.status !== "reviewing"
        )
          C.fail("Submission changed during review.", 409);
        const latest = await reviewPaperFor(old, tx);
        if (!matchesPaper(old, latest)) {
          paperChanged = true;
          return resetForPaper(old, latest);
        }
        const version = req.body.report?.rubricVersion;
        if (version !== undefined && !["visual-teacher-v2","visual-teacher-v3","visual-teacher-v4","visual-teacher-v5","visual-teacher-v6","visual-teacher-v7","visual-teacher-v8","visual-teacher-v9"].includes(version)) C.fail("Unsupported marking methodology.", 409);
        const cached = version === "visual-teacher-v9" ? latest.visualRubricV9 : version === "visual-teacher-v8" ? latest.visualRubricV8 : version === "visual-teacher-v7" ? latest.visualRubricV7 : version === "visual-teacher-v6" ? latest.visualRubricV6 : version === "visual-teacher-v5" ? latest.visualRubricV5 : version === "visual-teacher-v4" ? latest.visualRubricV4 : version === "visual-teacher-v3" ? latest.visualRubricV3 : latest.visualRubric;
        const criteria = version ? (cached?.version === version ? cached.rubric : null) : latest.rubric;
        if (!criteria) C.fail("Marking criteria are missing.", 409);
        const model = C.text(req.body.model, 120);
        if (old.requestedModel && old.requestedModel !== model)
          C.fail("The selected review model was not used. Update the review computer and try again.", 409);
        const assessed=C.validateReport(req.body.report, criteria, old.pages.length);
        if(old.recheckFromRevision){
          const source=decode(await tx.get(records.doc(old.id+"_v"+old.recheckFromRevision)));
          if(!baselineMatches(source,old,latest,model)||version!=="visual-teacher-v9"||assessed.reviewStrategy!=="affected_questions")
            C.fail("The previous report cannot be reused. Start a full review instead.",409);
          const reviewed=new Set(assessed.reviewedQuestions || []), pendingRows=source.report.questions.filter(q=>q.counted&&(q.aiMarks===null||q.reviewPending));
          const groups=new Set(pendingRows.map(q=>criteria.questions.find(row=>row.number===q.number)?.choiceGroup).filter(Boolean));
          const required=criteria.questions.filter(q=>pendingRows.some(row=>row.number===q.number)||groups.has(q.choiceGroup));
          if(required.some(q=>!reviewed.has(q.number)))C.fail("The pending-question check omitted a required question or choice.",409);
          for(const row of assessed.questions){
            if(reviewed.has(row.number))continue;
            const before=source.report.questions.find(q=>q.number===row.number);
            if(!before||before.aiMarks!==row.aiMarks||before.counted!==row.counted||!!before.reviewPending!==!!row.reviewPending||JSON.stringify(before.pages)!==JSON.stringify(row.pages))
              C.fail("A confirmed answer changed outside the requested recheck. Start a full review instead.",409);
          }
        }
        old.report = assessed;
        if (version) old.report.rubricVersion = version;
        old.model = model;
        old.reviewedAt = Date.now();
        old.updatedAt = Date.now();
        old.status = "completed";
        delete old.failure;
        delete old.claim;
        delete old.leaseUntil;
        return old;
      });
      if (paperChanged)
        C.fail("Question paper changed. Review has been queued with the latest paper.", 409);
      res.json({ ok: true });
    }),
  );
  router.post(
    "/worker/jobs/:id/fail",
    asyncRoute(async (req, res) => {
      const worker = await workerAuth(req),
        r = await claimed(req, worker);
      await transaction(r.id, async (old, tx) => {
        if (old?.claim !== r.claim) C.fail("Submission changed.", 409);
        const latest = await reviewPaperFor(old, tx);
        if (!matchesPaper(old, latest)) return resetForPaper(old, latest);
        old.status = "failed";
        old.failure = C.text(req.body.message, 500);
        old.updatedAt = Date.now();
        delete old.claim;
        delete old.leaseUntil;
        return old;
      });
      res.json({ ok: true });
    }),
  );

  const SETTINGS_ID = "school_review_settings";
  router.use(auth);
  router.get(
    "/session",
    asyncRoute(async (req, res) => {
      const activeWorkers = await onlineWorkers(), modelMap = new Map();
      const settings = C.isInCharge(req.user) ? await read(SETTINGS_ID) : null;
      for (const w of activeWorkers)
        if (w.modelSelectionSupported)
          for (const model of w.models || [])
            if (!modelMap.has(model.id)) modelMap.set(model.id, model);
      res.json({
        inCharge: C.isInCharge(req.user),
        email: req.user.email,
        workerOnline: activeWorkers.length > 0,
        models: C.isInCharge(req.user) ? [...modelMap.values()] : [],
        defaultModel: C.isInCharge(req.user) ? settings?.model || activeWorkers.find((w) => w.modelSelectionSupported)?.defaultModel || "" : "",
        modelSelectionSupported: C.isInCharge(req.user) && modelMap.size > 0,
        workers: C.isInCharge(req.user)
          ? activeWorkers.map((w) => ({ lastSeen: w.lastSeen, expiresAt: w.expiresAt })) : [],
      });
    }),
  );
  router.post(
    "/settings/model",
    asyncRoute(async (req, res) => {
      owner(req);
      const model = C.text(req.body.model, 120);
      const workers = await onlineWorkers();
      const selected = workers.find((w) => w.modelSelectionSupported && w.models?.some((m) => m.id === model));
      if (!selected) C.fail("This model is not available on a connected review computer.", 409);
      await transaction(SETTINGS_ID, async (_old, tx) => {
        const worker = decode(await tx.get(records.doc(selected.id)));
        if (!worker || worker.revoked || worker.ready === false ||
            worker.expiresAt <= Date.now() || worker.lastSeen <= Date.now() - 45000 ||
            !worker.models?.some((m) => m.id === model))
          C.fail("The review computer or model is no longer available. Refresh and retry.", 409);
        return { id: SETTINGS_ID, kind: "settings", ownerUid: req.user.uid,
          model, updatedAt: Date.now() };
      });
      res.json({ ok: true, defaultModel: model });
    }),
  );
  router.post(
    "/pair",
    asyncRoute(async (req, res) => {
      owner(req);
      const code = random();
      await write({
        id: "pair_" + digest(code),
        kind: "pair",
        ownerUid: req.user.uid,
        expiresAt: Date.now() + 10 * 60000,
        used: false,
      });
      res.json({ code, expiresIn: 600 });
    }),
  );
  router.post(
    "/workers/revoke",
    asyncRoute(async (req, res) => {
      owner(req);
      const s = await records.where("kind", "==", "worker").get();
      for (const doc of s.docs) {
        const w = decode(doc);
        if (w?.kind === "worker" && w.ownerUid === req.user.uid) {
          w.revoked = true;
          await write(w);
        }
      }
      res.json({ ok: true });
    }),
  );
  router.get(
    "/catalog",
    asyncRoute(async (req, res) => {
      const year = C.id(req.query.year),
        yearRef = db.collection("years").doc(year),
        classSnap = await yearRef.collection("classes").get();
      const classes = classSnap.docs
        .map((d) => ({ id: d.id, name: d.data().name || d.id }))
        .sort((a, b) =>
          a.name.localeCompare(b.name, undefined, { numeric: true }),
        );
      let sections = [],
        students = [],
        exams = [];
      if (req.query.classId) {
        const classId = C.id(req.query.classId);
        if (!classes.some((c) => c.id === classId)) C.fail("Class not found.");
        const s = await yearRef
          .collection("classes")
          .doc(classId)
          .collection("sections")
          .get();
        sections = s.docs.map((d) => ({
          id: d.id,
          name: d.data().name || d.id,
        }));
        if (req.query.sectionId) {
          const sectionId = C.id(req.query.sectionId),
            cat = await catalog({ year, classId, sectionId });
          exams = cat.exams.map((e) => ({
            id: e.id,
            name: e.name || e.id,
            subjects: C.subjects(e),
          }));
          const rows = await cat.sectionRef.collection("students").get();
          students = rows.docs
            .filter((d) => !d.data().isDeleted)
            .map((d) => ({
              id: d.id,
              name: d.data().name || "",
              roll: String(d.data().roll ?? ""),
            }))
            .sort((a, b) =>
              a.roll.localeCompare(b.roll, undefined, { numeric: true }),
            );
        }
      }
      res.json({ classes, sections, students, exams });
    }),
  );
  router.get(
    "/submissions",
    asyncRoute(async (req, res) => {
      // Shared listing is opt-in and scoped to a selected school class/section.
      const includeShared = req.query.includeShared === "true" &&
        !!req.query.year && !!req.query.classId && !!req.query.sectionId;
      const s = await (
        C.isInCharge(req.user) || includeShared
          ? records.where("kind", "==", "script")
          : records.where("ownerUid", "==", req.user.uid)
      ).get();
      const rows = [], papers = new Map();
      for (const doc of s.docs) {
        const r = decode(doc);
        if (!r || r.kind !== "script") continue;
        const canManage = C.canRead(req.user, r);
        if (!canManage && !includeShared) continue;
        if (
          ["year", "classId", "sectionId", "examId", "subject"].some(
            (k) => req.query[k] && r.context[k] !== req.query[k],
          )
        )
          continue;
        const paperKey = C.key("paper", r.context);
        if (!papers.has(paperKey)) papers.set(paperKey, paperFor(r.context));
        const state = await reportPaperState(r, await papers.get(paperKey));
        if (req.query.status && state.displayStatus !== req.query.status) continue;
        rows.push(canManage ? {
          ...r, ...state, canManage: true,
          claim: undefined, workerId: undefined,
        } : {
          id: r.id, context: r.context, status: r.status,
          revision: r.revision, paperRevision: r.paperRevision,
          submittedAt: r.submittedAt, reviewedAt: r.reviewedAt, updatedAt: r.updatedAt,
          pages: (r.pages || []).map(() => ({})),
          report: r.status === "completed" ? r.report || null : null,
          ...state, canManage: false,
        });
      }
      res.json({ submissions: rows.sort((a, b) => b.updatedAt - a.updatedAt) });
    }),
  );
  router.get(
    "/paper",
    asyncRoute(async (req, res) => {
      const c = await validatedContext(req.query);
      if (req.query.shared === "true") owner(req);
      const paper =
        req.query.shared === "true"
          ? await read(C.key("paper", { ...c, sectionId: "*" }))
          : await paperFor(c);
      res.json({
        paper: paperMetadata(paper, req.user),
        papers: req.query.shared === "true" ? [] : await paperSetsFor(c, req.user),
        nextPaperSet: await nextPaperSet(c),
      });
    }),
  );
  router.post(
    "/paper",
    C.withRawBodyUpload(paperUpload.single("paper")),
    asyncRoute(async (req, res) => {
      const c = await validatedContext(JSON.parse(req.body.context || "{}")),
        type = C.checkFile(req.file, true);
      if (req.body.shared === "true") {
        owner(req);
        c.sectionId = "*";
      }
      const paperId = C.key("paper", c),
        previous = await read(paperId);
      if (previous?.archivedAt) C.fail("This set was deleted. Add a new set instead.", 409);
      if (previous && !C.canRead(req.user, previous))
        C.fail("Only the uploader or Academic In-charge can replace this question paper.", 403);
      expectedRevision(req.body.replaceRevision, previous);
      const file = await saveFile(req.file, type);
      try {
        await transaction(paperId, (old, tx) => {
          if (old?.archivedAt) C.fail("This set was deleted. Add a new set instead.", 409);
          if (old && !C.canRead(req.user, old))
            C.fail("Only the uploader or Academic In-charge can replace this question paper.", 403);
          expectedRevision(req.body.replaceRevision, old);
          if (old) {
            const history = {
              ...old,
              id: paperId + "_v" + old.revision,
              kind: "paper_history",
            };
            tx.set(records.doc(history.id), encode(history));
          }
          return {
            id: paperId,
            kind: "paper",
            context: c,
            ownerUid: old?.ownerUid || req.user.uid,
            revision: (old?.revision || 0) + 1,
            file,
            updatedAt: Date.now(),
          };
        });
      } catch (e) {
        await removeFiles([file]);
        throw e;
      }
      res.json({ ok: true });
    }),
  );
  router.post(
    "/paper/:id/delete",
    asyncRoute(async (req, res) => {
      const id = C.id(req.params.id);
      const result = await transaction(id, async (paper, tx) => {
        if (!paper || paper.kind !== "paper" || paper.archivedAt)
          C.fail("Question paper set not found or already deleted.", 404);
        if (!C.canRead(req.user, paper) || (paper.context.sectionId === "*" && !C.isInCharge(req.user)))
          C.fail("Only the uploader or Academic In-charge can delete this set.", 403);
        expectedRevision(req.body.revision, paper);
        const snap = await tx.get(records.where("kind", "==", "script"));
        let completed = 0, pending = 0, active = 0;
        for (const doc of snap.docs) {
          const script = decode(doc), c = script.context, pc = paper.context;
          if (!["year", "classId", "examId", "subject"].every(k => c[k] === pc[k]) ||
              C.paperSet(c.paperSet) !== C.paperSet(pc.paperSet) ||
              (pc.sectionId !== "*" && c.sectionId !== pc.sectionId)) continue;
          const effective = await paperFor(c, tx);
          if (effective?.id !== id && script.paperId !== id) continue;
          if (["queued", "reviewing"].includes(script.status)) active++;
          else if (script.status === "completed" && script.report) completed++;
          else pending++;
        }
        if (active) C.fail("Cannot delete: " + active + " review(s) are queued or running.", 409);
        if (pending) C.fail("Cannot delete: reassign " + pending + " unfinished student script(s) to the correct set first.", 409);
        return { ...paper, archivedAt: Date.now(), archivedBy: req.user.uid, archivedReports: completed, updatedAt: Date.now() };
      });
      res.json({ ok: true, archivedReports: result.archivedReports });
    }),
  );
  router.get(
    "/paper/:id/file",
    asyncRoute(async (req, res) => {
      const p = await read(C.id(req.params.id));
      if (!p || p.kind !== "paper" || p.archivedAt) C.fail("Question paper not found.", 404);
      sendFile(res, await bytes(p.file), p.file.type);
    }),
  );
  router.post(
    "/submissions",
    C.withRawBodyUpload(pageUpload.array("pages", 30)),
    asyncRoute(async (req, res) => {
      const raw = JSON.parse(req.body.context || "{}");
      const c = await validatedContext(raw, true),
        scriptId = C.key("script", c),
        old = await read(scriptId);
      if (old && !C.canRead(req.user, old))
        C.fail(
          "This student’s script was submitted by another teacher. Contact the Academic In-charge.",
          403,
        );
      const availableSets = await paperSetsFor(c, req.user);
      if (!raw.paperSet) {
        if (old) c.paperSet = C.paperSet(old.context.paperSet);
        else if (availableSets.length === 1) c.paperSet = availableSets[0].paperSet;
        else if (availableSets.length > 1) C.fail("Select the question paper set used by this student.", 409);
      }
      if (availableSets.length && !availableSets.some(p => p.paperSet === c.paperSet))
        C.fail("The selected question paper set is not available.", 409);
      if (!availableSets.length && c.paperSet !== "1")
        C.fail("Upload the selected question paper set first.", 409);
      expectedRevision(req.body.replaceRevision, old);
      if (old && ["queued", "reviewing"].includes(old.status))
        C.fail("This script is being reviewed. Please wait.", 409);
      const files = req.files || [];
      if (!files.length || files.length > 30)
        C.fail("Upload between 1 and 30 answer pages.");
      if (files.reduce((s, f) => s + f.buffer.length, 0) > 28 * 1024 * 1024)
        C.fail("Answer images together must be smaller than 28 MB.");
      const types = files.map((f) => C.checkFile(f));
      const pages = [];
      try {
        for (let i = 0; i < files.length; i++)
          pages.push(await saveFile(files[i], types[i]));
        await transaction(scriptId, async (previous, tx) => {
          const target = await paperFor(c, tx);
          const localRecord = decode(await tx.get(records.doc(C.key("paper", c))));
          const sharedRecord = decode(await tx.get(records.doc(C.key("paper", { ...c, sectionId: "*" }))));
          if (!target && (localRecord?.archivedAt || sharedRecord?.archivedAt || availableSets.length || c.paperSet !== "1")) C.fail("The question paper set is no longer available. Refresh first.", 409);
          expectedRevision(req.body.replaceRevision, previous);
          if (
            previous &&
            (!C.canRead(req.user, previous) ||
              ["queued", "reviewing"].includes(previous.status))
          )
            C.fail("Submission changed. Refresh before replacing it.", 409);
          if (previous) {
            const history = {
              ...previous,
              id: scriptId + "_v" + previous.revision,
              kind: "script_history",
            };
            tx.set(records.doc(history.id), encode(history));
          }
          return {
            id: scriptId,
            kind: "script",
            context: c,
            ownerUid: previous?.ownerUid || req.user.uid,
            submittedBy: req.user.email,
            revision: (previous?.revision || 0) + 1,
            pages,
            status: "pending",
            submittedAt: Date.now(),
            updatedAt: Date.now(),
            note: "",
          };
        });
      } catch (e) {
        await removeFiles(pages);
        throw e;
      }
      res.status(201).json({ ok: true, id: scriptId });
    }),
  );
  router.get(
    "/submissions/:id",
    asyncRoute(async (req, res) => {
      const { claim, workerId, ...submission } = await getScript(req);
      res.json({ submission: { ...submission, ...await reportPaperState(submission, await paperFor(submission.context)) } });
    }),
  );
  router.get(
    "/submissions/:id/question-paper",
    asyncRoute(async (req, res) => {
      const script = await getScript(req);
      const paper = await submissionPaper(script);
      sendFile(res, await bytes(paper.file), paper.file.type);
    }),
  );
  router.get(
    "/submissions/:id/pages/:page",
    asyncRoute(async (req, res) => {
      const r = await getScript(req, true),
        n = Number(req.params.page);
      if (!Number.isInteger(n) || !r.pages[n]) C.fail("Page not found.", 404);
      sendFile(res, await bytes(r.pages[n]), r.pages[n].type);
    }),
  );
  router.get(
    "/submissions/:id/versions/:revision/pages/:page",
    asyncRoute(async(req,res)=>{
      const current=await getScript(req, true), revision=Number(req.params.revision), page=Number(req.params.page);
      if(!Number.isInteger(revision)||revision<1||!Number.isInteger(page)||page<0)C.fail("Invalid answer-page reference.",400);
      const source=revision===current.revision?current:await read(current.id+"_v"+revision);
      if(!source||(source!==current&&source.kind!=="script_history")||source.revision!==revision||(source!==current&&!C.canRead(req.user,source))||!source.pages?.[page])
        C.fail("The original answer page for this report version is unavailable.",404);
      sendFile(res,await bytes(source.pages[page]),source.pages[page].type);
    }),
  );
  router.post(
    "/submissions/:id/pages",
    C.withRawBodyUpload(pageUpload.array("pages", 30)),
    asyncRoute(async (req, res) => {
      const script=await getScript(req), files=req.files || [];
      if(!files.length)C.fail("Choose the answer pages to add.");
      const types=files.map(file=>C.checkFile(file)),
        addedBytes=files.reduce((sum,file)=>sum+file.buffer.length,0);
      function checkCurrent(current){
        if(!current || current.kind!=="script" || !C.canRead(req.user,current))
          C.fail("Submission unavailable.",403);
        expectedRevision(req.body.revision,current);
        if(["queued","reviewing"].includes(current.status))
          C.fail("Wait for this review to finish before adding pages.",409);
        if(current.pages.length+files.length>30)
          C.fail("A submission can contain at most 30 answer pages, including the existing pages.");
        if(current.pages.reduce((sum,page)=>sum+page.size,0)+addedBytes>28*1024*1024)
          C.fail("Existing and added answer images together must be smaller than 28 MB.");
      }
      checkCurrent(script);
      const added=[];
      let updated;
      try{
        for(let i=0;i<files.length;i++)added.push(await saveFile(files[i],types[i]));
        updated=await transaction(script.id,(current,tx)=>{
          checkCurrent(current);
          const history={...current,id:current.id+"_v"+current.revision,kind:"script_history",archivedReason:"pages_added"};
          const next={...current,pages:[...current.pages,...added],revision:current.revision+1,status:"pending",attempts:0,note:"",updatedAt:Date.now()};
          for(const key of ["report","reviewedAt","model","claim","workerId","leaseUntil","failure","requestedModel","requestedWorkerId","reviewRequestedBy","reviewRequestedByUid","allowArchivedPaper","recheckFromRevision","requiredMethodology"])
            delete next[key];
          tx.set(records.doc(history.id),encode(history));
          return next;
        });
      }catch(error){
        await removeFiles(added);
        throw error;
      }
      res.status(201).json({ok:true,id:updated.id,revision:updated.revision,pageCount:updated.pages.length,addedPages:added.length});
    }),
  );
  router.get(
    "/submissions/:id/history",
    asyncRoute(async (req, res) => {
      const current = await getScript(req),
        s = await records.where("kind", "==", "script_history").get(),
        latest = new Map();
      async function historicalPaper(r) {
        const key = C.key("paper", r.context);
        if (!latest.has(key)) latest.set(key, paperFor(r.context));
        return latest.get(key);
      }
      res.json({
        versions: (await Promise.all(s.docs
          .map(decode)
          .filter(
            (r) =>
              r?.kind === "script_history" &&
              r.id.startsWith(current.id + "_v") &&
              C.canRead(req.user, r),
          )
          .map(async (r) => ({
            revision: r.revision,
            context: r.context,
            submittedAt: r.submittedAt,
            reviewedAt: r.reviewedAt,
            paperRevision: r.paperRevision,
            model: r.model,
            archivedReason: r.archivedReason,
            ...await reportPaperState(r, await historicalPaper(r)),
            status: r.status,
            report: r.report || null,
          }))))
          .sort((a, b) => b.revision - a.revision),
      });
    }),
  );
  router.post(
    "/submissions/:id/paper-set",
    asyncRoute(async (req, res) => {
      const r = await getScript(req), set = C.paperSet(req.body.paperSet);
      if (!req.body.paperSet) C.fail("Select the correct question paper set.");
      await transaction(r.id, async (old, tx) => {
        if (!old || !C.canRead(req.user, old)) C.fail("Submission unavailable.", 403);
        expectedRevision(req.body.revision, old);
        const completed = old.status === "completed" && !!old.report;
        if (completed ? !C.isInCharge(req.user) : (!["pending", "failed", "needs_images"].includes(old.status) || !!old.report))
          C.fail("Only the Academic In-charge can change a completed report's set. Active reviews cannot change sets.", 409);
        const c = { ...old.context, paperSet: set };
        const paper = await paperFor(c, tx);
        if (!paper) C.fail("Select an available question paper set.", 409);
        if (C.paperSet(old.context.paperSet) === set) return old;
        const history = { ...old, id: old.id + "_v" + old.revision, kind: "script_history", archivedReason: "paper_set_changed" };
        tx.set(records.doc(history.id), encode(history));
        resetForPaper(old, null);
        old.context = c;
        old.revision += 1;
        delete old.report;
        delete old.reviewedAt;
        delete old.model;
        delete old.allowArchivedPaper;
        delete old.requestedModel;
        delete old.requestedWorkerId;
        return old;
      });
      res.json({ ok: true });
    }),
  );
  router.post(
    "/submissions/:id/recover",
    asyncRoute(async(req,res)=>{
      const current=await getScript(req);
      await transaction(current.id,async(old,tx)=>{
        if(!old||!C.canRead(req.user,old))C.fail("You can only recover your own submissions.",403);
        expectedRevision(req.body.revision,old);
        if(old.status!=="reviewing"||old.report||!leaseExpired(old))
          C.fail("This review is still active or its status has changed. Refresh before retrying.",409);
        const latest=await reviewPaperFor(old,tx);
        if(!matchesPaper(old,latest))resetForPaper(old,latest);
        old.status=latest?"queued":"pending";
        old.attempts=0;
        old.updatedAt=Date.now();
        old.recoveryRequestedAt=old.updatedAt;
        old.recoveryRequestedByUid=req.user.uid;
        for(const key of ["claim","workerId","leaseUntil","failure"])delete old[key];
        return old;
      });
      res.json({ok:true});
    }),
  );
  router.post(
    "/submissions/:id/review",
    asyncRoute(async (req, res) => {
      const r = await getScript(req),
        again = req.body.again === true,
        pendingOnly = req.body.pendingOnly === true,
        allowArchived = r.allowArchivedPaper === true || (again && req.body.useArchivedPaper === true),
        paper = await paperFor(r.context, undefined, allowArchived);
      if(pendingOnly&&!again)C.fail("Pending-question checks require a completed report.",409);
      if (again && req.body.useArchivedPaper === true && !C.isInCharge(req.user))
        C.fail("Only the Academic In-charge can approve review with an archived question paper.", 403);
      if (!paper) C.fail("Upload or select the correct active question paper set first, or ask the Academic In-charge to approve the archived paper.", 409);
      if (paper.archivedAt && (!allowArchived || (again && req.body.useArchivedPaper !== true)))
        C.fail("Confirm use of the archived question paper before reviewing again.", 409);
      const workers = await onlineWorkers();
      if (!workers.length)
        C.fail(
          "Connect the Academic In-charge’s review computer first. No review has started.",
          503,
        );
      if (Object.hasOwn(req.body, "model"))
        C.fail("Review settings are managed by the Academic In-charge. Refresh this page and try again.", 403);
      const settings = await read(SETTINGS_ID);
      const selectedWorker = workers.find((w) =>
        (!pendingOnly || w.reviewMethodology==="visual-teacher-v9") &&
        w.modelSelectionSupported && (settings?.model || w.defaultModel) &&
        w.models?.some((m) => m.id === (settings?.model || w.defaultModel)),
      );
      if (!selectedWorker)
        C.fail(pendingOnly?"Update the review computer before rechecking only pending questions.":"The configured review settings are unavailable. Contact the Academic In-charge.", 503);
      const requestedModel = settings?.model || selectedWorker.defaultModel;
      await transaction(r.id, async (old, tx) => {
        if (old && !C.canRead(req.user, old))
          C.fail("You can only review your own submissions.", 403);
        if (!old || old.revision !== Number(req.body.revision))
          C.fail("Submission changed. Refresh first.", 409);
        const latest = await paperFor(old.context, tx, allowArchived);
        if (!latest || latest.id !== paper.id || latest.revision !== paper.revision || !!latest.archivedAt !== !!paper.archivedAt)
          C.fail("Question paper changed. Refresh and verify the correct paper before reviewing.", 409);
        if (latest.archivedAt && (!allowArchived || (again && req.body.useArchivedPaper !== true)))
          C.fail("Confirm use of the archived question paper before reviewing again.", 409);
        if (selectedWorker) {
          const latestSettings = decode(await tx.get(records.doc(SETTINGS_ID)));
          const available = decode(await tx.get(records.doc(selectedWorker.id)));
          if (!available || available.revoked || available.ready === false ||
              (pendingOnly&&available.reviewMethodology!=="visual-teacher-v9") ||
              available.expiresAt < Date.now() || available.lastSeen < Date.now() - 45000 ||
              (latestSettings?.model || available.defaultModel) !== requestedModel ||
              !available.models?.some((m) => m.id === requestedModel))
            C.fail("Review settings or the review computer have changed. Refresh and try again.", 409);
        }
        if (["queued", "reviewing"].includes(old.status))
          C.fail(
            "This version is already queued or being reviewed.",
            409,
          );
        if (old.status === "completed" && !again)
          C.fail("Use Review and Analyse Again for a completed paper.", 409);
        if (again) {
          if (old.status !== "completed" || !old.report)
            C.fail(
              "Only a completed report can be reviewed again. Refresh first.",
              409,
            );
          if(pendingOnly){
            if(!baselineMatches(old,old,latest,requestedModel))C.fail("The question paper or marking settings changed. Use Review and Analyse Again for a full review.",409);
            if(!old.report.questions.some(q=>q.counted&&(q.aiMarks===null||q.reviewPending)))C.fail("This report has no pending questions.",409);
          }
          const sourceRevision=old.revision;
          const history = {
            ...old,
            id: old.id + "_v" + old.revision,
            kind: "script_history",
            archivedReason: "review_again",
          };
          tx.set(records.doc(history.id), encode(history));
          old.revision += 1;
          if(pendingOnly){old.recheckFromRevision=sourceRevision;old.requiredMethodology="visual-teacher-v9";}
          else {delete old.recheckFromRevision;delete old.requiredMethodology;}
          delete old.report;
          delete old.reviewedAt;
          delete old.model;
          delete old.claim;
          delete old.workerId;
          delete old.leaseUntil;
        }
        if(!pendingOnly&&!again){delete old.recheckFromRevision;delete old.requiredMethodology;}
        old.status = "queued";
        if (latest.archivedAt) old.allowArchivedPaper = true;
        else delete old.allowArchivedPaper;
        old.paperId = latest.id;
        old.paperRevision = latest.revision;
        old.attempts = 0;
        if (requestedModel) {
          old.requestedModel = requestedModel;
          old.requestedWorkerId = selectedWorker.id;
        } else {
          delete old.requestedModel;
          delete old.requestedWorkerId;
        }
        old.reviewRequestedBy = req.user.email;
        old.reviewRequestedByUid = req.user.uid;
        old.updatedAt = Date.now();
        delete old.failure;
        return old;
      });
      res.json({ ok: true });
    }),
  );
  router.post(
    "/submissions/:id/clearer-images",
    asyncRoute(async (req, res) => {
      owner(req);
      const r = await getScript(req);
      await transaction(r.id, (old) => {
        if (
          !old ||
          old.revision !== Number(req.body.revision) ||
          ["queued", "reviewing"].includes(old.status)
        )
          C.fail("Submission changed or is being reviewed.", 409);
        old.note = C.text(req.body.note, 1000);
        old.status = "needs_images";
        old.updatedAt = Date.now();
        return old;
      });
      res.json({ ok: true });
    }),
  );
  router.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    let status = err.status || 500,
      message =
        status < 500
          ? err.message
          : "Review service could not complete the request. Please retry.";
    if (err.code === "LIMIT_FILE_SIZE") {
      status = 400;
      message = "A file exceeds the upload size limit.";
    } else if (err instanceof multer.MulterError) {
      status = 400;
      message = "Too many files or an invalid upload.";
    } else if (err instanceof SyntaxError) {
      status = 400;
      message = "Invalid request data.";
    } else if (err.status === 503) message = err.message;
    if (status >= 500)
      console.error("Descriptive review request failed:", err.code || err.name);
    res.status(status).json({ error: message });
  });
  return router;
};
