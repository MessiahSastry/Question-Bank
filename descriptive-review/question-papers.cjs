"use strict";
// Teacher image submissions are deliberately separate from answer-script reviews.
// Reuse the deployed service's encryption; no public image URLs or download tokens.
const crypto = require("node:crypto");
const C = require("./core.cjs");
const MAX_PAGES = 30, MAX_BYTES = 24 * 1024 * 1024;

module.exports = function createQuestionPaperRouter({ express, multer, admin, db, encryptionSecret, bucketName }) {
  const router = express.Router();
  const box = C.sealBox(encryptionSecret);
  const records = db.collection("campusQuestionPaperUploadsV1");
  const bucket = admin.storage().bucket(bucketName || "stpatricks-questionbank.firebasestorage.app");
  const route = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
  const encode = record => ({ sealed: box.seal(Buffer.from(JSON.stringify(record)), record.id).toString("base64") });
  const decode = snap => snap.exists ? JSON.parse(box.open(Buffer.from(snap.data().sealed, "base64"), snap.id).toString()) : null;
  const rows = snap => snap.docs.map(d => ({ ...d.data(), id: d.id }));
  const owner = req => { if (!C.isInCharge(req.user)) C.fail("Only Messiah Sastry's admin account can view submitted question papers.", 403); };
  const revisionOf = r => r.revision || 1;
  const summary = r => ({ id: r.id, context: r.context, maxMarks: r.maxMarks ?? null, pageCount: r.pages.length, totalBytes: r.pages.reduce((sum, p) => sum + p.size, 0), revision: revisionOf(r), createdAt: r.createdAt, updatedAt: r.updatedAt || r.createdAt, teacherName: r.teacherName, teacherEmail: r.teacherEmail });
  const upload = multer({ storage: multer.memoryStorage(), limits: { files: MAX_PAGES, fileSize: 5 * 1024 * 1024, fields: 3, fieldSize: 16384 } });

  router.use((req, res, next) => {
    res.set({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
    next();
  });
  router.use((req, res, next) => route(async () => {
    const token = /^Bearer (.+)$/.exec(req.headers.authorization || "");
    if (!token) C.fail("Please sign in with your school account.", 401);
    try { req.user = await admin.auth().verifyIdToken(token[1], true); }
    catch { C.fail("Your school sign-in has expired. Please sign in again.", 401); }
    if (!String(req.user.email || "").toLowerCase().endsWith("@stpatricksschool.com")) C.fail("Use your school account.", 403);
    const account = await admin.auth().getUser(req.user.uid);
    if (account.disabled || String(account.email || "").toLowerCase() !== String(req.user.email || "").toLowerCase()) C.fail("School account is not available.", 403);
    next();
  })(req, res, next));

  router.get("/capabilities", (req, res) => res.json({ maxMarks: true, manageOwnUploads: true }));

  async function catalog(raw) {
    const year = C.id(raw.year), yearRef = db.collection("years").doc(year);
    const classes = rows(await yearRef.collection("classes").get()).map(c => ({ id: c.id, name: c.name || c.id }));
    classes.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    if (!raw.classId && !raw.className) return { year, classes, sections: [], exams: [] };
    const cls = classes.find(c => raw.classId ? c.id === raw.classId : c.name === raw.className);
    if (!cls) C.fail("Choose a class from the saved school data.");
    const clsRef = yearRef.collection("classes").doc(cls.id);
    const sections = rows(await clsRef.collection("sections").get()).map(s => ({ id: s.id, name: s.name || s.id }));
    if (raw.sectionId && !sections.some(s => s.id === raw.sectionId)) C.fail("Choose a saved section.");
    const snapshots = await Promise.all([
      yearRef.collection("exams").doc("classGroups").collection(C.GROUPS[cls.name] || "default").get(),
      clsRef.collection("examOverrides").get(),
      raw.sectionId ? clsRef.collection("sections").doc(C.id(raw.sectionId)).collection("examOverrides").get() : Promise.resolve({ docs: [] }),
    ]);
    const exams = C.mergeExams(...snapshots.map(rows)).map(e => ({ id: e.id, name: e.name || e.id, subjects: C.subjects(e) }));
    return { year, classId: cls.id, className: cls.name, classes, sections, exams };
  }
  router.get("/catalog", route(async (req, res) => {
    if (!req.query.year) {
      const years = rows(await db.collection("years").get()).map(y => ({ id: y.id, name: y.name || y.id }));
      years.sort((a, b) => b.id.localeCompare(a.id, undefined, { numeric: true }));
      return res.json({ years });
    }
    res.json(await catalog(req.query));
  }));

  router.post("/submissions", C.withRawBodyUpload(upload.array("pages", MAX_PAGES)), route(async (req, res) => {
    const raw = JSON.parse(req.body.context || "{}");
    // Missing marks remain compatible with older saved papers and in-flight clients.
    let maxMarks = null;
    if (raw.maxMarks !== undefined && raw.maxMarks !== null && raw.maxMarks !== "") {
      if (!["number", "string"].includes(typeof raw.maxMarks)) C.fail("Enter Max Marks as a positive whole number.");
      maxMarks = Number(raw.maxMarks);
      if (!Number.isSafeInteger(maxMarks) || maxMarks <= 0) C.fail("Enter Max Marks as a positive whole number.");
    }
    const cat = await catalog(raw), exam = cat.exams.find(e => e.id === raw.examId);
    if (!exam || !exam.subjects.includes(raw.subject)) C.fail("Choose a saved exam and one of its configured subjects.");
    const context = { year: cat.year, classId: cat.classId, className: cat.className, sectionId: raw.sectionId ? C.id(raw.sectionId) : "", sectionName: cat.sections.find(s => s.id === raw.sectionId)?.name || "All sections", examId: exam.id, examName: exam.name, subject: raw.subject };
    const files = req.files || [];
    if (!files.length || files.length > MAX_PAGES) C.fail("Upload 1 to 30 question-paper images.");
    if (files.reduce((n, f) => n + f.buffer.length, 0) > MAX_BYTES) C.fail("The paper exceeds 24 MB. Use smaller images.");
    const types = files.map(f => {
      try { return C.checkFile(f); }
      catch (error) { C.fail(error.message.replace(/answer/g, "question-paper"), error.status); }
    });
    const requestId = C.text(req.body.requestId, 64);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) C.fail("Invalid upload request. Reload this page.");
    const id = "qp_" + requestId, ref = records.doc(id);
    const fingerprint = crypto.createHash("sha256").update(JSON.stringify(context));
    if (maxMarks !== null) fingerprint.update(JSON.stringify({ maxMarks }));
    files.forEach((f, i) => fingerprint.update(JSON.stringify([types[i], f.buffer.length])).update(f.buffer));
    const digest = fingerprint.digest("hex");
    let previous;
    await db.runTransaction(async tx => {
      const old = decode(await tx.get(ref));
      if (old) {
        if (old.ownerUid !== req.user.uid || old.digest !== digest) C.fail("This upload request has already been used. Start a new submission.", 409);
        if (old.status !== "submitted") C.fail("This upload is still being saved. Please wait before retrying.", 409);
        previous = old;
        return;
      }
      tx.set(ref, encode({ id, ownerUid: req.user.uid, digest, status: "uploading" }));
    });
    if (previous) return res.json({ id, pageCount: previous.pages.length, maxMarks: previous.maxMarks ?? null, saved: true });
    const saved = [];
    try {
      for (let i = 0; i < files.length; i++) {
        const path = "question-paper-uploads/v1/" + crypto.randomUUID();
        // Track attempted objects too, so a partial storage failure is cleaned up.
        saved.push({ path, type: types[i], size: files[i].buffer.length });
        await bucket.file(path).save(box.seal(files[i].buffer, path), { resumable: false, metadata: { contentType: "application/octet-stream", cacheControl: "private, no-store" } });
      }
      const record = { id, ownerUid: req.user.uid, digest, status: "submitted", context, maxMarks, pages: saved, revision: 1, teacherName: String(req.user.name || req.user.email).slice(0, 180), teacherEmail: req.user.email, createdAt: Date.now() };
      await ref.set(encode(record));
      res.status(201).json({ id, pageCount: saved.length, maxMarks, saved: true });
    } catch (error) {
      await Promise.allSettled(saved.map(f => bucket.file(f.path).delete()));
      await ref.delete().catch(() => {});
      throw error;
    }
  }));

  async function listSubmissions(req, mine) {
    const result = [];
    for (const doc of (await records.get()).docs) {
      const r = decode(doc);
      if (r?.status !== "submitted") continue;
      if (mine && r.ownerUid !== req.user.uid) continue;
      if (["year", "classId", "examId", "subject"].some(k => req.query[k] && r.context[k] !== req.query[k])) continue;
      // Class-wide papers remain available alongside section-specific submissions.
      if (req.query.sectionId && r.context.sectionId && r.context.sectionId !== req.query.sectionId) continue;
      result.push(summary(r));
    }
    return { submissions: result.sort((a, b) => b.createdAt - a.createdAt) };
  }
  router.get("/submissions", route(async (req, res) => { owner(req); res.json(await listSubmissions(req, false)); }));
  router.get("/my-submissions", route(async (req, res) => res.json(await listSubmissions(req, true))));
  function canManage(req, record) {
    if (!record) C.fail("Question paper not found.", 404);
    if (!C.canRead(req.user, record)) C.fail("You can only manage your own question papers.", 403);
  }
  async function submission(req) {
    const r = decode(await records.doc(C.id(req.params.id)).get());
    canManage(req, r);
    if (r?.status !== "submitted") C.fail("Question paper not found.", 404);
    return r;
  }
  router.get("/submissions/:id", route(async (req, res) => res.json(summary(await submission(req)))));
  router.get("/submissions/:id/pages/:page", route(async (req, res) => {
    const r = await submission(req);
    if (req.query.revision && Number(req.query.revision) !== revisionOf(r)) C.fail("This paper changed. Reopen it and try again.", 409);
    if (!/^\d+$/.test(req.params.page)) C.fail("Image not found.", 404);
    const page = r.pages[Number(req.params.page)];
    if (!page) C.fail("Image not found.", 404);
    const [encrypted] = await bucket.file(page.path).download();
    res.type(page.type).send(box.open(encrypted, page.path));
  }));

  function editOperation(req, kind, details) {
    const revision = Number(req.body.revision), id = req.body.operationId;
    if (!Number.isSafeInteger(revision) || revision < 1 || !["number", "string"].includes(typeof req.body.revision)) C.fail("Reload the saved paper before making changes.");
    if (typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) C.fail("Invalid edit request. Reload the saved paper.");
    return { id, revision, signature: crypto.createHash("sha256").update(JSON.stringify([kind, revision, details])).digest("hex") };
  }
  function existingOperation(record, operation) {
    const previous = (record.operations || []).find(op => op.id === operation.id);
    if (previous && previous.signature !== operation.signature) C.fail("This edit request has already been used.", 409);
    return !!previous;
  }
  function editable(req, record, operation) {
    canManage(req, record);
    if (existingOperation(record, operation)) return false;
    if (record.status !== "submitted") C.fail("Question paper not found.", 404);
    if (revisionOf(record) !== operation.revision) C.fail("This paper changed. Reopen it and try again.", 409);
    return true;
  }
  async function changePaper(req, operation, apply) {
    const ref = records.doc(C.id(req.params.id));
    return db.runTransaction(async tx => {
      const record = decode(await tx.get(ref));
      if (!editable(req, record, operation)) return { record, duplicate: true };
      apply(record);
      record.revision = revisionOf(record) + 1; record.updatedAt = Date.now();
      record.operations = [...(record.operations || []), { id: operation.id, signature: operation.signature }].slice(-20);
      tx.set(ref, encode(record)); return { record, duplicate: false };
    });
  }
  const editReceipt = record => ({ ...summary(record), deleted: record.status === "deleted", saved: true });
  async function cleanupDeleted(record) {
    const paths = record.pendingDeletes || []; if (!paths.length) return;
    const results = await Promise.allSettled(paths.map(path => bucket.file(path).delete()));
    const removed = new Set(paths.filter((_, i) => results[i].status === "fulfilled" || results[i].reason?.code === 404));
    if (!removed.size) return;
    try {
      await db.runTransaction(async tx => {
        const ref = records.doc(record.id), current = decode(await tx.get(ref)); if (!current) return;
        current.pendingDeletes = (current.pendingDeletes || []).filter(path => !removed.has(path));
        tx.set(ref, encode(current));
      });
    } catch { console.warn("Question-paper cleanup will be retried."); }
  }
  router.post("/submissions/:id/pages", C.withRawBodyUpload(upload.array("pages", MAX_PAGES)), route(async (req, res) => {
    const files = req.files || [];
    if (!files.length) C.fail("Choose images to add.");
    const types = files.map(file => { try { return C.checkFile(file); } catch (error) { C.fail(error.message.replace(/answer/g, "question-paper"), error.status); } });
    const fileDigest = crypto.createHash("sha256");
    files.forEach((file, i) => fileDigest.update(JSON.stringify([types[i], file.buffer.length])).update(file.buffer));
    const operation = editOperation(req, "add", fileDigest.digest("hex"));
    const current = decode(await records.doc(C.id(req.params.id)).get());
    if (!editable(req, current, operation)) return res.json(editReceipt(current));
    const addedBytes = files.reduce((sum, file) => sum + file.buffer.length, 0);
    const checkLimits = record => {
      if (record.pages.length + files.length > MAX_PAGES || record.pages.reduce((sum, file) => sum + file.size, 0) + addedBytes > MAX_BYTES) C.fail("A paper can contain up to 30 images and 24 MB.");
    };
    checkLimits(current);
    const added = []; let committed = false;
    try {
      for (let i = 0; i < files.length; i++) {
        const path = "question-paper-uploads/v1/" + crypto.randomUUID();
        added.push({ path, type: types[i], size: files[i].buffer.length });
        await bucket.file(path).save(box.seal(files[i].buffer, path), { resumable: false, metadata: { contentType: "application/octet-stream", cacheControl: "private, no-store" } });
      }
      const result = await changePaper(req, operation, record => { checkLimits(record); record.pages.push(...added); });
      committed = !result.duplicate;
      if (!committed) await Promise.allSettled(added.map(file => bucket.file(file.path).delete()));
      res.json(editReceipt(result.record));
    } catch (error) {
      if (!committed) await Promise.allSettled(added.map(file => bucket.file(file.path).delete()));
      throw error;
    }
  }));
  router.delete("/submissions/:id/pages", route(async (req, res) => {
    const indices = req.body.pages;
    if (!Array.isArray(indices) || !indices.length || indices.length > MAX_PAGES || new Set(indices).size !== indices.length || indices.some(i => !Number.isInteger(i) || i < 0)) C.fail("Select the images to delete.");
    const selected = [...indices].sort((a, b) => a - b), operation = editOperation(req, "delete-images", selected);
    const result = await changePaper(req, operation, record => {
      if (selected.some(i => i >= record.pages.length)) C.fail("An image is no longer available. Reopen the paper.", 409);
      const removed = new Set(selected);
      record.pendingDeletes = [...(record.pendingDeletes || []), ...record.pages.filter((_, i) => removed.has(i)).map(file => file.path)];
      record.pages = record.pages.filter((_, i) => !removed.has(i));
      if (!record.pages.length) { record.status = "deleted"; record.deletedAt = Date.now(); }
    });
    await cleanupDeleted(result.record); res.json(editReceipt(result.record));
  }));
  router.delete("/submissions/:id", route(async (req, res) => {
    const operation = editOperation(req, "delete-paper", "all");
    const result = await changePaper(req, operation, record => {
      record.pendingDeletes = [...(record.pendingDeletes || []), ...record.pages.map(file => file.path)];
      record.pages = []; record.status = "deleted"; record.deletedAt = Date.now();
    });
    await cleanupDeleted(result.record); res.json(editReceipt(result.record));
  }));
  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    let status = error.status || 500;
    if (error instanceof multer.MulterError || error instanceof SyntaxError) status = 400;
    const message = error instanceof multer.MulterError ? "Use up to 30 images, each smaller than 5 MB." : status < 500 ? error.message : "The question-paper service could not complete this request. Please retry.";
    if (status >= 500) console.error("Question paper upload failed:", error.code || error.name);
    res.status(status).json({ error: message });
  });
  return router;
};

