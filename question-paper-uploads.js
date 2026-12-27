/* Photograph, arrange and submit question papers. */
(() => {
  "use strict";
  const Q = window.QuestionPaperUploads, $ = id => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const S = { user: null, pages: [], exams: [], sectionId: "", busy: false, requestId: null, catalogRequest: 0, listRequest: 0 };
  firebase.initializeApp({ apiKey: "AIzaSyAszVhWXUUOYLQ7VimKmPKf1yEu_CI9RCE", authDomain: "stpatricks-questionbank.firebaseapp.com", projectId: "stpatricks-questionbank", appId: "1:917615322861:web:c6c890aa2184dd395b8ee4" });
  const ctx = () => ({ year: $("qp-year").value, classId: $("qp-class").value, sectionId: S.sectionId, examId: $("qp-exam").value, subject: $("qp-subject").value });
  function notice(text, error = false) { $("qp-message").hidden = false; $("qp-message").textContent = text; $("qp-message").className = "qp-notice " + (error ? "qp-error" : ""); }
  function clearNotice() { $("qp-message").hidden = true; $("qp-message").textContent = ""; }
  function options(id, rows, placeholder, selected = "") {
    const select = $(id); select.replaceChildren(new Option(placeholder, ""));
    rows.forEach(row => select.add(new Option(row.name || row.id, row.id)));
    select.value = rows.some(row => row.id === selected) ? selected : "";
  }
  function busy(value) {
    S.busy = value;
    $("qp-form").querySelectorAll("button, input, select").forEach(el => el.disabled = value);
    $("qp-submit").disabled = value || !S.pages.length;
    $("qp-submit").textContent = value ? "Saving…" : "Save Question Paper";
  }
  function changed() { S.requestId = null; }
  function subjects(selected = "") {
    const exam = S.exams.find(e => e.id === $("qp-exam").value);
    options("qp-subject", (exam?.subjects || []).map(name => ({ id: name, name })), "Select subject", selected);
    if (exam?.subjects.length === 1) $("qp-subject").value = exam.subjects[0];
  }
  async function catalog(level = "class", prefill = false) {
    const ticket = ++S.catalogRequest, c = ctx();
    S.exams = []; options("qp-exam", [], "Loading saved exams…"); options("qp-subject", [], "Select exam first");
    $("qp-academic-year").textContent = c.year;
    if (level === "year") { options("qp-class", [], "Loading saved classes…"); S.sectionId = ""; c.classId = ""; c.sectionId = ""; }
    if (level === "class") {
      // Carry the Section Tools context without asking for a section again.
      S.sectionId = prefill ? params.get("sectionId") || (!params.has("classId") ? localStorage.getItem("sp_selectedSectionId") || "" : "") : "";
      c.sectionId = S.sectionId;
    }
    if (!c.year) { options("qp-class", [], "Select academic year"); options("qp-exam", [], "Select class first"); return; }
    try {
      const data = await Q.request(S.user, "/catalog" + Q.query({ year: c.year, classId: c.classId, sectionId: c.sectionId }));
      if (ticket !== S.catalogRequest) return;
      if (level === "year") {
        options("qp-class", data.classes, "Select class", prefill ? params.get("classId") || localStorage.getItem("sp_selectedClassId") || "" : "");
        if ($("qp-class").value) return catalog("class", prefill);
      }
      S.exams = data.exams;
      options("qp-exam", data.exams, "Select exam", prefill ? params.get("examId") || "" : "");
      subjects(prefill ? params.get("subject") || "" : "");
    } catch (error) {
      if (ticket === S.catalogRequest && S.sectionId && error.message === "Choose a saved section.") { S.sectionId = ""; return catalog("class"); }
      if (ticket === S.catalogRequest) { options("qp-exam", [], "Could not load exams"); notice(error.message, true); }
    }
  }
  async function imageBlob(blob, rotation = 0) {
    if (!/^(image\/(jpeg|png|webp))$/.test(blob.type)) throw Error("Use JPEG, PNG or WebP question-paper images.");
    if (blob.size > 30 * 1024 * 1024) throw Error("Choose images smaller than 30 MB before resizing.");
    const url = URL.createObjectURL(blob);
    try {
      const image = await new Promise((resolve, reject) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = () => reject(Error("An image could not be read. Choose a clear JPEG, PNG or WebP photo.")); img.src = url; });
      const scale = Math.min(1, 2600 / Math.max(image.width, image.height)), width = Math.round(image.width * scale), height = Math.round(image.height * scale);
      const canvas = document.createElement("canvas"), context = canvas.getContext("2d");
      canvas.width = rotation % 180 ? height : width; canvas.height = rotation % 180 ? width : height;
      context.fillStyle = "white"; context.fillRect(0, 0, canvas.width, canvas.height); context.translate(canvas.width / 2, canvas.height / 2); context.rotate(rotation * Math.PI / 180); context.drawImage(image, -width / 2, -height / 2, width, height);
      const output = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.92));
      if (!output || output.size > 5 * 1024 * 1024) throw Error("An image is too large after resizing. Photograph it at a lower resolution.");
      return output;
    } finally { URL.revokeObjectURL(url); }
  }
  function renderPages() {
    $("qp-count").textContent = S.pages.length ? S.pages.length + " image(s) · " + (S.pages.reduce((n, p) => n + p.blob.size, 0) / 1048576).toFixed(1) + " MB" : "No images added.";
    $("qp-pages").replaceChildren();
    S.pages.forEach((page, i) => {
      const tile = document.createElement("div"); tile.className = "qp-page-tile";
      tile.innerHTML = '<strong>Image ' + (i + 1) + '</strong><img alt="Question-paper page preview"><div class="qp-actions"><button type="button" data-action="up" aria-label="Move image up">↑</button><button type="button" data-action="down" aria-label="Move image down">↓</button><button type="button" data-action="rotate">Rotate</button><button type="button" data-action="remove">Remove</button></div>';
      tile.querySelector("img").src = page.url;
      tile.querySelector('[data-action="up"]').disabled = i === 0;
      tile.querySelector('[data-action="down"]').disabled = i === S.pages.length - 1;
      tile.onclick = async event => {
        if (S.busy || !event.target.dataset.action) return;
        const action = event.target.dataset.action;
        if (action === "rotate") {
          busy(true);
          try { const blob = await imageBlob(page.blob, 90); URL.revokeObjectURL(page.url); page.blob = blob; page.url = URL.createObjectURL(blob); }
          catch (error) { notice(error.message, true); }
          finally { busy(false); }
        } else if (action === "remove") { URL.revokeObjectURL(page.url); S.pages.splice(i, 1); }
        else { const target = action === "up" ? i - 1 : i + 1; if (target >= 0 && target < S.pages.length) [S.pages[i], S.pages[target]] = [S.pages[target], S.pages[i]]; }
        changed(); renderPages();
      };
      $("qp-pages").appendChild(tile);
    });
    $("qp-submit").disabled = S.busy || !S.pages.length;
  }
  async function addFiles(input) {
    const files = Array.from(input.files || []); input.value = "";
    if (S.busy || !files.length) return;
    if (S.pages.length + files.length > 30) return notice("A paper can contain up to 30 images.", true);
    busy(true);
    const additions = [];
    try {
      for (const file of files) additions.push({ blob: await imageBlob(file) });
      if ([...S.pages, ...additions].reduce((n, p) => n + p.blob.size, 0) > 24 * 1024 * 1024) throw Error("The paper exceeds 24 MB. Use smaller images.");
      additions.forEach(page => { page.url = URL.createObjectURL(page.blob); S.pages.push(page); });
      changed(); clearNotice();
    } catch (error) { notice(error.message, true); }
    finally { busy(false); renderPages(); }
  }
  async function submissions(all = false) {
    if (!Q.isAdmin(S.user) || !$("qp-submissions")) return;
    const ticket = ++S.listRequest;
    $("qp-submissions").textContent = "Loading papers…";
    try {
      const c = ctx(), filters = all ? {} : { year: c.year, classId: c.classId, sectionId: c.sectionId, examId: c.examId, subject: c.subject };
      const data = await Q.request(S.user, "/submissions" + Q.query(filters));
      if (ticket !== S.listRequest || !Q.isAdmin(S.user) || !$("qp-submissions")) return;
      $("qp-submissions").replaceChildren();
      if (!data.submissions.length) $("qp-submissions").textContent = "No matching question papers have been submitted.";
      data.submissions.forEach(paper => {
        const card = document.createElement("article"); card.className = "qp-submission";
        card.innerHTML = '<h3>' + Q.esc(paper.context.className + " · " + paper.context.subject + " · " + paper.context.examName) + '</h3><p>' + Q.esc(paper.pageCount + " images · " + paper.context.year) + '</p><p class="qp-muted">' + Q.esc(paper.teacherName + " · " + Q.date(paper.createdAt)) + '</p><div class="qp-actions"><button type="button" data-action="preview">View Images</button><button type="button" data-action="download" class="qp-secondary">Download Images ZIP</button><a class="qp-link" href="exam-builder.html?uploadedPaper=' + encodeURIComponent(paper.id) + '">Use in Foundation Exam Builder</a></div>';
        card.querySelector('[data-action="preview"]').onclick = () => Q.preview(S.user, paper);
        card.querySelector('[data-action="download"]').onclick = async event => {
          event.target.disabled = true;
          try { Q.save(await Q.packet(S.user, [paper], "", null, notice), Q.safeName(paper.context.className + "_" + paper.context.subject + "_" + paper.context.examName) + "_images.zip"); notice("Question-paper images downloaded in page order."); }
          catch (error) { notice(error.message, true); }
          finally { event.target.disabled = false; }
        };
        $("qp-submissions").appendChild(card);
      });
    } catch (error) { if (ticket === S.listRequest && $("qp-submissions")) $("qp-submissions").textContent = error.message; }
  }
  function mountSubmissionList(user) {
    ++S.listRequest;
    $("qp-admin")?.remove();
    if (!Q.isAdmin(user)) return;
    const panel = document.createElement("section"); panel.id = "qp-admin"; panel.className = "qp-card";
    panel.innerHTML = '<h2>Submitted Question Papers</h2><div class="qp-actions"><button id="qp-refresh" type="button">Show Matching Papers</button><button id="qp-all" type="button" class="qp-secondary">Show All Papers</button></div><div id="qp-submissions"></div>';
    document.querySelector(".qp-main").appendChild(panel);
    $("qp-refresh").onclick = () => submissions(); $("qp-all").onclick = () => submissions(true);
  }
  $("qp-camera").onclick = () => $("qp-camera-input").click(); $("qp-choose").onclick = () => $("qp-files").click();
  $("qp-files").onchange = event => addFiles(event.target); $("qp-camera-input").onchange = event => addFiles(event.target);
  $("qp-year").onchange = () => { changed(); catalog("year"); };
  $("qp-class").onchange = () => { changed(); catalog("class"); };
  $("qp-exam").onchange = () => { changed(); subjects(); }; $("qp-subject").onchange = changed;
  $("qp-form").onsubmit = async event => {
    event.preventDefault(); if (S.busy || !S.pages.length) return;
    if (!S.exams.some(exam => exam.id === ctx().examId && exam.subjects.includes(ctx().subject))) return notice("Select a saved class, exam and subject.", true);
    busy(true); S.requestId ||= crypto.randomUUID();
    notice("Saving…");
    try {
      const form = new FormData(); form.append("context", JSON.stringify(ctx())); form.append("requestId", S.requestId);
      S.pages.forEach((page, i) => form.append("pages", page.blob, "page_" + String(i + 1).padStart(3, "0") + ".jpg"));
      const result = await Q.request(S.user, "/submissions", { method: "POST", body: form });
      S.pages.forEach(page => URL.revokeObjectURL(page.url)); S.pages = []; S.requestId = null;
      notice("Saved " + result.pageCount + " question-paper image(s).");
      if (Q.isAdmin(S.user)) submissions();
    } catch (error) { notice(error.message, true); }
    finally { busy(false); renderPages(); }
  };
  window.addEventListener("beforeunload", event => { if (S.pages.length || S.busy) { event.preventDefault(); event.returnValue = ""; } });
  firebase.auth().onAuthStateChanged(async user => {
    if (!user) { location.replace("index.html"); return; }
    S.user = user; mountSubmissionList(user);
    $("qp-upload-card").hidden = false;
    try {
      const data = await Q.request(user, "/catalog");
      const selected = params.get("year") || localStorage.getItem("sp_selectedYear") || data.years[0]?.id || "";
      const years = data.years.slice(); if (selected && !years.some(y => y.id === selected)) years.unshift({ id: selected, name: selected });
      options("qp-year", years, "Select academic year", selected);
      await catalog("year", true);
      if (Q.isAdmin(user)) submissions();
    } catch (error) { notice(error.message, true); }
  });
})();

