/* Photograph, arrange and submit question papers. */
(() => {
  "use strict";
  const Q = window.QuestionPaperUploads, $ = id => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const S = { user: null, pages: [], exams: [], sectionId: "", busy: false, requestId: null, catalogRequest: 0, listRequest: 0, features: null, editor: null, deletion: null };
  firebase.initializeApp({ apiKey: "AIzaSyAszVhWXUUOYLQ7VimKmPKf1yEu_CI9RCE", authDomain: "stpatricks-questionbank.firebaseapp.com", projectId: "stpatricks-questionbank", appId: "1:917615322861:web:c6c890aa2184dd395b8ee4" });
  const ctx = () => ({ year: $("qp-year").value, classId: $("qp-class").value, sectionId: S.sectionId, examId: $("qp-exam").value, subject: $("qp-subject").value, maxMarks: $("qp-max-marks").value ? Number($("qp-max-marks").value) : null });
  function notice(text, error = false) { $("qp-message").hidden = false; $("qp-message").textContent = text; $("qp-message").className = "qp-notice " + (error ? "qp-error" : ""); }
  function clearNotice() { $("qp-message").hidden = true; $("qp-message").textContent = ""; }
  async function ensureFeatures() {
    if (!S.features?.manageOwnUploads || !S.features?.maxMarks) S.features = await Q.request(S.user, "/capabilities");
    if (!S.features.manageOwnUploads || !S.features.maxMarks) throw Error("The update is loading. Please try again shortly.");
  }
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
    const admin = Q.isAdmin(S.user), target = admin ? $("qp-submissions") : $("qp-my-submissions");
    if (!S.user || !target) return;
    const ticket = ++S.listRequest;
    target.textContent = "Loading papers…";
    try {
      const c = ctx(), filters = admin ? all ? {} : { year: c.year, classId: c.classId, sectionId: c.sectionId, examId: c.examId, subject: c.subject } : { year: c.year };
      const data = await Q.request(S.user, (admin ? "/submissions" : "/my-submissions") + Q.query(filters));
      if (ticket !== S.listRequest || !target.isConnected) return;
      target.replaceChildren();
      if (!data.submissions.length) target.textContent = admin ? "No matching question papers." : "No uploads yet.";
      data.submissions.forEach(paper => {
        const card = document.createElement("article"); card.className = "qp-submission";
        card.innerHTML = '<h3>' + Q.esc(paper.context.className + " · " + paper.context.subject + " · " + paper.context.examName) + '</h3><p>' + Q.esc(paper.pageCount + " images" + (paper.maxMarks != null ? " · Max Marks: " + paper.maxMarks : "") + " · " + paper.context.year) + '</p>' + (admin ? '<p class="qp-muted">' + Q.esc(paper.teacherName + " · " + Q.date(paper.createdAt)) + '</p>' : '') + '<div class="qp-actions">' + (admin ? '' : '<button type="button" data-action="preview" class="qp-secondary">View</button>') + '<button type="button" data-action="add">Add Images</button><button type="button" data-action="delete" class="qp-danger">Delete</button>' + (admin ? '<button type="button" data-action="preview" class="qp-secondary">View Images</button><button type="button" data-action="download" class="qp-secondary">Download Images ZIP</button><a class="qp-link" href="exam-builder.html?uploadedPaper=' + encodeURIComponent(paper.id) + '">Use in Foundation Exam Builder</a>' : '') + '</div>';
        card.querySelector('[data-action="add"]').onclick = () => openEditor(paper, "add");
        card.querySelector('[data-action="delete"]').onclick = () => openEditor(paper, "delete");
        card.querySelector('[data-action="preview"]').onclick = () => Q.preview(S.user, paper);
        if (admin) card.querySelector('[data-action="download"]').onclick = async event => {
          event.target.disabled = true;
          try { Q.save(await Q.packet(S.user, [paper], "", null, notice), Q.safeName(paper.context.className + "_" + paper.context.subject + "_" + paper.context.examName) + "_images.zip"); notice("Question-paper images downloaded in page order."); }
          catch (error) { notice(error.message, true); }
          finally { event.target.disabled = false; }
        };
        target.appendChild(card);
      });
    } catch (error) { if (ticket === S.listRequest && target.isConnected) target.textContent = error.message; }
  }
  function mountSubmissionList(user) {
    ++S.listRequest;
    $("qp-admin")?.remove();
    $("qp-my-uploads")?.remove();
    const admin = Q.isAdmin(user), panel = document.createElement("section"); panel.id = admin ? "qp-admin" : "qp-my-uploads"; panel.className = "qp-card";
    panel.innerHTML = admin ? '<h2>Submitted Question Papers</h2><div class="qp-actions"><button id="qp-refresh" type="button">Show Matching Papers</button><button id="qp-all" type="button" class="qp-secondary">Show All Papers</button></div><div id="qp-submissions"></div>' : '<h2>My Uploads</h2><div class="qp-actions"><button id="qp-refresh" type="button" class="qp-secondary">Refresh</button></div><div id="qp-my-submissions"></div>';
    document.querySelector(".qp-main").appendChild(panel);
    $("qp-refresh").onclick = () => submissions(); if (admin) $("qp-all").onclick = () => submissions(true);
  }
  function editNotice(text, error = false) {
    $("qp-edit-message").hidden = false; $("qp-edit-message").textContent = text; $("qp-edit-message").className = "qp-notice " + (error ? "qp-error" : "");
  }
  function editorButtons() {
    const editor = S.editor, disabled = !editor?.ready || editor.busy || editor.loading;
    $("qp-manage-dialog").querySelectorAll("button,input").forEach(element => element.disabled = !!disabled);
    $("qp-manage-close").disabled = !!editor?.busy;
    $("qp-save-added").disabled = !!disabled || !editor?.extra.length;
    $("qp-delete-selected").disabled = !!disabled || !editor?.selected.size;
  }
  function editorBusy(value) {
    if (S.editor) S.editor.busy = value;
    editorButtons(); $("qp-delete-warning").querySelectorAll("button").forEach(button => button.disabled = value);
  }
  function discardEditor() {
    const editor = S.editor; if (!editor || editor.busy) return;
    editor.urls.forEach(url => URL.revokeObjectURL(url)); editor.extra.forEach(page => URL.revokeObjectURL(page.url));
    $("qp-added-pages").replaceChildren(); $("qp-saved-pages").replaceChildren();
    S.editor = null; S.deletion = null;
    if ($("qp-delete-warning").open) $("qp-delete-warning").close();
    if ($("qp-manage-dialog").open) $("qp-manage-dialog").close();
  }
  async function savedImages(editor) {
    editor.urls.forEach(url => URL.revokeObjectURL(url)); editor.urls = []; editor.selected.clear();
    $("qp-saved-pages").replaceChildren(); editor.loading = true; editorButtons();
    try {
      for (let i = 0; i < editor.paper.pageCount; i++) {
        const blob = await Q.request(S.user, "/submissions/" + encodeURIComponent(editor.paper.id) + "/pages/" + i + Q.query({ revision: editor.paper.revision }), { binary: true });
        if (S.editor !== editor) return;
        const url = URL.createObjectURL(blob); editor.urls.push(url);
        const tile = document.createElement("div"); tile.className = "qp-page-tile";
        const label = document.createElement("label"); label.className = "qp-save-image-label";
        const checkbox = document.createElement("input"); checkbox.type = "checkbox"; checkbox.value = i;
        label.append(checkbox, document.createTextNode("Image " + (i + 1)));
        const image = document.createElement("img"); image.src = url; image.alt = "Saved question-paper image " + (i + 1);
        checkbox.onchange = () => { if (checkbox.checked) editor.selected.add(i); else editor.selected.delete(i); editorButtons(); };
        tile.append(label, image); $("qp-saved-pages").appendChild(tile);
      }
    } catch (error) { if (S.editor === editor) editNotice(error.message, true); }
    finally { if (S.editor === editor) { editor.loading = false; editorButtons(); } }
  }
  async function openEditor(paper, mode) {
    if (S.editor?.busy) return;
    discardEditor();
    const editor = S.editor = { paper, mode, extra: [], selected: new Set(), urls: [], ready: false, loading: true, busy: false, operationId: null };
    $("qp-manage-title").textContent = mode === "add" ? "Add Images" : "Delete Images";
    $("qp-manage-close").textContent = mode === "add" ? "Cancel" : "Close";
    $("qp-manage-paper").textContent = paper.context.className + " · " + paper.context.subject + " · " + paper.context.examName;
    $("qp-add-panel").hidden = mode !== "add"; $("qp-delete-panel").hidden = mode !== "delete";
    $("qp-edit-message").hidden = true; $("qp-added-pages").replaceChildren(); $("qp-saved-pages").replaceChildren();
    $("qp-manage-dialog").showModal(); editorButtons();
    try {
      await ensureFeatures();
      const current = await Q.request(S.user, "/submissions/" + encodeURIComponent(paper.id));
      if (S.editor !== editor) return;
      editor.paper = current; editor.ready = true; editor.loading = false;
      $("qp-manage-paper").textContent += " · " + current.pageCount + " images";
      if (mode === "delete") await savedImages(editor); else editorButtons();
    } catch (error) { if (S.editor === editor) { editor.loading = false; editNotice(error.message, true); editorButtons(); } }
  }
  function addedPages() {
    const editor = S.editor; if (!editor) return;
    $("qp-added-pages").replaceChildren();
    editor.extra.forEach((page, i) => {
      const tile = document.createElement("div"); tile.className = "qp-page-tile";
      tile.innerHTML = '<strong>New Image ' + (i + 1) + '</strong><img alt="New question-paper image"><div class="qp-actions"><button type="button" data-action="up" aria-label="Move new image up">↑</button><button type="button" data-action="down" aria-label="Move new image down">↓</button><button type="button" data-action="rotate">Rotate</button><button type="button" data-action="remove">Remove</button></div>';
      tile.querySelector("img").src = page.url;
      tile.onclick = async event => {
        const action = event.target.dataset.action; if (!action || editor.busy || editor.loading) return;
        if (action === "rotate") {
          editorBusy(true);
          try { const blob = await imageBlob(page.blob, 90); URL.revokeObjectURL(page.url); page.blob = blob; page.url = URL.createObjectURL(blob); }
          catch (error) { editNotice(error.message, true); }
          finally { editorBusy(false); }
        } else if (action === "remove") { URL.revokeObjectURL(page.url); editor.extra.splice(i, 1); }
        else { const target = action === "up" ? i - 1 : i + 1; if (target >= 0 && target < editor.extra.length) [editor.extra[i], editor.extra[target]] = [editor.extra[target], editor.extra[i]]; }
        editor.operationId = null; addedPages();
      };
      $("qp-added-pages").appendChild(tile);
    });
    editorButtons();
  }
  async function addToSaved(input) {
    const files = Array.from(input.files || []); input.value = "";
    const editor = S.editor; if (!editor?.ready || editor.busy || editor.loading || !files.length) return;
    if (editor.paper.pageCount + editor.extra.length + files.length > 30) return editNotice("A paper can contain up to 30 images.", true);
    editorBusy(true);
    try {
      const extra = []; for (const file of files) extra.push({ blob: await imageBlob(file) });
      if (editor.paper.totalBytes + [...editor.extra, ...extra].reduce((sum, page) => sum + page.blob.size, 0) > 24 * 1024 * 1024) throw Error("The paper exceeds 24 MB.");
      extra.forEach(page => { page.url = URL.createObjectURL(page.blob); editor.extra.push(page); });
      editor.operationId = null; $("qp-edit-message").hidden = true;
    } catch (error) { editNotice(error.message, true); }
    finally { editorBusy(false); addedPages(); }
  }
  async function saveAdded() {
    const editor = S.editor; if (!editor?.ready || editor.busy || !editor.extra.length) return;
    editor.operationId ||= crypto.randomUUID(); editorBusy(true); editNotice("Saving…");
    try {
      const form = new FormData(); form.append("revision", editor.paper.revision); form.append("operationId", editor.operationId);
      editor.extra.forEach((page, i) => form.append("pages", page.blob, "added_" + (i + 1) + ".jpg"));
      const result = await Q.request(S.user, "/submissions/" + encodeURIComponent(editor.paper.id) + "/pages", { method: "POST", body: form });
      const count = editor.extra.length; editorBusy(false); discardEditor(); notice(result.deleted ? "This paper has been deleted." : "Added " + count + " image(s)."); submissions();
    } catch (error) { editNotice(error.message, true); }
    finally { if (S.editor === editor) editorBusy(false); }
  }
  function warnDelete(kind) {
    const editor = S.editor; if (!editor?.ready || editor.busy || editor.loading) return;
    const pages = [...editor.selected]; if (kind === "images" && !pages.length) return;
    S.deletion = { kind, pages, revision: editor.paper.revision, id: editor.paper.id, operationId: crypto.randomUUID(), step: 1 };
    $("qp-delete-title").textContent = kind === "paper" ? "Delete Paper?" : "Delete Selected Images?";
    $("qp-delete-text").textContent = kind === "paper" ? "Delete this question paper and all " + editor.paper.pageCount + " images?" : "Delete " + pages.length + " selected image(s)?";
    $("qp-delete-error").hidden = true; $("qp-delete-confirm").textContent = "Continue"; $("qp-delete-confirm").classList.remove("qp-danger");
    $("qp-delete-warning").showModal(); $("qp-delete-cancel").focus();
  }
  async function confirmDelete() {
    const deletion = S.deletion, editor = S.editor; if (!deletion || !editor || editor.busy) return;
    if (deletion.step === 1) {
      deletion.step = 2; $("qp-delete-title").textContent = "Confirm Deletion";
      const whole = deletion.kind === "paper" || deletion.pages.length === editor.paper.pageCount;
      $("qp-delete-text").textContent = "Are you sure? " + (whole ? "The paper and its saved images will be removed." : "The selected images will be removed from this paper.");
      $("qp-delete-confirm").textContent = deletion.kind === "paper" ? "Delete Paper" : "Delete Selected Images"; $("qp-delete-confirm").classList.add("qp-danger"); $("qp-delete-cancel").focus(); return;
    }
    editorBusy(true);
    try {
      const result = await Q.request(S.user, "/submissions/" + encodeURIComponent(deletion.id) + (deletion.kind === "images" ? "/pages" : ""), { method: "DELETE", body: { revision: deletion.revision, operationId: deletion.operationId, ...(deletion.kind === "images" ? { pages: deletion.pages } : {}) } });
      $("qp-delete-warning").close(); S.deletion = null; editorBusy(false);
      if (result.deleted) discardEditor();
      else { editor.paper = result; await savedImages(editor); }
      notice(result.deleted ? "Question paper deleted." : "Deleted " + deletion.pages.length + " image(s)."); submissions();
    } catch (error) { $("qp-delete-error").textContent = error.message; $("qp-delete-error").hidden = false; }
    finally { if (S.editor === editor) editorBusy(false); }
  }
  $("qp-manage-close").onclick = discardEditor;
  $("qp-manage-dialog").addEventListener("cancel", event => { if (S.editor?.busy) event.preventDefault(); });
  $("qp-manage-dialog").addEventListener("close", () => { if (!$("qp-manage-dialog").open && S.editor) discardEditor(); });
  $("qp-add-camera").onclick = () => $("qp-add-camera-input").click(); $("qp-add-choose").onclick = () => $("qp-add-files").click();
  $("qp-add-camera-input").onchange = event => addToSaved(event.target); $("qp-add-files").onchange = event => addToSaved(event.target);
  $("qp-save-added").onclick = saveAdded; $("qp-delete-selected").onclick = () => warnDelete("images"); $("qp-delete-paper").onclick = () => warnDelete("paper");
  $("qp-delete-cancel").onclick = () => $("qp-delete-warning").close(); $("qp-delete-confirm").onclick = confirmDelete;
  $("qp-delete-warning").addEventListener("cancel", event => { if (S.editor?.busy) event.preventDefault(); });
  $("qp-delete-warning").addEventListener("close", () => { if (!$("qp-delete-warning").open) S.deletion = null; });
  $("qp-camera").onclick = () => $("qp-camera-input").click(); $("qp-choose").onclick = () => $("qp-files").click();
  $("qp-files").onchange = event => addFiles(event.target); $("qp-camera-input").onchange = event => addFiles(event.target);
  $("qp-year").onchange = () => { changed(); catalog("year"); };
  $("qp-class").onchange = () => { changed(); catalog("class"); };
  $("qp-exam").onchange = () => { changed(); subjects(); }; $("qp-subject").onchange = changed;
  $("qp-max-marks").oninput = changed;
  $("qp-form").onsubmit = async event => {
    event.preventDefault(); if (S.busy || !S.pages.length) return;
    if (!S.exams.some(exam => exam.id === ctx().examId && exam.subjects.includes(ctx().subject))) return notice("Select a saved class, exam and subject.", true);
    if (!Number.isSafeInteger(ctx().maxMarks) || ctx().maxMarks <= 0) return notice("Enter Max Marks as a positive whole number.", true);
    busy(true); S.requestId ||= crypto.randomUUID();
    notice("Saving…");
    try {
      await ensureFeatures();
      const form = new FormData(); form.append("context", JSON.stringify(ctx())); form.append("requestId", S.requestId);
      S.pages.forEach((page, i) => form.append("pages", page.blob, "page_" + String(i + 1).padStart(3, "0") + ".jpg"));
      const result = await Q.request(S.user, "/submissions", { method: "POST", body: form });
      S.pages.forEach(page => URL.revokeObjectURL(page.url)); S.pages = []; S.requestId = null;
      notice("Saved " + result.pageCount + " question-paper image(s).");
      submissions();
    } catch (error) { notice(error.message, true); }
    finally { busy(false); renderPages(); }
  };
  window.addEventListener("beforeunload", event => { if (S.pages.length || S.busy || S.editor?.extra.length || S.editor?.busy) { event.preventDefault(); event.returnValue = ""; } });
  firebase.auth().onAuthStateChanged(async user => {
    if (!user) QBScreenLock.clear(); else if (!(await QBScreenLock.ensure(user))) return;
    if (!user) { location.replace("index.html"); return; }
    S.user = user; mountSubmissionList(user);
    $("qp-upload-card").hidden = false;
    try {
      const data = await Q.request(user, "/catalog");
      const selected = params.get("year") || localStorage.getItem("sp_selectedYear") || data.years[0]?.id || "";
      const years = data.years.slice(); if (selected && !years.some(y => y.id === selected)) years.unshift({ id: selected, name: selected });
      options("qp-year", years, "Select academic year", selected);
      await catalog("year", true);
      submissions();
    } catch (error) { notice(error.message, true); }
  });
})();


