/* Campus Connect: teacher submissions and Academic In-charge review queue. */
(() => {
  "use strict";
  const API =
    "https://asia-south1-stpatricks-questionbank.cloudfunctions.net/descriptiveReviewApi/api/v1/descriptive-reviews";
  const $ = (id) => document.getElementById(id),
    params = new URLSearchParams(location.search);
  const S = {
    user: null,
    inCharge: false,
    online: false,
    exams: [],
    pages: [],
    additionalPages: [],
    addPagesTarget: null,
    submissions: [],
    paper: null,
    papers: [],
    paperScope: "",
    paperLoading: false,
    paperRequest: 0,
    busy: false,
    request: 0,
    queueRequest: 0,
    queueFilterReady: false,
    urls: [],
    evidenceUrls: [],
    evidenceRequest: 0,
    currentReport: null,
    pendingReview: null,
    reviewStarting: false,
    modelCatalog: [],
    savedModel: "",
    modelSaving: false,
  };
  const statusNames = {
    awaiting_paper: "Awaiting Question Paper",
    pending: "Pending Review",
    queued: "Queued for Review",
    reviewing: "Reviewing",
    needs_images: "Clearer Images Required",
    completed: "Completed",
    verification_required: "Verification Required",
    paper_updated: "Question Paper Updated",
    failed: "Review Interrupted",
  };
  const esc = (v) =>
    String(v ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  const ctx = () => ({
    year: $("year").value.trim(),
    classId: $("classId").value,
    sectionId: $("sectionId").value,
    examId: $("examId").value,
    subject: $("subject").value,
    studentId: $("studentId").value,
    paperSet: $("studentPaperSet").value,
  });
  const identity = (c) =>
    JSON.stringify([
      c.year,
      c.classId,
      c.sectionId,
      c.examId,
      c.subject,
      c.studentId,
    ]);
  const scope = c => JSON.stringify([c.year, c.classId, c.sectionId, c.examId, c.subject]);
  const setOf = p => String(p?.paperSet || "1");
  const setLabel = p => "Set " + setOf(p);
  const selectedSetReady = () => !S.paperLoading && S.paperScope === scope(ctx()) && !!ctx().paperSet;
  const managedPaper = () => S.papers.find(p => setOf(p) === $("managePaperSet").value);
  const ready = () =>
    ["year", "classId", "sectionId", "examId", "subject"].every(
      (k) => ctx()[k],
    );
  const date = (n) =>
    new Date(n).toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
      dateStyle: "medium",
      timeStyle: "short",
    });
  const reviewText = (value) => String(value ?? "").replace(/\bAI-generated\b/gi, "automatically generated").replace(/\bAI\b/g, "automated review").replace(/\bChatGPT\b/gi, "review service");
  function notify(message, type = "", id = "message") {
    const e = $(id);
    e.textContent = reviewText(message);
    e.className = "notice " + type;
    e.hidden = false;
  }
  function confirmSaved(title, message) {
    $("confirmationTitle").textContent = title;
    $("confirmationMessage").textContent = message;
    $("confirmationDialog").showModal();
  }
  async function request(path, { body, method = "GET", binary = false } = {}) {
    if (!S.user) throw Error("Please sign in through Campus Connect.");
    const headers = { Authorization: "Bearer " + (await S.user.getIdToken()) },
      options = { method, headers, cache: "no-store" };
    if (body instanceof FormData) options.body = body;
    else if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      options.body = JSON.stringify(body);
    }
    let response;
    try {
      response = await fetch(API + path, options);
    } catch {
      throw Error(
        "The review service could not be reached. Please retry; the server may be starting.",
      );
    }
    if (!response.ok) {
      let data = {};
      try {
        data = await response.json();
      } catch {}
      throw Error(
        data.error ||
          (response.status === 404
            ? "The new review service is not deployed yet. Please retry after the server update."
            : "The review service returned an error. Please retry."),
      );
    }
    return binary ? response.blob() : response.json();
  }
  function run(fn) {
    return async (...args) => {
      try {
        await fn(...args);
      } catch (e) {
        notify(e.message, "error");
      }
    };
  }
  // Keep native selects as the data source; render the same custom menus as OMR.
  const dropdowns = new Map();
  function closeDropdowns(except) {
    for (const d of dropdowns.values()) if (d !== except) d.close();
  }
  function mountDropdowns() {
    if (!$("reviewSchoolHeader")) return;
    for (const select of document.querySelectorAll("main select, #modelDialog select, #changeSetDialog select")) {
      const label = document.querySelector('label[for="' + select.id + '"]');
      const host = document.createElement("div");
      host.className = "cdrop";
      const button = document.createElement("button");
      button.type = "button";
      button.className = "cdrop-btn";
      button.id = select.id + "-trigger";
      button.setAttribute("aria-haspopup", "listbox");
      button.setAttribute("aria-expanded", "false");
      button.setAttribute("aria-label", label?.textContent.trim() || select.id);
      const caption = document.createElement("span");
      caption.className = "cdrop-text";
      const arrow = document.createElement("span");
      arrow.className = "cdrop-chevron";
      arrow.setAttribute("aria-hidden", "true");
      button.append(caption, arrow);
      const list = document.createElement("div");
      list.className = "cdrop-list";
      list.id = select.id + "-list";
      list.setAttribute("role", "listbox");
      list.setAttribute("aria-label", label?.textContent.trim() || select.id);
      button.setAttribute("aria-controls", list.id);
      host.append(button, list);
      select.after(host);
      select.classList.add("native-select-hidden");
      if (label) label.htmlFor = button.id;
      let signature = "";
      const d = {
        close(focus = false) {
          host.classList.remove("open");
          button.setAttribute("aria-expanded", "false");
          if (focus && !button.disabled) button.focus();
        },
        sync() {
          const key = JSON.stringify([select.disabled, select.selectedIndex,
            [...select.options].map(o => [o.value, o.textContent, o.disabled])]);
          if (key === signature) return;
          signature = key;
          this.close();
          button.disabled = select.disabled;
          const chosen = select.selectedOptions[0];
          caption.textContent = chosen?.textContent || select.options[0]?.textContent || "—";
          button.setAttribute("aria-label", (label?.textContent.trim() || select.id) + ": " + caption.textContent);
          list.replaceChildren();
          for (const [i, option] of [...select.options].entries()) {
            const item = document.createElement("button");
            item.type = "button";
            item.className = "cdrop-item";
            item.setAttribute("role", "option");
            item.setAttribute("aria-selected", String(option.selected));
            item.disabled = option.disabled;
            item.tabIndex = -1;
            if (option.selected) item.classList.add("selected");
            const name = document.createElement("span");
            name.textContent = option.textContent;
            const check = document.createElement("span");
            check.className = "cdrop-check";
            check.textContent = "✓";
            check.setAttribute("aria-hidden", "true");
            item.append(name, check);
            item.onclick = () => {
              if (select.disabled || option.disabled) return;
              select.selectedIndex = i;
              d.sync();
              d.close(true);
              select.dispatchEvent(new Event("change", { bubbles: true }));
            };
            list.append(item);
          }
        },
      };
      dropdowns.set(select.id, d);
      const items = () => [...list.querySelectorAll("button:not(:disabled)")];
      function open(last = false) {
        if (button.disabled) return;
        closeDropdowns(d);
        host.classList.add("open");
        button.setAttribute("aria-expanded", "true");
        const rows = items();
        (last ? rows.at(-1) : rows.find(r => r.classList.contains("selected")) || rows[0])?.focus();
      }
      button.onclick = () => host.classList.contains("open") ? d.close() : open();
      button.onkeydown = e => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          open(e.key === "ArrowUp");
        }
      };
      host.addEventListener("keydown", e => {
        if (!host.classList.contains("open")) return;
        const rows = items(), i = rows.indexOf(document.activeElement);
        if (e.key === "Escape") { e.preventDefault(); d.close(true); }
        else if (e.key === "Tab") { d.close(true); }
        else if (e.target !== button && ["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
          e.preventDefault();
          const n = e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 :
            Math.max(0, Math.min(rows.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)));
          rows[n]?.focus();
        }
      });
      host.addEventListener("focusout", e => {
        if (e.relatedTarget && !host.contains(e.relatedTarget)) d.close();
      });
      select.addEventListener("change", () => d.sync());
      d.sync();
    }
    document.addEventListener("click", e => {
      if (!e.target.closest(".cdrop")) closeDropdowns();
    });
  }
  function syncDropdowns() {
    for (const d of dropdowns.values()) d.sync();
    const year = $("header-year");
    if (year) year.textContent = $("year").value.trim();
  }
  function options(id, rows, label, selected = "") {
    const el = $(id);
    el.replaceChildren(new Option(label, ""));
    for (const row of rows) el.add(new Option(row.name || row.id, row.id));
    el.value = selected;
    el.disabled = S.busy || !rows.length;
    dropdowns.get(id)?.sync();
  }
  function controls() {
    $("submitBtn").disabled =
      S.busy || !ready() || !selectedSetReady() || !ctx().studentId || !S.pages.length;
    $("clearBtn").disabled = S.busy || !S.pages.length;
    $("galleryBtn").disabled = S.busy || !ready() || !selectedSetReady() || !ctx().studentId;
    $("cameraBtn").disabled = $("galleryBtn").disabled;
    $("uploadPaperBtn").disabled =
      S.busy || !S.user || !ready() || S.paperLoading || S.paperScope !== scope(ctx()) || !$("managePaperSet").value || !$("questionPaper").files.length || (!S.inCharge && managedPaper() && !managedPaper().shared && managedPaper().canReplace === false);
    $("studentPaperSet").disabled = S.busy || S.paperLoading || S.papers.length < 2;
    $("managePaperSet").disabled = S.busy || S.paperLoading || !ready() || S.paperScope !== scope(ctx());
    $("deletePaperBtn").disabled = S.busy || !!S.pages.length || S.paperLoading || S.paperScope !== scope(ctx()) || !managedPaper()?.canDelete;
    const paperStatus = $("paperUploadStatus");
    if (!S.busy && S.user && $("questionPaper").files.length) {
      const missing = [
        ["year", "academic year"],
        ["classId", "class"],
        ["sectionId", "section"],
        ["examId", "saved exam"],
        ["subject", "subject"],
      ]
        .filter(([id]) => !$(id).value.trim())
        .map(([, label]) => label);
      if (missing.length) {
        notify(
          "Upload has not started. In Paper details above, select: " +
            missing.join(", ") + ".",
          "error",
          "paperUploadStatus",
        );
        paperStatus.dataset.missingFields = "true";
      } else if (paperStatus.dataset.missingFields) {
        paperStatus.hidden = true;
        delete paperStatus.dataset.missingFields;
      }
    } else if (!$("questionPaper").files.length && paperStatus.dataset.missingFields) {
      paperStatus.hidden = true;
      delete paperStatus.dataset.missingFields;
    }
    for (const id of [
      "year",
      "classId",
      "sectionId",
      "examId",
      "subject",
      "studentId",
    ])
      $(id).disabled = S.busy || (id !== "year" && $(id).options.length < 2);
    syncDropdowns();
  }
  function clearPages() {
    for (const p of S.pages) URL.revokeObjectURL(p.url);
    S.pages = [];
    renderPages();
  }
  function canChange() {
    return (
      !S.pages.length ||
      confirm(
        "Changing paper details will clear the selected answer images. Continue?",
      )
    );
  }
  function remember() {
    const c = ctx();
    for (const [k, v] of Object.entries({
      sp_selectedYear: c.year,
      sp_selectedClassId: c.classId,
      sp_selectedSectionId: c.sectionId,
      sp_selectedClassName: $("classId").selectedOptions[0]?.text || "",
      sp_selectedSectionName: $("sectionId").selectedOptions[0]?.text || "",
    }))
      localStorage.setItem(k, v);
    $("backLink").href =
      "students.html?" +
      new URLSearchParams({
        year: c.year,
        className: $("classId").selectedOptions[0]?.text || "",
        sectionName: $("sectionId").selectedOptions[0]?.text || "",
      });
  }
  async function loadCatalog(level, initial = false) {
    const generation = ++S.request,
      c = ctx(),
      q = { year: c.year };
    if (level !== "year" && c.classId) q.classId = c.classId;
    if (level === "section" && c.sectionId) q.sectionId = c.sectionId;
    const data = await request("/catalog?" + new URLSearchParams(q));
    if (generation !== S.request) return;
    options("classId", data.classes, "Select class", c.classId);
    if (initial && !c.classId) {
      const stored =
        params.get("classId") || localStorage.getItem("sp_selectedClassId");
      if (data.classes.some((x) => x.id === stored)) {
        $("classId").value = stored;
        return loadCatalog("class", true);
      }
    }
    options(
      "sectionId",
      data.sections,
      "Select section",
      level === "year" ? "" : c.sectionId,
    );
    if (initial && data.sections.length) {
      const stored =
        params.get("sectionId") || localStorage.getItem("sp_selectedSectionId");
      if (data.sections.some((x) => x.id === stored)) {
        $("sectionId").value = stored;
        return loadCatalog("section", false);
      }
    }
    S.exams = data.exams;
    options(
      "examId",
      data.exams,
      "Select saved exam",
      level === "section" ? c.examId : "",
    );
    options(
      "studentId",
      data.students.map((s) => ({
        id: s.id,
        name: (s.roll ? "Roll " + s.roll + " · " : "") + s.name,
      })),
      "Select student",
    );
    loadSubjects();
    remember();
    S.lastContext = ctx();
    await Promise.all([loadPaper(), loadQueue()]);
    controls();
  }
  function loadSubjects() {
    const old = $("subject").value,
      exam = S.exams.find((e) => e.id === $("examId").value);
    options(
      "subject",
      (exam?.subjects || []).map((name) => ({ id: name, name })),
      "Select subject",
      old,
    );
    controls();
  }
  function showManagedPaper() {
    const p = managedPaper();
    $("viewPaperBtn").hidden = !p;
    $("deletePaperBtn").hidden = !p?.canDelete;
    $("uploadPaperBtn").textContent = p && !p.shared ? "Replace Question Paper" : "Upload Question Paper";
    $("paperSetList").textContent = S.papers.length
      ? S.papers.map(x => setLabel(x) + " · " + x.name + " (v" + x.revision + (x.shared ? ", shared" : "") + ")").join(" | ")
      : "No question papers uploaded yet.";
    controls();
  }
  function showStudentPaper() {
    S.paper = S.papers.find(p => setOf(p) === ctx().paperSet) || null;
    $("paperInfo").textContent = S.paper
      ? setLabel(S.paper) + " · " + S.paper.name + " · Version " + S.paper.revision + (S.paper.shared ? " · Shared across this class" : " · This section")
      : S.papers.length ? "Select the question paper set used by this student." : "Awaiting question paper";
    $("paperInfo").hidden = !ready();
    controls();
  }
  function selectStudentSet(preserve = false) {
    const existing = S.submissions.find(r => canManageSubmission(r) && identity(r.context) === identity(ctx()));
    const previous = preserve ? ctx().paperSet : "";
    const rows = S.papers.map(p => ({ id: setOf(p), name: setLabel(p) + " · " + p.name }));
    const lostSelection = S.pages.length && previous && !rows.some(p => p.id === previous);
    const chosen = lostSelection ? "" : rows.length < 2 ? (rows[0]?.id || "1")
      : rows.some(p => p.id === previous) ? previous
      : existing && rows.some(p => p.id === setOf(existing.context)) ? setOf(existing.context) : "";
    options("studentPaperSet", rows.length ? rows : [{ id: "1", name: "Set 1" }], "Select question paper set", chosen);
    $("studentPaperSetField").hidden = rows.length < 2 && !lostSelection;
    showStudentPaper();
    if (lostSelection) notify("The selected question paper set is no longer available. Clear the selected images and choose the correct set.", "error");
  }
  async function loadPaper() {
    const generation = ++S.paperRequest, c = ctx(), key = scope(c), same = key === S.paperScope;
    const previousManage = same ? $("managePaperSet").value : "";
    S.paperLoading = true;
    if (!same) {
      S.papers = []; S.paper = null;
      options("studentPaperSet", [], "Select question paper set");
      options("managePaperSet", [], "Select paper details above");
    }
    $("viewPaperBtn").hidden = true;
    $("deletePaperBtn").hidden = true;
    $("paperInfo").hidden = true;
    $("studentPaperSetField").hidden = true;
    controls();
    if (!ready()) {
      S.paperLoading = false; S.paperScope = "";
      showManagedPaper(); return;
    }
    try {
      const result = await request("/paper?" + new URLSearchParams(c));
      if (generation !== S.paperRequest || key !== scope(ctx())) return;
      S.papers = result.papers || (result.paper ? [result.paper] : []);
      S.paperScope = key;
      const rows = S.papers.map(p => ({ id: setOf(p), name: setLabel(p) + " · " + p.name }));
      const next = result.nextPaperSet ?? String(Math.max(0, ...rows.map(p => Number(p.id))) + 1);
      if (next && Number(next) <= 999999) rows.push({ id: next, name: "Add new paper · Set " + next });
      const choice = rows.some(p => p.id === previousManage) ? previousManage : rows[0]?.id || "";
      options("managePaperSet", rows, "Select set", choice);
      selectStudentSet(same && (S.papers.length < 2 || !!ctx().studentId));
      showManagedPaper();
    } finally {
      if (generation === S.paperRequest) { S.paperLoading = false; controls(); }
    }
  }
  async function imagePage(file) {
    if (!file.type.startsWith("image/") || file.size > 25 * 1024 * 1024)
      throw Error("Choose an image smaller than 25 MB.");
    const url = URL.createObjectURL(file);
    try {
      const image = await new Promise((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = () =>
          reject(
            Error(
              "This image could not be opened. Please use JPEG, PNG or WebP.",
            ),
          );
        i.src = url;
      });
      const ratio = Math.min(
          1,
          2400 / Math.max(image.naturalWidth, image.naturalHeight),
        ),
        canvas = document.createElement("canvas");
      canvas.width = Math.round(image.naturalWidth * ratio);
      canvas.height = Math.round(image.naturalHeight * ratio);
      canvas
        .getContext("2d")
        .drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((r) =>
        canvas.toBlob(r, "image/jpeg", 0.94),
      );
      if (!blob || blob.size > 5 * 1024 * 1024)
        throw Error("This page is too large. Please use a smaller photo.");
      return {
        blob,
        url: URL.createObjectURL(blob),
        name: file.name || "answer.jpg",
      };
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  async function addFiles(files) {
    if (!files.length) return;
    if (S.pages.length + files.length > 30)
      throw Error("Upload at most 30 answer pages per student.");
    S.busy = true;
    controls();
    try {
      for (const file of files) S.pages.push(await imagePage(file));
      renderPages();
      $("message").hidden = true;
    } finally {
      S.busy = false;
      renderPages();
      controls();
      $("gallery").value = "";
      $("camera").value = "";
    }
  }
  function renderPages() {
    $("pageCount").textContent =
      S.pages.length + " page" + (S.pages.length === 1 ? "" : "s");
    $("pages").innerHTML = S.pages
      .map(
        (p, i) =>
          `<article class="page"><img src="${esc(p.url)}" alt="Answer page ${i + 1}"><p>Page ${i + 1}</p><div class="actions"><button data-page-action="up" data-index="${i}" ${i === 0 ? "disabled" : ""} aria-label="Move page ${i + 1} earlier">↑</button><button data-page-action="down" data-index="${i}" ${i === S.pages.length - 1 ? "disabled" : ""} aria-label="Move page ${i + 1} later">↓</button><button data-page-action="rotate" data-index="${i}">Rotate</button><button data-page-action="remove" data-index="${i}">Remove</button></div></article>`,
      )
      .join("");
    controls();
  }
  async function pageAction(event, pages = S.pages, render = renderPages) {
    const b = event.target.closest("[data-page-action]");
    if (!b || S.busy) return;
    const i = Number(b.dataset.index),
      action = b.dataset.pageAction;
    if (action === "remove") {
      URL.revokeObjectURL(pages[i].url);
      pages.splice(i, 1);
    } else if (action === "up" || action === "down") {
      const j = i + (action === "up" ? -1 : 1);
      if (j >= 0 && j < pages.length)
        [pages[i], pages[j]] = [pages[j], pages[i]];
    } else if (action === "rotate") {
      S.busy = true;
      controls();
      render();
      try {
        const page = pages[i],
          img = new Image();
        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = reject;
          img.src = page.url;
        });
        const canvas = document.createElement("canvas");
        canvas.width = img.height;
        canvas.height = img.width;
        const g = canvas.getContext("2d");
        g.translate(canvas.width, 0);
        g.rotate(Math.PI / 2);
        g.drawImage(img, 0, 0);
        const blob = await new Promise((r) =>
          canvas.toBlob(r, "image/jpeg", 0.96),
        );
        if (!blob) throw Error("Page could not be rotated.");
        URL.revokeObjectURL(page.url);
        page.blob = blob;
        page.url = URL.createObjectURL(blob);
      } finally {
        S.busy = false;
        controls();
        render();
      }
      return;
    }
    render();
  }
  function clearAdditionalPages() {
    for(const page of S.additionalPages)URL.revokeObjectURL(page.url);
    S.additionalPages=[];
    S.addPagesTarget=null;
    $("additionalPages").replaceChildren();
    $("addPagesGallery").value="";
    $("addPagesCamera").value="";
  }
  function renderAdditionalPages() {
    const existing=S.addPagesTarget?.pages.length || 0, added=S.additionalPages.length;
    $("addPagesCount").textContent=existing+" uploaded · "+added+" added · "+(existing+added)+" total";
    $("additionalPages").innerHTML=S.additionalPages.map((page,i)=>{
      const number=existing+i+1;
      return '<article class="page"><img src="'+esc(page.url)+'" alt="Added answer page '+number+'"><p>Page '+number+'</p><div class="actions">'+
        '<button data-page-action="up" data-index="'+i+'" '+(S.busy||i===0?'disabled':'')+' aria-label="Move added page '+number+' earlier">↑</button>'+
        '<button data-page-action="down" data-index="'+i+'" '+(S.busy||i===added-1?'disabled':'')+' aria-label="Move added page '+number+' later">↓</button>'+
        '<button data-page-action="rotate" data-index="'+i+'" '+(S.busy?'disabled':'')+'>Rotate</button>'+
        '<button data-page-action="remove" data-index="'+i+'" '+(S.busy?'disabled':'')+'>Remove</button></div></article>';
    }).join("");
    $("saveAddPagesBtn").disabled=S.busy || !added;
    $("cancelAddPagesBtn").disabled=S.busy;
    $("addPagesGalleryBtn").disabled=S.busy || existing+added>=30;
    $("addPagesCameraBtn").disabled=S.busy || existing+added>=30;
  }
  function openAddPages(submission) {
    if(S.busy)return;
    if(["queued","reviewing"].includes(submission.status))throw Error("Wait for this review to finish before adding pages.");
    if(submission.pages.length>=30)throw Error("This submission already contains the maximum of 30 pages.");
    clearAdditionalPages();
    S.addPagesTarget=submission;
    const c=submission.context;
    $("addPagesTarget").textContent=c.studentName+" · Roll "+(c.roll||"—")+" · "+c.className+" · "+c.sectionName+" · "+c.examName+" · "+c.subject;
    $("addPagesError").hidden=true;
    renderAdditionalPages();
    $("addPagesDialog").showModal();
  }
  async function addAdditionalFiles(files) {
    if(S.busy || !S.addPagesTarget || !files.length)return;
    S.busy=true;
    controls();
    renderAdditionalPages();
    try{
      if(S.addPagesTarget.pages.length+S.additionalPages.length+files.length>30)
        throw Error("Upload at most 30 answer pages in total, including existing pages.");
      for(const file of files)S.additionalPages.push(await imagePage(file));
      $("addPagesError").hidden=true;
    }catch(error){notify(error.message,"error","addPagesError");}
    finally{
      S.busy=false;
      $("addPagesGallery").value="";
      $("addPagesCamera").value="";
      renderAdditionalPages();
      controls();
    }
  }
  async function saveAdditionalPages() {
    const target=S.addPagesTarget;
    if(S.busy || !target || !S.additionalPages.length)return;
    S.busy=true;
    controls();
    renderAdditionalPages();
    $("saveAddPagesBtn").textContent="Saving…";
    $("addPagesError").hidden=true;
    try{
      const size=target.pages.reduce((sum,page)=>sum+(page.size||0),0)+S.additionalPages.reduce((sum,page)=>sum+page.blob.size,0);
      if(size>28*1024*1024)throw Error("Existing and added answer images together must be smaller than 28 MB.");
      const form=new FormData();
      form.append("revision",String(target.revision));
      S.additionalPages.forEach((page,i)=>form.append("pages",page.blob,"page-"+String(target.pages.length+i+1).padStart(2,"0")+".jpg"));
      await request("/submissions/"+target.id+"/pages",{method:"POST",body:form});
      $("addPagesDialog").close();
      clearAdditionalPages();
      notify("Pages added. Start Review and Analyse to check the complete answer script.","success");
      confirmSaved("Pages added successfully","Existing pages have been kept. Any earlier report is available under Previous Versions. Choose Review and Analyse to review all pages together.");
      try{await loadQueue();}
      catch{notify("Pages added successfully. Click Refresh to update the submission list.","success");}
    }catch(error){notify(error.message,"error","addPagesError");}
    finally{
      S.busy=false;
      $("saveAddPagesBtn").textContent="Save Added Pages";
      renderAdditionalPages();
      controls();
    }
  }
  async function submit() {
    if (S.busy || !ready() || !selectedSetReady() || !ctx().studentId || !S.pages.length) return;
    S.busy = true;
    controls();
    $("submitBtn").textContent = "Sending…";
    const c = ctx();
    try {
      if (
        S.pages.reduce((sum, page) => sum + page.blob.size, 0) >
        28 * 1024 * 1024
      )
        throw Error(
          "These answer images exceed 28 MB after processing. Please use smaller page photos.",
        );
      const data = await request(
          "/submissions?" +
            new URLSearchParams({
              year: c.year,
              classId: c.classId,
              sectionId: c.sectionId,
              examId: c.examId,
              subject: c.subject,
            }),
        ),
        existing = data.submissions.find(
          (r) => identity(r.context) === identity(c),
        );
      let revision = 0;
      if (existing) {
        if (["queued", "reviewing"].includes(existing.status))
          throw Error("This student’s script is being reviewed. Please wait.");
        if (
          !confirm(
            "Already submitted for this exam and subject. Replace it with these images? Earlier versions will be preserved.",
          )
        )
          return;
        revision = existing.revision;
      }
      const form = new FormData();
      form.append("context", JSON.stringify(c));
      form.append("replaceRevision", revision);
      S.pages.forEach((p, i) =>
        form.append(
          "pages",
          p.blob,
          "page-" + String(i + 1).padStart(2, "0") + ".jpg",
        ),
      );
      notify(
        "Uploading answer pages. Please keep this page open until submission finishes.",
      );
      await request("/submissions", { method: "POST", body: form });
      clearPages();
      $("studentId").value = "";
      selectStudentSet();
      notify(
        "Answer script sent for review successfully. You can select the next student.",
        "success",
      );
      confirmSaved(
        "Sent for review successfully",
        "Your answer script has been sent for review. You can select the next student.",
      );
      try {
        await loadQueue();
      } catch {
        notify(
          "Answer script sent for review successfully. Click Refresh to update the submission list.",
          "success",
        );
      }
    } finally {
      S.busy = false;
      $("submitBtn").textContent = "Send for Review";
      controls();
    }
  }
  async function deletePaper() {
    const paper = managedPaper();
    if (S.busy || S.pages.length || !paper?.canDelete || S.paperScope !== scope(ctx())) return;
    if (!confirm("Delete Question Paper – " + setLabel(paper) + "? " +
      (paper.shared ? "This is a shared class paper. " : "") +
      "Completed reports will be preserved. Unfinished or active reviews must be resolved first.")) return;
    S.busy = true; controls();
    try {
      const result = await request("/paper/" + paper.id + "/delete", { method: "POST", body: { revision: paper.revision } });
      const message = setLabel(paper) + " deleted from active question papers." +
        (result.archivedReports ? " Completed reports have been preserved." : "");
      notify(message, "success", "paperUploadStatus");
      await Promise.all([loadPaper(), loadQueue()]);
    } catch (e) {
      notify(e.message, "error", "paperUploadStatus");
    } finally { S.busy = false; controls(); }
  }
  async function uploadPaper() {
    if (!S.user || !ready()) return;
    const c = { ...ctx(), paperSet: $("managePaperSet").value },
      file = $("questionPaper").files[0];
    S.busy = true;
    controls();
    $("uploadPaperBtn").textContent = "Uploading…";
    try {
      if (!file || file.size > 20 * 1024 * 1024)
        throw Error("Select a question-paper PDF smaller than 20 MB.");
      const shared = S.inCharge && $("sharedPaper").checked;
      const target = shared
        ? (
            await request(
              "/paper?" + new URLSearchParams({ ...c, shared: "true" }),
            )
          ).paper
        : managedPaper() && !managedPaper().shared
          ? managedPaper()
          : null;
      if (target && !S.inCharge && target.canReplace === false)
        throw Error("Only the uploader or Academic In-charge can replace this question paper.");
      let revision = target?.revision || 0;
      if (
        revision &&
        !confirm(
          "Replace this question paper? Only the latest PDF will be used. Earlier reports will be marked for review again.",
        )
      )
        return;
      const form = new FormData();
      form.append("context", JSON.stringify(c));
      form.append("paper", file);
      form.append("shared", String(shared));
      form.append("replaceRevision", revision);
      notify(
        "Uploading question paper. Please keep this page open until the upload finishes.",
        "",
        "paperUploadStatus",
      );
      await request("/paper", { method: "POST", body: form });
      $("questionPaper").value = "";
      const message = revision
        ? "Question paper replaced successfully. The latest PDF is active; earlier reports need a fresh review."
        : "Question paper uploaded successfully. It is ready for student reviews.";
      notify(message, "success", "paperUploadStatus");
      notify(message, "success");
      confirmSaved(revision ? "Question paper replaced successfully" : "Question paper uploaded successfully", message);
      try {
        await Promise.all([loadPaper(), loadQueue()]);
      } catch {
        notify(
          "Question paper saved successfully. Click Refresh to update the page.",
          "success",
          "paperUploadStatus",
        );
      }
    } catch (e) {
      notify(e.message, "error", "paperUploadStatus");
      throw e;
    } finally {
      S.busy = false;
      $("uploadPaperBtn").textContent = "Upload Question Paper";
      controls();
    }
  }
  function syncModelSettings() {
    $("reviewSettings").hidden = !S.inCharge;
    const select = $("defaultReviewModel");
    const rows = S.inCharge ? S.modelCatalog : [];
    const prior = select.value;
    const unsaved = prior && prior !== S.savedModel && rows.some((m) => m.id === prior);
    const displayRows = [...rows];
    if (S.inCharge && S.savedModel && !rows.some((m) => m.id === S.savedModel))
      displayRows.unshift({ id: S.savedModel, name: S.savedModel + " (currently unavailable)" });
    options("defaultReviewModel", displayRows, "Select default model", unsaved ? prior : S.savedModel);
    select.disabled = !S.inCharge || !S.online || !rows.length || S.modelSaving;
    $("saveDefaultModelBtn").disabled = select.disabled || !rows.some((m) => m.id === select.value) || select.value === S.savedModel;
    dropdowns.get("defaultReviewModel")?.sync();
    $("defaultModelHelp").textContent = !S.online
      ? "Connect the review computer to change the saved model."
      : S.savedModel && !rows.some((m) => m.id === S.savedModel)
        ? "The saved model is unavailable. Choose another available model before starting new reviews."
        : "Applies to new reviews and re-reviews. Existing queued or running reviews keep their original selection.";
  }
  async function session() {
    const data = await request("/session");
    S.inCharge = data.inCharge;
    S.online = data.workerOnline;
    const wasSaved = S.savedModel;
    S.savedModel = S.inCharge ? data.defaultModel || "" : "";
    S.modelCatalog = S.inCharge ? data.models || [] : [];
    if (wasSaved !== S.savedModel && $("defaultReviewModel").value === wasSaved)
      $("defaultReviewModel").value = "";
    syncModelSettings();
    $("account").textContent =
      (S.inCharge ? "Academic In-charge · " : "Teacher · ") + data.email;
    $("inChargePanel").hidden = !S.inCharge;
    $("questionPaperPanel").hidden = !S.user;
    $("sharedPaperOption").hidden = !S.inCharge;
    if (!S.inCharge) $("sharedPaper").checked = false;
    $("allClassesLabel").hidden = !S.inCharge;
    $("queueTitle").textContent = S.inCharge
      ? "Academic In-charge review queue"
      : "Descriptive review submissions";
    if (!S.queueFilterReady) {
      $("queueSubject").value = S.inCharge ? "all" : "mine";
      S.queueFilterReady = true;
      dropdowns.get("queueSubject")?.sync();
    }
    $("workerState").textContent = S.online
      ? "Connected"
      : "Review computer is not connected";
    controls();
  }
  async function loadQueue() {
    if (!S.user || !ctx().year) return;
    const generation = ++S.queueRequest,
      c = ctx(),
      q = { year: c.year };
    if (!S.inCharge || !$("allClasses").checked)
      for (const k of ["classId", "sectionId", "examId"])
        if (c[k]) q[k] = c[k];
    if (!S.inCharge && c.classId && c.sectionId) q.includeShared = "true";
    const data = await request("/submissions?" + new URLSearchParams(q));
    if (generation !== S.queueRequest) return;
    S.submissions = data.submissions.map(r=>r.status==="completed" && r.report && !r.paperOutdated && (r.report.provisional||noVerifiedMarks(r.report)) ? {...r,displayStatus:"verification_required"} : r);
    syncQueueSubjects();
    if (!S.pages.length && S.paperScope === scope(ctx()) && !S.paperLoading && ctx().studentId && !ctx().paperSet) selectStudentSet(true);
    renderQueue();
  }
  const canManageSubmission = r => S.inCharge || r.canManage !== false;
  function syncQueueSubjects() {
    const select = $("queueSubject"), previous = select.value;
    const names = new Set(S.submissions.map(r => r.context.subject));
    for (const exam of S.exams) if (!ctx().examId || exam.id === ctx().examId)
      for (const subject of exam.subjects || []) names.add(subject);
    const choices = [...names].filter(Boolean).sort((a,b)=>a.localeCompare(b));
    select.replaceChildren();
    if (!S.inCharge) select.add(new Option("My Subjects", "mine"));
    select.add(new Option("All Subjects", "all"));
    for (const name of choices) select.add(new Option(name, "subject:" + name));
    select.value = [...select.options].some(o=>o.value===previous) ? previous : S.inCharge ? "all" : "mine";
    dropdowns.get("queueSubject")?.sync();
  }
  function subjectFilteredRows() {
    const filter = $("queueSubject").value;
    return S.submissions.filter(r => filter === "mine" ? canManageSubmission(r) : filter.startsWith("subject:") ? r.context.subject === filter.slice(8) : true);
  }
  function renderQueue() {
    const all = subjectFilteredRows();
    const count = (k) => all.filter((r) => r.displayStatus === k).length;
    $("stats").innerHTML =
      `<span class="stat">Submitted: ${all.length}</span><span class="stat">Pending: ${count("pending") + count("awaiting_paper") + count("paper_updated")}</span><span class="stat">In progress: ${count("queued") + count("reviewing")}</span><span class="stat">Verification required: ${count("verification_required")}</span><span class="stat">Completed: ${count("completed")}</span><span class="stat">Interrupted: ${count("failed")}</span>`;
    const rows = all.filter(
      (r) => !$("status").value || r.displayStatus === $("status").value,
    );
    renderRevisionFocus(rows);
    $("combinedBtn").disabled = !rows.some(
      (r) => canManageSubmission(r) && r.status === "completed" && r.report && !r.paperOutdated,
    );
    $("queue").innerHTML = rows.length
      ? rows
          .map(
            (r) => !canManageSubmission(r) ?
              `<article class="submission"><div class="submission-top"><div><h3>${esc(r.context.studentName)} <span class="muted">· Roll ${esc(r.context.roll || "—")}</span></h3><p class="muted">${esc(r.context.className)} · ${esc(r.context.sectionName)} · ${esc(r.context.examName)} · ${esc(r.context.subject)} · ${esc(setLabel(r.context))}</p></div><span class="badge ${esc(r.displayStatus)}">${esc(statusNames[r.displayStatus] || r.displayStatus)}</span></div><p class="muted">Read-only access · ${r.pages.length} pages</p><div class="actions"><button class="primary" data-action="view-shared" data-id="${esc(r.id)}">View</button></div></article>` :
              `<article class="submission"><div class="submission-top"><div><h3>${esc(r.context.studentName)} <span class="muted">· Roll ${esc(r.context.roll || "—")}</span></h3><p class="muted">${esc(r.context.className)} · ${esc(r.context.sectionName)} · ${esc(r.context.examName)} · ${esc(r.context.subject)} · ${esc(setLabel(r.context))}</p></div><span class="badge ${esc(r.displayStatus)}">${esc(statusNames[r.displayStatus] || r.displayStatus)}</span></div><p class="muted">${r.pages.length} pages · Version ${r.revision} · ${esc(date(r.submittedAt))}${S.inCharge ? " · " + esc(r.submittedBy) : ""}</p>${reviewActivity(r)}${r.note ? "<p>" + esc(r.note) + "</p>" : ""}${r.failure ? '<p class="notice error">' + esc(reviewText(r.failure)) + "</p>" : ""}${r.paperArchived ? '<p class="muted">Question paper set archived. Previous report preserved. The Academic In-charge can preview, change the set or review again.</p>' : ""}${r.paperOutdated ? (r.paperArchived ? '<p class="notice error">This report uses an earlier version of the archived question paper.</p>' : '<p class="notice error">Question paper updated. Use Review and Analyse Again to assess this script with the latest paper.</p>') : ""}${r.report ? "<p><strong>Review marks: " + (noVerifiedMarks(r.report) ? "Assessment unavailable" : esc(r.report.aiTotal ?? "Provisional subtotal " + r.report.aiSubtotal) + " / " + esc(r.report.maxTotal) + (r.report.coverageIncomplete ? " (verified subset)" : "")) + "</strong></p>" : ""}<div class="actions"><button data-action="pages" data-id="${esc(r.id)}">View answer pages</button><button data-action="add-pages" data-id="${esc(r.id)}" ${["queued", "reviewing"].includes(r.status) ? 'disabled title="Wait for the current review to finish"' : r.pages.length >= 30 ? 'disabled title="Maximum of 30 pages reached"' : ""}>Add Pages</button><button data-action="preview-paper" data-id="${esc(r.id)}">Preview Question Paper</button>${(["pending","failed","needs_images"].includes(r.status) && !r.report) || (S.inCharge && r.status === "completed" && r.report) ? `<button data-action="change-set" data-id="${esc(r.id)}">Change Paper Set</button>` : ""}${["pending", "failed", "needs_images"].includes(r.status) ? `<button class="primary" data-action="review" data-id="${esc(r.id)}" ${r.displayStatus === "awaiting_paper" ? 'disabled title="Upload the matching question-paper PDF first"' : ""}>${r.status === "failed" ? "Retry Review" : "Review and Analyse"}</button>` : ""}${S.inCharge && !["queued", "reviewing"].includes(r.status) ? `<button data-action="clearer" data-id="${esc(r.id)}">Request Clearer Images</button>` : ""}${r.status === "completed" && r.report ? `<button class="primary" data-action="report" data-id="${esc(r.id)}">${r.paperOutdated ? "View Earlier Review PDF" : "View / Download Review PDF"}</button>${!r.paperArchived || S.inCharge ? `<button data-action="review-again" data-id="${esc(r.id)}">Review and Analyse Again</button>` : ""}` : ""}${r.reviewLeaseExpired ? `<button class="primary" data-action="recover" data-id="${esc(r.id)}">Restart Interrupted Review</button>` : ""}${pendingRecheckAvailable(r) ? `<button data-action="recheck-pending" data-id="${esc(r.id)}">Recheck Pending Questions</button>` : ""}${r.revision > 1 ? `<button data-action="history" data-id="${esc(r.id)}">Previous Versions</button>` : ""}</div></article>`,
          )
          .join("")
      : '<div class="empty">No submissions match these filters.</div>';
  }
  function reviewActivity(submission) {
    if(submission.status!=="reviewing")return "";
    const last=submission.reviewLastContactAt;
    const contact=Number.isFinite(last)?" Last contact: "+date(last)+".":"";
    return submission.reviewLeaseExpired
      ? '<p class="notice error">The review computer has not renewed this run. Restart the interrupted review using the saved answer pages.'+esc(contact)+'</p>'
      : '<p class="muted">Review computer last contact: '+esc(Number.isFinite(last)?date(last):"awaiting an activity update")+'. Open http://127.0.0.1:14551 on the review laptop to see marking progress.</p>';
  }
  function renderRevisionFocus(rows) {
    const groups=new Map();
    for(const submission of rows){
      if(submission.status!=="completed"||!submission.report||submission.paperOutdated)continue;
      for(const question of submission.report.questions || []){
        if(!question.counted||question.aiMarks==null||question.reviewPending||!Number.isFinite(question.aiMarks)||!(question.maxMarks>0)||typeof question.topic!=="string"||!question.topic.trim())continue;
        const c=submission.context, topic=question.topic.trim(), key=JSON.stringify([c.classId,c.subject,c.examId,topic.normalize("NFC").toLowerCase()]);
        if(!groups.has(key))groups.set(key,{label:c.className+" · "+c.subject+" · "+c.examName,topic,assessed:0,needs:0});
        const group=groups.get(key);group.assessed++;
        if(question.aiMarks<question.maxMarks)group.needs++;
      }
    }
    const focus=[...groups.values()].filter(row=>row.needs).sort((a,b)=>b.needs-a.needs||b.needs/b.assessed-a.needs/a.assessed).slice(0,12);
    $("revisionFocus").hidden=!focus.length;
    $("revisionFocusRows").innerHTML=focus.map(row=>"<tr><td>"+esc(row.label)+"</td><td>"+esc(row.topic)+"</td><td>"+row.assessed+"</td><td>"+row.needs+"</td></tr>").join("");
  }
  function pendingRecheckAvailable(submission) {
    return submission.status==="completed"&&!submission.paperOutdated&&(!submission.paperArchived||S.inCharge)&&submission.report?.rubricVersion==="visual-teacher-v9"&&!submission.report.coverageIncomplete&&submission.report.questions.some(q=>q.counted&&(q.aiMarks==null||q.reviewPending));
  }
  async function confirmReview(submission, again, pendingOnly=false) {
    S.pendingReview = { submission, again, pendingOnly };
    $("reviewScopeNote").hidden=!pendingOnly;
    $("reviewScopeNote").textContent=pendingOnly?"Pending questions and linked choices will be rechecked. Other confirmed marks will be retained. A changed question paper or marking setup requires a full review.":"";
    $("archivedReviewNotice").hidden = !submission.paperArchived;
    $("startReviewBtn").textContent = submission.paperArchived ? "Use Archived Paper and Review" : "Start Review";
    $("modelError").hidden = true;
    $("reviewTarget").textContent = submission.context.studentName + " · " +
      submission.context.examName + " · " + submission.context.subject;
    $("modelDialog").showModal();
  }
  async function startReview() {
    if (!S.pendingReview || S.reviewStarting) return;
    const { submission: r, again, pendingOnly } = S.pendingReview;
    S.reviewStarting = true;
    $("modelError").hidden = true;
    $("startReviewBtn").disabled = true;
    $("cancelModelBtn").disabled = true;
    try {
      await request("/submissions/" + r.id + "/review", {
        method: "POST", body: { revision: r.revision, again, ...(pendingOnly?{pendingOnly:true}:{}), ...(r.paperArchived ? { useArchivedPaper: true } : {}) },
      });
      S.pendingReview = null;
      $("modelDialog").close();
      notify("Review queued successfully.", "success");
      confirmSaved(
        pendingOnly ? "Pending questions queued" : again ? "Sent for review again" : "Sent for review",
        pendingOnly ? "Pending and linked questions have been queued. Other confirmed marks will be retained; your earlier report is available under Previous Versions." : again
          ? "A fresh review has been queued using the uploaded answer pages. Your earlier report is available under Previous Versions."
          : "This paper has been queued for review. The report will appear here when it is complete.",
      );
      try { await loadQueue(); }
      catch { notify("Review queued successfully. Click Refresh to update its status.", "success"); }
    } catch (e) {
      notify(e.message, "error", "modelError");
    } finally {
      S.reviewStarting = false;
      $("startReviewBtn").disabled = false;
      $("cancelModelBtn").disabled = false;
    }
  }
  async function queueAction(event) {
    const button = event.target.closest("[data-action]");
    if (!button) return;
    const r = S.submissions.find((x) => x.id === button.dataset.id);
    if (!r) return;
    if (!canManageSubmission(r) && button.dataset.action !== "view-shared") return;
    button.disabled = true;
    try {
      if (button.dataset.action === "view-shared" && r.report) {
        showReport(r, r.report);
        return;
      }
      switch (button.dataset.action) {
        case "recover": {
          await request("/submissions/"+r.id+"/recover",{method:"POST",body:{revision:r.revision}});
          await loadQueue();
          confirmSaved("Interrupted review queued again","The saved answer pages will be reviewed again. Keep the review program running. No page upload is required.");
          break;
        }
        case "add-pages": {
          openAddPages(r);
          break;
        }
        case "view-shared":
        case "pages": {
          for (const u of S.urls) URL.revokeObjectURL(u);
          S.urls = [];
          $("scriptImages").replaceChildren();
          $("scriptTitle").textContent =
            r.context.studentName + " · Answer pages";
          $("scriptDialog").showModal();
          for (let i = 0; i < r.pages.length; i++) {
            const blob = await request("/submissions/" + r.id + "/pages/" + i + (canManageSubmission(r) ? "" : "?view=shared"), {
                binary: true,
              }),
              url = URL.createObjectURL(blob);
            S.urls.push(url);
            const figure = document.createElement("figure");
            figure.style.margin = "0";
            const label = document.createElement("figcaption");
            label.textContent = "Page " + (i + 1);
            const image = document.createElement("img");
            image.src = url;
            image.alt = "Answer page " + (i + 1);
            figure.append(label, image);
            $("scriptImages").append(figure);
          }
          break;
        }
        case "preview-paper": {
          const blob = await request("/submissions/" + r.id + "/question-paper", { binary: true });
          if (S.paperPreviewUrl) URL.revokeObjectURL(S.paperPreviewUrl);
          S.paperPreviewUrl = URL.createObjectURL(blob);
          $("paperPreviewTitle").textContent = "Question Paper · " + r.context.examName + " · " + r.context.subject + " · " + setLabel(r.context);
          $("paperPreviewNote").textContent = r.paperRevision ? "Paper version " + r.paperRevision + " associated with this submission." : "Currently selected question paper.";
          $("paperPreviewFrame").src = S.paperPreviewUrl;
          $("paperPreviewDownload").href = S.paperPreviewUrl;
          $("paperPreviewDialog").showModal();
          break;
        }
        case "change-set": {
          const data = await request("/paper?" + new URLSearchParams(r.context));
          const choices = (data.papers || []).filter(p => setOf(p) !== setOf(r.context));
          S.changeSetRecord = r;
          $("changeSetTarget").textContent = r.context.studentName + " · Current: " + setLabel(r.context);
          options("changeSetSelect", choices.map(p => ({ id: setOf(p), name: setLabel(p) + " · " + p.name })), "Select another set");
          $("changeSetError").hidden = !!choices.length;
          $("changeSetError").textContent = choices.length ? "" : "Upload the correct PDF as a new set for this examination and subject in Question Paper Management, then return here. Existing answer pages and reports will be retained.";
          $("saveChangeSetBtn").disabled = true;
          $("changeSetDialog").showModal();
          break;
        }
        case "review":
        case "recheck-pending":
        case "review-again": {
          await confirmReview(r, button.dataset.action !== "review", button.dataset.action === "recheck-pending");
          break;
        }
        case "clearer": {
          const note = prompt("Which pages need clearer images?");
          if (note?.trim()) {
            await request("/submissions/" + r.id + "/clearer-images", {
              method: "POST",
              body: { revision: r.revision, note: note.trim() },
            });
            notify(
              "The teacher can now see your request for clearer pages.",
              "success",
            );
            await loadQueue();
          }
          break;
        }
        case "report":
          showReport(r, r.report);
          break;
        case "history": {
          const data = await request("/submissions/" + r.id + "/history");
          $("historyContent").innerHTML =
            data.versions
              .map(
                (v, i) =>
                  `<div class="history-item"><strong>Version ${v.revision}</strong> · ${esc(date(v.reviewedAt || v.submittedAt))} · ${esc(v.status==="completed"&&v.report&&(v.report.provisional||noVerifiedMarks(v.report))?"Verification Required":statusNames[v.status] || v.status)}${v.archivedReason === "review_again" ? " · Earlier review" : v.archivedReason === "pages_added" ? " · Before pages were added" : ""}${v.report ? `<p>Review marks: ${noVerifiedMarks(v.report) ? "Assessment unavailable — no marks awarded yet" : esc(v.report.aiTotal ?? v.report.aiSubtotal) + " / " + esc(v.report.maxTotal)}</p><button data-history-report="${i}">View / Download Review PDF</button>` : ""}</div>`,
              )
              .join("") || "<p>No previous versions.</p>";
          $("historyContent").onclick = run((event) => {
            const button = event.target.closest("[data-history-report]");
            if (!button) return;
            const version = data.versions[Number(button.dataset.historyReport)];
            if (!version?.report) return;
            $("historyDialog").close();
            showReport(
              { ...r, ...version, context: version.context || r.context },
              version.report,
            );
          });
          $("historyDialog").showModal();
          break;
        }
      }
    } catch (e) {
      const card = button.closest(".submission");
      if (card) {
        let message = card.querySelector("[data-action-message]");
        if (!message) {
          message = document.createElement("p");
          message.dataset.actionMessage = "true";
          message.className = "notice error";
          message.setAttribute("role", "alert");
          card.append(message);
        }
        message.textContent = reviewText(e.message);
      }
      throw e;
    } finally {
      button.disabled = false;
    }
  }
  function aiNarrative(value) {
    return reviewText(value).split(/(?<=[.!?])\s+/u)
      .filter((sentence) => !/\bteacher(?:['’]s)?\s+(?:marks?|scores?|totals?|subtotals?)\b/iu.test(sentence))
      .join(" ");
  }
  // Older reports may lack the new server flag; infer it from their actual rows.
  function noVerifiedMarks(r) {
    return r.assessmentUnavailable === true || (Array.isArray(r.questions) && !r.questions.some(q=>q.counted && q.aiMarks!=null));
  }
  const verificationLabels={answer_not_located:"Answer not located",answer_mapping:"Answer match needs checking",unclear_image:"Answer image unclear",missing_page:"Possible missing continuation",question_unreadable:"Question image unclear",subject_fact:"Subject fact or solution unverified",choice_selection:"Internal choice unresolved",verification_incomplete:"Automatic check incomplete"};
  function reportIssue(question) {
    if(question.aiMarks!=null&&!question.reviewPending)return "";
    const label=verificationLabels[question.verificationIssue]||"Verification pending";
    return '<p><strong>'+esc(label)+'</strong>'+(question.neededEvidence?'<br>'+esc(reviewText(question.neededEvidence)):'')+'</p>';
  }
  function reportReferences(question) {
    const hosts=new Set(["cse.ap.gov.in","samagrashiksha.ap.gov.in","scert.ap.gov.in","apscert.gov.in","scert.telangana.gov.in","ncert.nic.in","epathshala.nic.in","diksha.gov.in"]);
    return (Array.isArray(question.referenceSources)?question.referenceSources:[]).slice(0,4).map(source=>{
      let url;try{url=new URL(source.url);}catch{return "";}
      if(url.protocol!=="https:"||url.username||url.password||url.port||!hosts.has(url.hostname.replace(/^www\./,""))||!Array.isArray(source.pages))return "";
      const pages=source.pages.filter(n=>Number.isInteger(n)&&n>=1&&n<=800);if(!pages.length&&source.basis!=="online_reference_search")return "";
      if(pages.length)url.hash="page="+pages[0];
      return '<br><small>Reference: <a href="'+esc(url.href)+'" target="_blank" rel="noopener noreferrer">'+esc(source.title)+'</a>'+(pages.length?' · PDF page(s) '+esc(pages.join(", ")):'')+(source.basis==="verified_reference_note"?' · verified source note':' · online reference')+'</small>';
    }).join("");
  }
  function questionReviewMarkup(q,submission,interactive) {
    const settled=q.counted&&Number.isFinite(q.aiMarks)&&!q.reviewPending,
      deducted=settled&&q.aiMarks<q.maxMarks,
      correctionLabels={complete_answer:"A complete answer",corrected_work:"Corrected work",improved_excerpt:"A better version of this part"},
      correction=deducted&&q.correctionVerified===true&&correctionLabels[q.correctionType]&&typeof q.correctAnswer==="string"&&q.correctAnswer.trim(),
      brief=typeof q.creditSummary==="string"?q.creditSummary.trim():"",
      block=(label,text,kind="")=>text?'<div class="feedback-block '+kind+'"><strong class="feedback-label">'+esc(label)+'</strong><div>'+esc(text)+'</div></div>':"";
    let body="";
    if(!q.counted)body=block("Choice note",reviewText(q.reason),"review-note");
    else if(!settled)body=reportIssue(q)+block("Review note",reviewText(q.reason),"review-note");
    else {
      body=block("What you did correctly",brief);
      if(deducted&&q.deductionReason){
        const lost=Math.round((q.maxMarks-q.aiMarks)*100)/100,amount=lost===0.5?"½":String(lost);
        body+=block("Why you lost "+amount+(lost===1||lost===0.5?" mark":" marks"),q.deductionReason);
      }else if(!brief||deducted)body+=block("Review note",reviewText(q.reason),"review-note");
      if(correction)body+=block(correctionLabels[q.correctionType],q.correctAnswer,"answer-example");
      if(deducted)body+=block("Remember",q.nextStep);
    }
    const legacyEvidence=(!settled||!brief||(deducted&&!q.deductionReason))&&q.evidence?'<p class="answer-evidence"><strong>From your answer:</strong> '+esc(q.evidence)+'</p>':"";
    const marks=q.counted?(q.aiMarks==null?"Awaiting marks":esc(q.aiMarks)+" / "+esc(q.maxMarks)+(q.reviewPending?" (provisional)":"")):"Not counted";
    return '<section class="question-review'+(!q.counted?' choice-note':'')+'"><div class="question-heading"><strong>Question '+esc(q.number)+(q.topic?' · '+esc(q.topic):'')+'</strong><span class="question-score">Marks: '+marks+'</span></div>'+body+legacyEvidence+
      '<div class="answer-support"><small>Answer page(s): '+esc(q.pages.join(", ")||"Not located")+'</small>'+reportReferences(q)+(interactive&&submission.id&&q.pages.length?'<br><button type="button" data-evidence-question="'+esc(q.number)+'">View answer</button>':"")+'</div></section>';
  }
  function reportMarkup(submission, r, interactive=true) {
    const c = submission.context;
    const counted=(r.questions || []).filter(q=>q.counted),
      maximum=rows=>Math.round(rows.reduce((sum,q)=>sum+q.maxMarks,0)*100)/100,
      scoredMaximum=maximum(counted.filter(q=>q.aiMarks!=null)),
      unscoredMaximum=maximum(counted.filter(q=>q.aiMarks==null)),
      pendingMaximum=maximum(counted.filter(q=>q.aiMarks!=null&&q.reviewPending));
    const list = (items) => {
      const values = (items || []).map(aiNarrative).filter(Boolean);
      return values.length
        ? "<ul>" + values.map((v) => "<li>" + esc(v) + "</li>").join("") + "</ul>"
        : "<p>No specific observations recorded.</p>";
    };
    return [
      "<h2>St. Patrick’s School</h2>",
      '<p style="text-align:center">Descriptive Paper Review · ' + esc(c.year) + "</p>",
      "<p><strong>" + esc(c.studentName) + " · Roll " + esc(c.roll || "—") + "</strong><br>" +
        esc(c.className) + " · " + esc(c.sectionName) + "<br>" + esc(c.examName) + " · " + esc(c.subject) + " · " + esc(setLabel(c)) + "</p>",
      submission.paperArchived ? '<p>Question paper set archived. Original review retained.</p>' : "",
      submission.paperOutdated ? (submission.paperArchived ? '<p class="notice error">This report uses an earlier version of the archived question paper.</p>' : '<p class="notice error">This report uses an earlier question paper. A fresh review is required for the latest assessment.</p>') : "",
      '<div class="totals"><strong>' + (noVerifiedMarks(r) ? "Assessment unavailable — no marks awarded yet" :
        (r.coverageIncomplete ? "Provisional assessed-question subtotal: " : r.provisional ? "Review provisional subtotal: " : "Review total: ") +
        esc(r.aiTotal ?? r.aiSubtotal) + " / " + esc(r.maxTotal)) + "</strong>" +
        (r.printedPaperTotal != null ? "<p>Printed examination maximum: <strong>" + esc(r.printedPaperTotal) + "</strong>" + (r.printedWrittenMaximum != null && r.printedWrittenMaximum !== r.printedPaperTotal ? " · Written-assessment maximum: " + esc(r.printedWrittenMaximum) : "") + "</p>" : "") +
        (r.provisional && counted.length ? "<p>" + (noVerifiedMarks(r) ? "" : "Questions with marks: " + esc(r.aiSubtotal) + " / " + esc(scoredMaximum) + ". ") +
          "Questions awaiting marks: " + esc(unscoredMaximum) + " marks." + (pendingMaximum ? " Pending examiner checks: " + esc(pendingMaximum) + " marks." : "") + "</p>" : "") +
        (r.coverageIncomplete ? "<p>Assessed-question maximum: " + esc(r.maxTotal) + ". The examination maximum or question coverage requires verification. This is not a final examination score." +
          (r.printedPaperTotal == null && r.printedDescriptiveTotal != null ? " Printed written-assessment maximum: " + esc(r.printedDescriptiveTotal) + "." : "") + "</p>"
          : noVerifiedMarks(r) ? "<p>All counted answers remain unscored. This is not a zero score.</p>" : r.provisional ? "<p>Unscored answers or pending examiner checks remain. This is a provisional subtotal.</p>" : "") + "</div>",
      r.coverageIncomplete ? '<h3>Question-paper discrepancies — verification required</h3>' + list(r.paperIssues) : "",
      r.reviewStrategy==="affected_questions"?'<p>Pending and linked questions were rechecked. Other confirmed marks were retained.</p>':"",
      "<p>" + esc(noVerifiedMarks(r) ? "All identified counted questions remain unscored. Verify the question-paper and answer evidence before finalising marks." : aiNarrative(r.summary)) + "</p><h3>Question-wise assessment</h3>",
      !r.questions.length?'<p>No reliably identifiable questions. No assessment marks assigned.</p>':r.questions.map(q=>questionReviewMarkup(q,submission,interactive)).join(""),
      "<h3>Student’s strengths</h3>", list(r.strengths),
      "<h3>Areas for improvement</h3>", list(r.improvements),
      "<h3>Question-paper review</h3>", list(r.paperReview),
      '<p class="review-metadata"><small>Question-paper version ' + esc(submission.paperRevision) +
        " · Answer-script version " + esc(submission.revision) + " · Reviewed " + esc(date(submission.reviewedAt)) +
        "<br>Criteria: uploaded question paper. Review only; official school marks are unchanged.</small></p>",
    ].join("");
  }
  function showReport(submission, r) {
    S.currentReport = {...submission,report:r};
    $("reportContent").innerHTML = reportMarkup(submission, r);
    $("downloadPdfBtn").hidden = !canManageSubmission(submission);
    $("downloadPdfBtn").style.display = canManageSubmission(submission) ? "" : "none";
    $("reportDialog").showModal();
  }
  async function showAnswerEvidence(event) {
    const button=event.target.closest("[data-evidence-question]");
    if(!button)return;
    const source=S.currentReport, question=source?.report?.questions?.find(q=>q.number===button.dataset.evidenceQuestion);
    if(!source?.id||!Number.isInteger(source.revision)||!question?.pages.length)return;
    const generation=++S.evidenceRequest;
    for(const url of S.evidenceUrls)URL.revokeObjectURL(url);
    S.evidenceUrls=[];
    $("scriptImages").replaceChildren();
    $("scriptTitle").textContent="Q"+question.number+" · "+source.context.studentName+" · Answer version "+source.revision;
    $("scriptDialog").showModal();
    button.disabled=true;
    try{
      for(const page of [...new Set(question.pages)]){
        const blob=await request("/submissions/"+source.id+"/versions/"+source.revision+"/pages/"+(page-1)+(canManageSubmission(source)?"":"?view=shared"),{binary:true});
        if(generation!==S.evidenceRequest||!$("scriptDialog").open)return;
        const url=URL.createObjectURL(blob);S.evidenceUrls.push(url);
        const figure=document.createElement("figure"),label=document.createElement("figcaption"),image=document.createElement("img");
        figure.style.margin="0";
        label.textContent="Page "+page+(question.matchBasis?" · "+question.matchBasis:"");
        image.src=url;image.alt="Original answer page "+page+" for question "+question.number;
        figure.append(label,image);$("scriptImages").append(figure);
      }
    }catch(error){
      if(generation===S.evidenceRequest){
        const message=document.createElement("p");message.className="notice error";message.textContent=reviewText(error.message);$("scriptImages").append(message);
      }
    }finally{button.disabled=false;}
  }
  function combinedReport() {
    const rows = subjectFilteredRows().filter((r) => canManageSubmission(r) && r.status === "completed" && r.report && !r.paperOutdated &&
      (!$("status").value || r.displayStatus === $("status").value));
    if (!rows.length) return;
    const summary = rows.map((r) => "<tr><td>" + esc(r.context.studentName) + " · " + esc(r.context.roll) +
      "</td><td>" + esc(r.context.className) + " / " + esc(r.context.sectionName) +
      "</td><td>" + esc(r.context.examName) + " / " + esc(r.context.subject) + " / " + esc(setLabel(r.context)) +
      "</td><td>" + (noVerifiedMarks(r.report) ? "Assessment unavailable" : esc(r.report.aiTotal ?? "Provisional " + r.report.aiSubtotal) + " / " + esc(r.report.maxTotal) + (r.report.coverageIncomplete ? " (verified subset)" : "")) +
      "</td></tr>").join("");
    $("reportContent").innerHTML = "<h2>St. Patrick’s School</h2><h3>Combined Descriptive Review · " + esc(ctx().year) +
      "</h3><p>" + rows.length + " student review report(s). This compilation includes the currently filtered submissions.</p>" +
      "<table><thead><tr><th>Student</th><th>Class / section</th><th>Exam / subject</th><th>Review marks</th></tr></thead><tbody>" + summary +
      "</tbody></table>" + rows.map((r) => '<section data-pdf-new-page style="page-break-before:always;break-before:page">' + reportMarkup(r, r.report, false) + "</section>").join("");
    S.currentReport = { context: { examName: "Combined_Review", className: ctx().year, sectionName: "", subject: "", roll: "" } };
    $("downloadPdfBtn").hidden = false;
    $("downloadPdfBtn").style.display = "";
    $("reportDialog").showModal();
  }
  function individualReviewFilename(c) {
    const examName=String(c.examName||c.examId||"Exam"),
      examMatch=examName.match(/\b(summative\s+assessment|formative\s+assessment|revision\s+test|periodic\s+test|unit\s+test|SA|FA|F|RT|PT|UT)\s*[-–:]?\s*(\d+)\b/i),
      examCodes={summativeassessment:"SA",formativeassessment:"F",revisiontest:"RT",periodictest:"PT",unittest:"UT",sa:"SA",fa:"F",f:"F",rt:"RT",pt:"PT",ut:"UT"},
      exam=examMatch?examCodes[examMatch[1].replace(/\s+/g,"").toLowerCase()]+examMatch[2]:examName,
      className=String(c.className||c.classId||"Class").trim(),
      classMatch=className.match(/^(?:class\s*)?(\d{1,2})(?:st|nd|rd|th)?(?:\s*class)?$/i);
    let schoolClass=className;
    if(classMatch){
      const n=Number(classMatch[1]), suffix=n%100>=11&&n%100<=13?"th":({1:"st",2:"nd",3:"rd"}[n%10]||"th");
      schoolClass=n+suffix;
    }
    return [exam,schoolClass,c.studentName||(c.roll?"Roll "+c.roll:"Student"),"Review"]
      .map(part=>String(part).normalize("NFC").replace(/[^\p{L}\p{M}\p{N}_-]+/gu,"_").replace(/_+/g,"_").replace(/^_+|_+$/g,""))
      .filter(Boolean).join("_")+".pdf";
  }
  async function downloadPdf() {
    if (!S.currentReport || !canManageSubmission(S.currentReport)) return;
    if (!window.CampusReviewPdf) throw Error("The PDF library could not load. Please check your connection and retry.");
    const b = $("downloadPdfBtn");
    b.disabled = true;
    const host = document.createElement("div");
    host.style.cssText = "position:absolute;left:-10000px;top:0;width:190mm;pointer-events:none";
    const printable = $("reportContent").cloneNode(true);
    printable.removeAttribute("id");
    printable.classList.add("pdf-export");
    printable.querySelectorAll("[data-evidence-question]").forEach(button=>button.remove());
    host.append(printable);
    document.body.append(host);
    try {
      await document.fonts?.ready;
      const c = S.currentReport.context;
      const filename = S.currentReport.id ? individualReviewFilename(c)
        : [c.examName,c.className,"Descriptive-Review"].filter(Boolean).join("_").replace(/[^\p{L}\p{N}._-]+/gu,"_")+".pdf";
      await window.CampusReviewPdf.download(printable, filename);
    } finally {
      host.remove();
      b.disabled = false;
    }
  }
  async function start() {
    firebase.initializeApp({
      apiKey: "AIzaSyAszVhWXUUOYLQ7VimKmPKf1yEu_CI9RCE",
      authDomain: "stpatricks-questionbank.firebaseapp.com",
      projectId: "stpatricks-questionbank",
      appId: "1:917615322861:web:c6c890aa2184dd395b8ee4",
    });
    const now = new Date(),
      startYear =
        now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
    $("year").value =
      params.get("year") ||
      localStorage.getItem("sp_selectedYear") ||
      startYear + "-" + String(startYear + 1).slice(-2);
    mountDropdowns();
    syncDropdowns();
    firebase.auth().onAuthStateChanged(
      run(async (user) => {
        if (!user) QBScreenLock.clear(); else if (!(await QBScreenLock.ensure(user))) return;
        if (!user) {
          location.replace("index.html");
          return;
        }
        S.user = user;
        await session();
        await loadCatalog("year", true);
        $("message").hidden = true;
      }),
    );
    function restore() {
      for (const [k, v] of Object.entries(S.lastContext || {}))
        if ($(k)) $(k).value = v;
      controls();
    }
    for (const [id, level] of [
      ["year", "year"],
      ["classId", "class"],
      ["sectionId", "section"],
    ])
      $(id).addEventListener(
        "change",
        run(async () => {
          if (!canChange()) {
            restore();
            return;
          }
          clearPages();
          options("examId", [], "Select saved exam");
          options("subject", [], "Select subject");
          options("studentId", [], "Select student");
          if (level === "year") options("classId", [], "Select class");
          if (level !== "section") options("sectionId", [], "Select section");
          await loadCatalog(level);
        }),
      );
    $("examId").onchange = run(async () => {
      if (!canChange()) {
        restore();
        return;
      }
      clearPages();
      loadSubjects();
      S.lastContext = ctx();
      await Promise.all([loadPaper(), loadQueue()]);
    });
    $("subject").onchange = run(async () => {
      if (!canChange()) {
        restore();
        return;
      }
      clearPages();
      S.lastContext = ctx();
      await Promise.all([loadPaper(), loadQueue()]);
      controls();
    });
    $("studentId").onchange = () => {
      const previousStudent = S.lastContext?.studentId || "";
      if (S.pages.length) {
        if (confirm("Clear these images before changing student?"))
          clearPages();
        else {
          $("studentId").value = S.studentAtUpload || "";
        }
      }
      if (ctx().studentId !== previousStudent && S.paperScope === scope(ctx()) && !S.paperLoading) selectStudentSet();
      S.lastContext = ctx();
      controls();
    };
    $("studentPaperSet").onchange = () => {
      if (!canChange()) {
        $("studentPaperSet").value = S.lastContext?.paperSet || "";
      } else {
        clearPages(); S.lastContext = ctx();
      }
      showStudentPaper();
    };
    $("managePaperSet").onchange = showManagedPaper;
    $("galleryBtn").onclick = () => {
      S.studentAtUpload = ctx().studentId;
      $("gallery").click();
    };
    $("cameraBtn").onclick = () => {
      S.studentAtUpload = ctx().studentId;
      $("camera").click();
    };
    $("gallery").onchange = run(() => addFiles([...$("gallery").files]));
    $("camera").onchange = run(() => addFiles([...$("camera").files]));
    $("pages").onclick = run(pageAction);
    $("addPagesGalleryBtn").onclick = () => $("addPagesGallery").click();
    $("addPagesCameraBtn").onclick = () => $("addPagesCamera").click();
    $("addPagesGallery").onchange = () => addAdditionalFiles([...$("addPagesGallery").files]);
    $("addPagesCamera").onchange = () => addAdditionalFiles([...$("addPagesCamera").files]);
    $("additionalPages").onclick = async event => {
      try{await pageAction(event,S.additionalPages,renderAdditionalPages);}
      catch(error){notify(error.message,"error","addPagesError");}
    };
    $("saveAddPagesBtn").onclick = saveAdditionalPages;
    $("addPagesDialog").addEventListener("cancel",event=>{if(S.busy)event.preventDefault();});
    $("addPagesDialog").addEventListener("close",clearAdditionalPages);
    $("submitBtn").onclick = run(submit);
    $("clearBtn").onclick = () => { clearPages(); if (!ctx().paperSet && S.paperScope === scope(ctx())) selectStudentSet(); };
    $("questionPaper").onchange = controls;
    $("uploadPaperBtn").onclick = run(uploadPaper);
    $("deletePaperBtn").onclick = run(deletePaper);
    $("viewPaperBtn").onclick = run(async () => {
      const paper = managedPaper();
      if (!paper) return;
      const blob = await request("/paper/" + paper.id + "/file", {
          binary: true,
        }),
        url = URL.createObjectURL(blob);
      S.urls.push(url);
      const a = document.createElement("a");
      a.href = url;
      a.download = paper.name;
      a.click();
    });
    $("refreshBtn").onclick = run(async () => {
      await session();
      await Promise.all([loadQueue(), loadPaper()]);
    });
    $("status").onchange = renderQueue;
    $("queueSubject").onchange = renderQueue;
    $("allClasses").onchange = run(loadQueue);
    $("queue").onclick = run(queueAction);
    $("downloadPdfBtn").onclick = run(downloadPdf);
    $("reportContent").onclick = showAnswerEvidence;
    $("scriptDialog").addEventListener("close",()=>{
      S.evidenceRequest++;
      for(const url of S.evidenceUrls)URL.revokeObjectURL(url);
      S.evidenceUrls=[];
    });
    $("combinedBtn").onclick = run(combinedReport);
    $("startReviewBtn").onclick = run(startReview);
    $("changeSetSelect").onchange = () => { $("saveChangeSetBtn").disabled = !$("changeSetSelect").value; };
    $("saveChangeSetBtn").onclick = run(async () => {
      const r = S.changeSetRecord, paperSet = $("changeSetSelect").value;
      if (!r || !paperSet) return;
      if (r.report && !confirm("Change the question paper set? The current report will be preserved under Previous Versions and the uploaded answer pages will be retained.")) return;
      $("saveChangeSetBtn").disabled = true;
      try {
        await request("/submissions/" + r.id + "/paper-set", { method: "POST", body: { revision: r.revision, paperSet } });
        $("changeSetDialog").close();
        notify("Question paper set changed. Answer pages retained; earlier reports are available under Previous Versions. Start a fresh review when ready.", "success");
        await loadQueue();
      } catch (e) { notify(e.message, "error", "changeSetError"); }
      finally { $("saveChangeSetBtn").disabled = false; }
    });
    $("paperPreviewDialog").addEventListener("close", () => {
      $("paperPreviewFrame").removeAttribute("src");
      $("paperPreviewDownload").removeAttribute("href");
      if (S.paperPreviewUrl) URL.revokeObjectURL(S.paperPreviewUrl);
      S.paperPreviewUrl = null;
    });
    $("modelDialog").addEventListener("cancel", (event) => {
      if (S.reviewStarting) event.preventDefault();
    });
    $("modelDialog").addEventListener("close", () => {
      if (!S.reviewStarting) S.pendingReview = null;
    });
    $("defaultReviewModel").onchange = () => {
      $("defaultModelStatus").hidden = true;
      const select = $("defaultReviewModel");
      $("saveDefaultModelBtn").disabled = !S.inCharge || S.modelSaving || !S.online ||
        !S.modelCatalog.some((m) => m.id === select.value) || select.value === S.savedModel;
    };
    $("saveDefaultModelBtn").onclick = run(async () => {
      const model = $("defaultReviewModel").value;
      if (!S.inCharge || S.modelSaving || !S.modelCatalog.some((m) => m.id === model)) return;
      S.modelSaving = true;
      syncModelSettings();
      try {
        const data = await request("/settings/model", { method: "POST", body: { model } });
        S.savedModel = data.defaultModel;
        $("defaultReviewModel").value = S.savedModel;
        notify("Default model saved. All new reviews will use this selection.", "success", "defaultModelStatus");
      } catch (e) {
        notify(e.message, "error", "defaultModelStatus");
      } finally {
        S.modelSaving = false;
        syncModelSettings();
      }
    });
    $("pairBtn").onclick = run(async () => {
      const data = await request("/pair", { method: "POST", body: {} });
      $("pairCode").textContent = data.code;
      $("pairDialog").showModal();
    });
    $("copyPairBtn").onclick = run(async () => {
      await navigator.clipboard.writeText($("pairCode").textContent);
      $("copyPairBtn").textContent = "Copied";
    });
    $("revokeBtn").onclick = run(async () => {
      if (
        confirm(
          "Disconnect the review computer? Existing reports will be kept.",
        )
      ) {
        await request("/workers/revoke", { method: "POST", body: {} });
        await session();
      }
    });
    document
      .querySelectorAll("[data-close]")
      .forEach((b) => (b.onclick = () => $(b.dataset.close).close()));
    setInterval(() => {
      if (S.user && !document.hidden && !S.busy)
        Promise.all([session(), loadQueue()]).catch(() => {});
    }, 20000);
    window.addEventListener("beforeunload", (event) => {
      if (S.pages.length || S.additionalPages.length || S.busy) {
        event.preventDefault();
        event.returnValue = "";
      }
    });
  }
  window.addEventListener("DOMContentLoaded", run(start));
})();
