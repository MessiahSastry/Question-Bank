/* Admin-only source selection. Returning Dot text uses the existing builder flow. */
(() => {
  "use strict";
  const Q = window.QuestionPaperUploads, $ = id => document.getElementById(id), SOURCE = "Uploaded Paper Images";
  const S = { user: null, catalog: null, papers: [], selections: new Map(), request: 0, prepared: null, loading: false, initialized: false, prefill: null };
  const active = () => $("exam-source-dropdown")?.dataset.value === SOURCE;
  const selectedSubjects = () => Array.from(document.querySelectorAll('#subjects-multiselect input:checked')).map(input => input.value);
  function notice(text, error = false) { const el = $("qp-builder-message"); el.hidden = false; el.textContent = text; el.className = "qp-notice " + (error ? "qp-error" : ""); }
  function invalidate() { S.prepared = null; $("qp-builder-handoff").hidden = true; $("qp-builder-prompt").value = ""; }
  function options(select, rows, placeholder, value = "") {
    select.replaceChildren(new Option(placeholder, "")); rows.forEach(row => select.add(new Option(row.name || row.id, row.id)));
    select.value = rows.some(row => row.id === value) ? value : "";
  }
  function sourceFields() {
    document.querySelectorAll(".section-item").forEach(section => {
      let label = section.querySelector(".qp-number-field");
      if (!label) {
        label = document.createElement("label"); label.className = "qp-number-field";
        label.append(document.createTextNode("Question numbers from the images (optional) "));
        const input = document.createElement("input"); input.type = "text"; input.className = "qp-source-numbers"; input.placeholder = "e.g. 1-8, 12, 15"; input.maxLength = 500;
        label.appendChild(input); section.appendChild(label);
      }
      label.hidden = !active();
      const pairChapters = section.querySelector('.internal-choice-pairs');
      if (pairChapters) pairChapters.hidden = active();
    });
  }
  function syncSubjects(exam, restore = false) {
    if ((!active() && !restore) || !exam) return;
    let chosen = selectedSubjects().filter(subject => exam.subjects.includes(subject));
    if (!restore && S.prefill && exam.subjects.includes(S.prefill.context.subject)) chosen = [S.prefill.context.subject];
    const available = Array.from(document.querySelectorAll('#subjects-multiselect input')).map(input => input.value);
    if (JSON.stringify(available) !== JSON.stringify(exam.subjects)) {
      createMultiSelectDropdown("subjects-multiselect", exam.subjects, "Select Subject(s)", () => { window.refreshFoundationSubjects(); drawChoices(); });
      document.querySelectorAll('#subjects-multiselect input').forEach(input => input.checked = chosen.includes(input.value));
      const display = $("subjects-multiselect").querySelector(".selected-chapters-display");
      display.textContent = chosen.length ? chosen.join(", ") : "Select Subject(s)"; display.classList.toggle("placeholder", !chosen.length);
    }
    const rendered = Array.from(document.querySelectorAll(".subject-block")).map(block => block.dataset.subject);
    if (JSON.stringify(rendered) !== JSON.stringify(chosen)) window.refreshFoundationSubjects();
  }
  function drawChoices() {
    if (!active()) return;
    const container = $("qp-builder-papers"); container.replaceChildren();
    const subjects = selectedSubjects();
    if (!subjects.length) { container.textContent = "Select subject(s) above to see matching uploaded papers."; return; }
    subjects.forEach((subject, i) => {
      const matches = S.papers.filter(p => Q.normal(p.context.subject) === Q.normal(subject));
      let id = S.selections.get(subject) || "";
      if (!matches.some(p => p.id === id)) id = matches.length === 1 ? matches[0].id : "";
      S.selections.set(subject, id);
      const row = document.createElement("div"); row.className = "qp-paper-choice";
      const label = document.createElement("label"); label.htmlFor = "qp-paper-" + i; label.textContent = subject;
      const select = document.createElement("select"); select.id = label.htmlFor;
      options(select, matches.map(p => ({ id: p.id, name: p.context.subject + " — " + p.pageCount + " images" + (p.maxMarks != null ? " · " + p.maxMarks + " marks" : "") + " · " + p.teacherName + " · " + p.context.sectionName + " · " + Q.date(p.createdAt) })), matches.length ? "Select uploaded paper" : "No matching uploaded paper", id);
      select.onchange = () => { S.selections.set(subject, select.value); invalidate(); preview.disabled = !select.value; };
      const preview = document.createElement("button"); preview.type = "button"; preview.textContent = "Preview Images"; preview.className = "qp-secondary"; preview.disabled = !id;
      preview.onclick = () => { const paper = S.papers.find(p => p.id === select.value); if (paper) Q.preview(S.user, paper); };
      row.append(label, select, preview); container.appendChild(row);
    });
    sourceFields();
  }
  async function refresh() {
    if (!Q.isAdmin(S.user)) return;
    const ticket = ++S.request, year = $("qp-builder-year").value, className = $("class-dropdown").dataset.value;
    invalidate(); S.loading = true; S.papers = []; S.catalog = null;
    if (!year || !className) { S.loading = false; drawChoices(); notice("Select an academic year and class."); return; }
    $("qp-builder-papers").textContent = "Loading matching papers…";
    try {
      const data = await Q.request(S.user, "/catalog" + Q.query({ year, className, sectionId: $("qp-builder-section").value }));
      if (ticket !== S.request) return;
      S.catalog = data;
      const sectionId = $("qp-builder-section").value;
      options($("qp-builder-section"), data.sections, "All sections", sectionId);
      $("qp-saved-exams").replaceChildren(...data.exams.map(exam => new Option(exam.name, exam.name)));
      const exam = data.exams.find(e => Q.normal(e.name) === Q.normal($("exam-name-input").value));
      if (!exam) { S.loading = false; drawChoices(); notice("Choose an Exam Name from the saved suggestions above."); return; }
      syncSubjects(exam);
      const result = await Q.request(S.user, "/submissions" + Q.query({ year, classId: data.classId, sectionId: $("qp-builder-section").value, examId: exam.id }));
      if (ticket !== S.request) return;
      S.papers = result.submissions;
      if (S.prefill) { S.selections.set(S.prefill.context.subject, S.prefill.id); S.prefill = null; }
      S.loading = false; drawChoices();
      notice(S.papers.length ? "Select the paper for each subject, set your section model, then prepare the Dot prompt." : "No question-paper images have been submitted for this class and exam.");
    } catch (error) { if (ticket === S.request) { S.loading = false; S.catalog = null; S.papers = []; drawChoices(); notice(error.message, true); } }
  }
  function capture() {
    if (!Q.isAdmin(S.user) || !active()) throw Error("Administrator access is required for uploaded papers.");
    if (S.loading || !S.catalog) throw Error("Wait for the saved exam data to load.");
    const exam = S.catalog.exams.find(e => Q.normal(e.name) === Q.normal($("exam-name-input").value));
    if (!exam) throw Error("Select a saved Exam Name.");
    const subjects = Array.from(document.querySelectorAll(".subject-block")).map(block => ({
      subject: block.dataset.subject,
      sections: Array.from(block.querySelectorAll(".section-item")).map(section => {
        const typeIndex = config.sectionTypes.indexOf(section.querySelector(".section-type-dropdown").dataset.value);
        return { label: section.querySelector(".section-label-dropdown").dataset.value, mcqType: section.querySelector(".mcq-type-dropdown").dataset.value,
          type: config.sectionTypeKeys[typeIndex], numQuestions: Number(section.querySelector(".num-questions-input")?.value || 0),
          numPairs: Number(section.querySelector(".num-pairs-input")?.value || 0), attemptAny: Number(section.querySelector(".attempt-any-input")?.value || 0),
          marksPerQuestion: Number(section.querySelector(".marks-per-question-input")?.value || 0), sourceQuestionNumbers: section.querySelector(".qp-source-numbers")?.value || "" };
      }),
    }));
    const model = { class: $("class-dropdown").dataset.value, classId: S.catalog.classId, year: $("qp-builder-year").value, examId: exam.id, examName: exam.name,
      maxMarks: Number($("max-marks-input").value), time: $("time-input").value, date: $("date-input").value, instructions: $("instructions-input").value, subjects };
    const papers = subjects.map(subject => S.papers.find(p => p.id === S.selections.get(subject.subject))).filter(Boolean);
    const prompt = Q.buildPrompt(model, papers);
    return { model, papers, prompt, key: JSON.stringify({ model, ids: papers.map(p => p.id) }) };
  }
  function current() {
    const result = capture();
    if (!S.prepared || result.key !== S.prepared.key) throw Error("The paper selection or model has changed. Choose Prepare Dot Prompt again.");
    return result;
  }
  function validateForBuild() { current(); return true; }
  window.QuestionPaperBuilder = { validateForBuild };
  window.addEventListener("foundation-builder-ready", async event => {
    S.user = event.detail.user;
    if (!Q.isAdmin(S.user)) { invalidate(); $("qp-builder-panel").hidden = true; return; }
    if (S.initialized) return; S.initialized = true;
    $("exam-source-dropdown").addEventListener("change", () => {
      $("qp-builder-panel").hidden = !active(); sourceFields();
      if (active()) refresh();
      else { invalidate(); syncSubjects({ subjects: config.subjectMappings[$('class-dropdown').dataset.value] || [] }, true); }
    });
    $("class-dropdown").addEventListener("change", () => { $("qp-builder-section").value = ""; refresh(); });
    $("subjects-multiselect").addEventListener("change", () => { invalidate(); drawChoices(); });
    $("qp-builder-year").onchange = () => { $("qp-builder-section").value = ""; refresh(); };
    $("qp-builder-section").onchange = refresh; $("qp-builder-refresh").onclick = refresh;
    let timer;
    $("exam-name-input").addEventListener("input", () => { clearTimeout(timer); invalidate(); S.papers = []; timer = setTimeout(refresh, 250); });
    $("exam-name-input").addEventListener("change", () => { clearTimeout(timer); refresh(); });
    new MutationObserver(sourceFields).observe($("subjects-sections-area"), { childList: true, subtree: true });
    $("qp-builder-prepare").onclick = () => {
      try { S.prepared = capture(); $("qp-builder-prompt").value = S.prepared.prompt; $("qp-builder-handoff").hidden = false; notice("Prompt ready. Download the images and prompt together, then open your Dot."); }
      catch (error) { invalidate(); notice(error.message, true); }
    };
    $("qp-builder-download").onclick = async event => {
      event.target.disabled = true;
      try { const prepared = current(); const packet = await Q.packet(S.user, prepared.papers, prepared.prompt, prepared.model, notice); current(); Q.save(packet, Q.safeName(prepared.model.class + "_" + prepared.model.examName) + "_for_Dot.zip"); notice("Downloaded the ordered images, prompt and exam model. Attach the images in your Dot."); }
      catch (error) { notice(error.message, true); }
      finally { event.target.disabled = false; }
    };
    $("qp-builder-copy").onclick = async () => {
      try {
        const prepared = current();
        if (!navigator.clipboard?.writeText) throw Error("Copy the displayed prompt manually, then open your Dot in ChatGPT.");
        await navigator.clipboard.writeText(prepared.prompt);
        window.open("https://chatgpt.com/", "_blank", "noopener,noreferrer");
        notice("Prompt copied. Open your Dot, paste the prompt and attach the selected images. If no tab opened, open ChatGPT in a new tab.");
      } catch (error) { notice(error.message, true); }
    };
    try {
      const id = new URLSearchParams(location.search).get("uploadedPaper");
      if (id) S.prefill = await Q.request(S.user, "/submissions/" + encodeURIComponent(id));
      const { years } = await Q.request(S.user, "/catalog");
      const year = S.prefill?.context.year || localStorage.getItem("sp_selectedYear") || years[0]?.id || "";
      if (year && !years.some(y => y.id === year)) years.unshift({ id: year, name: year });
      options($("qp-builder-year"), years, "Select academic year", year);
      if (S.prefill) {
        $("class-dropdown").dataset.value = S.prefill.context.className;
        $("class-dropdown").querySelector(".selected-option").textContent = S.prefill.context.className;
        $("class-dropdown").dispatchEvent(new Event("change"));
        $("exam-name-input").value = S.prefill.context.examName;
        if (!$("max-marks-input").value && Number.isSafeInteger(S.prefill.maxMarks) && S.prefill.maxMarks > 0) $("max-marks-input").value = S.prefill.maxMarks;
        options($("qp-builder-section"), S.prefill.context.sectionId ? [{ id: S.prefill.context.sectionId, name: S.prefill.context.sectionName }] : [], "All sections", S.prefill.context.sectionId);
        $("exam-source-dropdown").dataset.value = SOURCE; $("exam-source-dropdown").querySelector(".selected-option").textContent = SOURCE;
        $("exam-source-dropdown").dispatchEvent(new Event("change"));
      } else refresh();
    } catch (error) { notice(error.message, true); }
  });
})();

