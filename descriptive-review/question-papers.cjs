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
  const summary = r => ({ id: r.id, context: r.context, pageCount: r.pages.length, createdAt: r.createdAt, teacherName: r.teacherName, teacherEmail: r.teacherEmail });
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
    if (previous) return res.json({ id, pageCount: previous.pages.length, saved: true });
    const saved = [];
    try {
      for (let i = 0; i < files.length; i++) {
        const path = "question-paper-uploads/v1/" + crypto.randomUUID();
        // Track attempted objects too, so a partial storage failure is cleaned up.
        saved.push({ path, type: types[i], size: files[i].buffer.length });
        await bucket.file(path).save(box.seal(files[i].buffer, path), { resumable: false, metadata: { contentType: "application/octet-stream", cacheControl: "private, no-store" } });
      }
      const record = { id, ownerUid: req.user.uid, digest, status: "submitted", context, pages: saved, teacherName: String(req.user.name || req.user.email).slice(0, 180), teacherEmail: req.user.email, createdAt: Date.now() };
      await ref.set(encode(record));
      res.status(201).json({ id, pageCount: saved.length, saved: true });
    } catch (error) {
      await Promise.allSettled(saved.map(f => bucket.file(f.path).delete()));
      await ref.delete().catch(() => {});
      throw error;
    }
  }));

  router.get("/submissions", route(async (req, res) => {
    owner(req);
    const result = [];
    for (const doc of (await records.get()).docs) {
      const r = decode(doc);
      if (r?.status !== "submitted") continue;
      if (["year", "classId", "examId", "subject"].some(k => req.query[k] && r.context[k] !== req.query[k])) continue;
      // Class-wide papers remain available alongside section-specific submissions.
      if (req.query.sectionId && r.context.sectionId && r.context.sectionId !== req.query.sectionId) continue;
      result.push(summary(r));
    }
    res.json({ submissions: result.sort((a, b) => b.createdAt - a.createdAt) });
  }));
  async function submission(req) {
    owner(req);
    const r = decode(await records.doc(C.id(req.params.id)).get());
    if (r?.status !== "submitted") C.fail("Question paper not found.", 404);
    return r;
  }
  router.get("/submissions/:id", route(async (req, res) => res.json(summary(await submission(req)))));
  router.get("/submissions/:id/pages/:page", route(async (req, res) => {
    const r = await submission(req);
    if (!/^\d+$/.test(req.params.page)) C.fail("Image not found.", 404);
    const page = r.pages[Number(req.params.page)];
    if (!page) C.fail("Image not found.", 404);
    const [encrypted] = await bucket.file(page.path).download();
    res.type(page.type).send(box.open(encrypted, page.path));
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
