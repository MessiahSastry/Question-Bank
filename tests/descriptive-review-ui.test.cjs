const { JSDOM } = require("jsdom"),
  fs = require("node:fs"),
  assert = require("node:assert/strict");
const root = require("node:path").join(__dirname, "..");
const paperContext = {
  year: "2026-27",
  classId: "c7",
  className: "7th Class",
  sectionId: "green",
  sectionName: "Greenhouse",
  examId: "SA1",
  examName: "Summative Assessment 1",
  subject: "English 1",
  studentId: "s1",
  studentName: "Student One",
  roll: "1",
};
const report = {
  questions: [
    {
      number: "1",
      maxMarks: 4,
      counted: true,
      aiMarks: 3,
      teacherMarks: 2,
      pages: [1],
      reason: "Three correct points.",
      evidence: "The student identifies the concept.",
      mappingStatus: "numbered",
      matchBasis: "Number 1 and the required concept are visible",
      topic: "Condensation",
      creditSummary: "Correct change of state",
      deductionReason: "You did not explain that cooling causes the change.",
      correctAnswer: "Condensation happens when water vapour cools and changes into liquid water.",
      correctionType: "complete_answer",
      correctionVerified: true,
      nextStep: "Explain cooling",
      referenceSources: [
        {title:"Official lesson reference",url:"https://scert.telangana.gov.in/PDF/publication/moduls/HIN_HB_X.pdf",pages:[],basis:"online_reference_search"},
        {title:"Unsafe reference",url:"javascript:alert(1)",pages:[],basis:"online_reference_search"}
      ],
    },
  ],
  maxTotal: 4,
  aiSubtotal: 3,
  aiTotal: 3,
  teacherSubtotal: 2,
  teacherTotal: 2,
  provisional: false,
  summary: "Student review. తెలుగు వ్యాఖ్య: ముఖ్యమైన అంశాలు ఉన్నాయి. Teacher marks were not used.",
  strengths: ["Correct concept"],
  improvements: ["Explain details"],
  correctionReview: ["Check partial credit"],
  paperReview: ["Clear question"],
  criteriaSource: "AI-generated criteria",
};
const baseRecord = {
  id: "script_1",
  context: paperContext,
  revision: 1,
  ownerUid: "teacher",
  submittedBy: "teacher@stpatricksschool.com",
  pages: [{}],
  status: "completed",
  displayStatus: "completed",
  submittedAt: 1795910000000,
  updatedAt: 1795910000000,
  reviewedAt: 1795910000000,
  paperRevision: 1,
  model: "test-model",
  report,
};
async function wait(fn) {
  for (let i = 0; i < 100; i++) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw Error("UI condition timed out");
}
require("node:test")(
  "teacher and in-charge interface: selections, images, queue and PDF handoff",
  async (t) => {
    for (const owner of [false, true]) {
      const dom = new JSDOM(
        fs.readFileSync(root + "/descriptive-review.html", "utf8"),
        {
          url: "https://messiahsastry.github.io/Question-Bank/descriptive-review.html?year=2026-27&classId=c7&sectionId=green",
          runScripts: "outside-only",
          pretendToBeVisual: true,
        },
      );
      t.after(() => dom.window.close());
      const w = dom.window,
        $ = (id) => w.document.getElementById(id);
      await new Promise((r) =>
        w.document.addEventListener("DOMContentLoaded", r, { once: true }),
      );
      let rows = [structuredClone(baseRecord)],
        history = [],
        sent = false,
        pdfSaved = false,
        pdfFilename = "",
        objectId = 0,
        confirm = true,
        reviewOnline = false,
        appendRequests = 0,
        failAppend = false,
        pendingOnlyRequests = 0,
        recoveryRequests = 0,
        evidenceRequests = [],
        modelCatalog = [{ id: "model-one", name: "Model One" }, { id: "model-two", name: "Model Two" }];
      w.URL.createObjectURL = () => "blob:test-" + ++objectId;
      w.URL.revokeObjectURL = () => {};
      w.FormData = FormData;
      w.Blob = Blob;
      w.confirm = () => confirm;
      w.prompt = () => null;
      w.Image = class {
        constructor() {
          this.naturalWidth = 100;
          this.naturalHeight = 200;
          this.width = 100;
          this.height = 200;
        }
        set src(v) {
          queueMicrotask(() => this.onload?.());
        }
      };
      w.HTMLCanvasElement.prototype.getContext = () => ({
        drawImage() {},
        translate() {},
        rotate() {},
      });
      w.HTMLCanvasElement.prototype.toBlob = function (callback) {
        callback(
          new Blob([new Uint8Array([255, 216, 255, 1])], {
            type: "image/jpeg",
          }),
        );
      };
      w.HTMLDialogElement.prototype.showModal = function () {
        assert(!this.open, "Dialog was opened twice");
        this.open = true;
      };
      w.HTMLDialogElement.prototype.close = function () {
        this.open = false;
        this.dispatchEvent(new w.Event("close"));
      };
      w.firebase = {
        initializeApp() {},
        auth() {
          return {
            onAuthStateChanged(cb) {
              queueMicrotask(() =>
                cb({
                  email: owner
                    ? "messiah.sastry@stpatricksschool.com"
                    : "teacher@stpatricksschool.com",
                  getIdToken: async () => (owner ? "owner" : "teacher"),
                }),
              );
            },
          };
        },
      };
      w.CampusReviewPdf = {
        async download(el, filename) {
          assert(filename.endsWith(".pdf"));
          pdfFilename = filename;
          assert(el.textContent.includes("Review total: 3 / 4"));
          assert(el.textContent.includes("తెలుగు"));
          assert(!/\bAI\b|ChatGPT|test-model/.test(el.textContent));
          assert(!/\bAI\b/.test(pdfFilename));
          assert(!el.textContent.includes("Teacher"));
          assert(el.classList.contains("pdf-export"));
          assert(!el.closest("dialog"));
          assert(el.querySelector('a[href="https://scert.telangana.gov.in/PDF/publication/moduls/HIN_HB_X.pdf"]'),"Source links are retained in the PDF handoff");
          assert(!el.textContent.includes("Unsafe reference"));
          assert(el.textContent.includes("What you did correctly"));
          assert(el.textContent.includes("Why you lost 1 mark"));
          assert(el.textContent.includes("A complete answer"));
          assert(el.textContent.includes("Remember"));
          assert.equal(el.querySelectorAll("[data-evidence-question]").length,0,"Interactive source-image buttons are excluded from PDF exports");
          pdfSaved = true;
        },
      };
      w.fetch = async (url, options = {}) => {
        const u = new URL(url),
          p = u.pathname.split("/descriptive-reviews")[1];
        let value;
        if (p === "/session")
          value = {
            inCharge: owner,
            email: owner
              ? "messiah.sastry@stpatricksschool.com"
              : "teacher@stpatricksschool.com",
            workerOnline: true,
            models: owner ? modelCatalog : [],
            defaultModel: owner ? modelCatalog[0]?.id || "" : "",
            modelSelectionSupported: owner && modelCatalog.length > 0,
          };
        else if (p === "/settings/model") {
          assert(owner);
          const model = JSON.parse(options.body).model;
          modelCatalog.sort((a, b) => Number(b.id === model) - Number(a.id === model));
          value = { ok: true, defaultModel: model };
        }
        else if (p === "/catalog")
          value = {
            classes: [{ id: "c7", name: "7th Class" }],
            sections: u.searchParams.get("classId")
              ? [{ id: "green", name: "Greenhouse" }]
              : [],
            exams: u.searchParams.get("sectionId")
              ? [
                  {
                    id: "SA1",
                    name: "Summative Assessment 1",
                    subjects: ["English 1", "English 2"],
                  },
                ]
              : [],
            students: u.searchParams.get("sectionId")
              ? [
                  { id: "s1", name: "Student One", roll: "1" },
                  { id: "s2", name: "Student Two", roll: "2" },
                ]
              : [],
          };
        else if (p === "/paper" && options.method === "POST") {
          assert.equal(options.body.get("shared"), "false");
          assert.equal(JSON.parse(options.body.get("context")).subject, "English 1");
          value = { ok: true };
        }
        else if (p === "/paper")
          value = {
            paper: {
              id: "paper_1",
              revision: 1,
              name: "question-paper.pdf",
              shared: false,
              canReplace: true,
              canDelete: owner,
              paperSet: "1",
            },
          };
        else if (p === "/submissions" && options.method === "POST") {
          const c = JSON.parse(options.body.get("context"));
          assert.equal(c.studentId, "s2");
          assert.equal(c.paperSet, "1");
          assert.equal(options.body.getAll("pages").length, 2);
          sent = true;
          rows.push({
            ...baseRecord,
            id: "script_2",
            context: {
              ...paperContext,
              studentId: "s2",
              studentName: "Student Two",
            },
            status: "pending",
            displayStatus: "pending",
            report: null,
          });
          value = { ok: true, id: "script_2" };
        } else if (p === "/submissions") value = { submissions: rows };
        else if (/^\/submissions\/script_1\/versions\/\d+\/pages\/\d+$/.test(p)) {
          evidenceRequests.push(p);
          return new Response(new Uint8Array([255,216,255,1]),{headers:{"Content-Type":"image/jpeg"}});
        }
        else if (p === "/submissions/script_1/recover") {
          recoveryRequests++;
          assert.equal(rows[0].reviewLeaseExpired,true);
          assert.equal(JSON.parse(options.body).revision,rows[0].revision);
          rows[0].status=rows[0].displayStatus="queued";
          rows[0].reviewLeaseExpired=false;
          value={ok:true};
        }
        else if (p === "/submissions/script_1/pages") {
          appendRequests++;
          if(failAppend){failAppend=false;return Response.json({error:"Temporary upload error. Please retry."},{status:503});}
          const row=rows[0],form=options.body;
          assert(form instanceof FormData);
          assert.equal(form.get("revision"),String(row.revision));
          assert.equal(form.getAll("pages").length,1,"Only new pages are uploaded");
          assert.equal(form.getAll("pages")[0].name,"page-02.jpg");
          history.push({...structuredClone(row),archivedReason:"pages_added"});
          row.pages.push({type:"image/jpeg",size:form.getAll("pages")[0].size});
          row.revision++;
          row.status=row.displayStatus="pending";
          delete row.report;
          delete row.reviewedAt;
          value={ok:true,id:row.id,revision:row.revision,pageCount:row.pages.length};
        }
        else if (["/submissions/script_1/review", "/submissions/script_2/review"].includes(p)) {
          if (!reviewOnline)
            return Response.json(
              { error: "Connect the review computer first." },
              { status: 503 },
            );
          const row = rows.find((r) => r.id === p.split("/")[2]);
          assert(!Object.hasOwn(JSON.parse(options.body), "model"));
          if(JSON.parse(options.body).pendingOnly){
            pendingOnlyRequests++;
            assert.equal(JSON.parse(options.body).again,true);
          }
          row.requestedModel = modelCatalog[0]?.id;
          if (JSON.parse(options.body).again) {
            assert.equal(row.status, "completed");
            history.push(structuredClone(row));
            row.revision += 1;
            delete row.report;
            delete row.reviewedAt;
          }
          row.status = row.displayStatus = "queued";
          value = { ok: true };
        }
        else if (p === "/submissions/script_1/history") value = { versions: history };
        else throw Error("Unhandled UI request " + p);
        return Response.json(value);
      };
      // This test exercises the review UI after the separate screen-lock gate.
      w.QBScreenLock = { ensure: async () => true, clear() {} };
      w.eval(fs.readFileSync(root + "/descriptive-review.js", "utf8"));
      w.document.dispatchEvent(
        new w.Event("DOMContentLoaded", { bubbles: true }),
      );
      await wait(
        () =>
          $("sectionId").value === "green" && $("examId").options.length === 2,
      );
      assert.equal($("inChargePanel").hidden, !owner);
      assert.equal($("questionPaperPanel").hidden, false);
      assert.equal($("sharedPaperOption").hidden, !owner);
      assert.equal($("allClassesLabel").hidden, !owner);
      assert($("galleryBtn").disabled);
      function select(id, value) {
        $(id).value = value;
        $(id).dispatchEvent(new w.Event("change"));
      }
      assert.equal($("reviewSettings").hidden, !owner);
      if (owner) {
        select("defaultReviewModel", "model-two");
        assert(!$("saveDefaultModelBtn").disabled);
        $("saveDefaultModelBtn").click();
        await wait(() => $("defaultModelStatus").textContent.includes("Default model saved"));
        assert.equal(modelCatalog[0].id, "model-two");
      } else {
        assert($("saveDefaultModelBtn").disabled);
      }
      select("examId", "SA1");
      await wait(() => $("subject").options.length === 3);
      select("subject", "English 1");
      await wait(() => !$("viewPaperBtn").hidden);
      assert.equal($("studentPaperSet").value, "1");
      assert.equal($("deletePaperBtn").hidden, !owner);
      assert($("studentPaperSetField").hidden);
      assert([...$("managePaperSet").options].some(o => o.value === "2"));
      const pdf = new Blob(["%PDF-test"], { type: "application/pdf" });
      pdf.name = "question-paper.pdf";
      Object.defineProperty($("questionPaper"), "files", { configurable: true, value: [pdf] });
      $("questionPaper").dispatchEvent(new w.Event("change"));
      assert(!$("uploadPaperBtn").disabled);
      $("uploadPaperBtn").click();
      await wait(() => $("paperUploadStatus").textContent.includes("successfully"));
      w.document.querySelector('[data-close="confirmationDialog"]').click();
      Object.defineProperty($("questionPaper"), "files", { configurable: true, value: [] });
      select("studentId", "s2");
      await wait(() => !$("galleryBtn").disabled);
      const file = new Blob(["png"], { type: "image/png" });
      file.name = "answer.png";
      Object.defineProperty($("gallery"), "files", {
        configurable: true,
        value: [file, file],
      });
      $("galleryBtn").click();
      $("gallery").dispatchEvent(new w.Event("change"));
      await wait(
        () =>
          w.document.querySelectorAll(".page").length === 2 &&
          !$("submitBtn").disabled,
      );
      const first = w.document.querySelector(".page img").src;
      w.document.querySelector("[data-page-action=down]").click();
      assert.notEqual(w.document.querySelector(".page img").src, first);
      w.document.querySelector('[data-page-action=up][data-index="1"]').click();
      assert.equal(w.document.querySelector(".page img").src, first);
      confirm = false;
      select("subject", "English 2");
      await wait(() => $("subject").value === "English 1");
      assert.equal(w.document.querySelectorAll(".page").length, 2);
      confirm = true;
      w.document.querySelector("[data-page-action=rotate]").click();
      await wait(() => !$("submitBtn").disabled);
      $("submitBtn").click();
      await wait(
        () => sent && $("message").textContent.includes("sent for review"),
      );
      assert.equal(w.document.querySelectorAll(".page").length, 0);
      assert.equal($("studentId").value, "");
      assert.equal($("examId").value, "SA1");
      assert.equal($("subject").value, "English 1");
      assert(w.document.querySelector('[data-action="review-again"][data-id="script_1"]'));
      assert($("confirmationDialog").open);
      w.document.querySelector('[data-close="confirmationDialog"]').click();
      rows[0].paperOutdated = true;
      assert(!$("revisionFocus").hidden);
      assert($("revisionFocusRows").textContent.includes("Condensation"));
      assert.equal($("revisionFocusRows").querySelectorAll("td")[2].textContent,"1");
      w.document.querySelector('[data-action="report"][data-id="script_1"]').click();
      assert.equal($("reportContent").querySelectorAll(".question-review").length,1);
      assert.equal($("reportContent").querySelectorAll(".question-review table").length,0);
      assert($("reportContent").textContent.includes("Why you lost 1 mark"));
      assert($("reportContent").textContent.includes("Condensation happens when water vapour cools"));
      $("reportContent").querySelector('[data-evidence-question="1"]').click();
      await wait(()=>$("scriptImages").querySelector("img"));
      assert.equal(evidenceRequests.at(-1),"/submissions/script_1/versions/1/pages/0");
      assert($("scriptImages").textContent.includes("Number 1 and the required concept"));
      $("scriptDialog").close();$("reportDialog").close();
      const formattedReport=structuredClone(rows[0].report);
      rows[0].report={...formattedReport,aiTotal:4,aiSubtotal:4,questions:[{...formattedReport.questions[0],aiMarks:4}]};
      $("refreshBtn").click();
      await wait(()=>$("queue").textContent.includes("Review marks: 4 / 4"));
      w.document.querySelector('[data-action="report"][data-id="script_1"]').click();
      assert(!$("reportContent").textContent.includes("Why you lost"));
      assert(!$("reportContent").textContent.includes("A complete answer"));
      assert(!$("reportContent").querySelector(".question-review").textContent.includes("Remember"));
      $("reportDialog").close();
      rows[0].report={...formattedReport,questions:[{...formattedReport.questions[0],creditSummary:"",deductionReason:"",correctAnswer:"",correctionVerified:false,nextStep:""}]};
      $("refreshBtn").click();
      await wait(()=>$("queue").textContent.includes("Review marks: 3 / 4"));
      w.document.querySelector('[data-action="report"][data-id="script_1"]').click();
      assert($("reportContent").textContent.includes("Review note"));
      assert($("reportContent").textContent.includes("Three correct points."));
      assert(!$("reportContent").textContent.includes("A complete answer"),"Earlier reports never invent missing worked answers");
      $("reportDialog").close();
      rows[0].report=formattedReport;
      rows[0].displayStatus = "paper_updated";
      $("refreshBtn").click();
      await wait(() => w.document.querySelector(".badge.paper_updated"));
      assert($("combinedBtn").disabled, "Outdated paper results cannot be included as current reports");
      assert($("stats").textContent.includes("Completed: 0"));
      assert($("revisionFocus").hidden,"Earlier-paper reports do not enter revision analysis");
      assert(w.document.querySelector('[data-action="report"]').textContent.includes("Earlier"));
      w.document.querySelector("[data-action=report]").click();
      assert($("reportDialog").open);
      assert($("reportContent").textContent.includes("Review total: 3 / 4"));
      assert(!$("reportContent").textContent.includes("Teacher"));
      assert(!$("reportContent").textContent.includes("Correction review"));
      assert($("reportContent").textContent.includes("earlier question paper"));
      assert($("reportContent").textContent.includes("Official lesson reference"));
      assert(!$("reportContent").textContent.includes("Unsafe reference"));
      $("reportDialog").close();
      const originalReport=rows[0].report;
      rows[0].report={...originalReport,rubricVersion:"visual-teacher-v9",maxTotal:70,aiTotal:null,aiSubtotal:53,provisional:true,questions:[
        {...report.questions[0],maxMarks:61,aiMarks:53,reviewPending:true},
        ...[4,4,1].map((maxMarks,i)=>({...report.questions[0],number:String(i+2),maxMarks,aiMarks:null,verificationIssue:i?"missing_page":"subject_fact",neededEvidence:i?"A clear continuation page is needed":"The poet's identity needs verification"})),
        {...report.questions[0],number:"unused OR",maxMarks:8,aiMarks:null,counted:false}
      ]};
      rows[0].paperOutdated=false;
      rows[0].displayStatus="completed";
      $("refreshBtn").click();
      await wait(()=>$("stats").textContent.includes("Verification required: 1"));
      w.document.querySelector("[data-action=report]").click();
      assert($("reportContent").textContent.includes("Questions with marks: 53 / 61"));
      assert($("reportContent").textContent.includes("Questions awaiting marks: 9 marks"));
      assert($("reportContent").textContent.includes("The poet's identity needs verification"));
      assert($("reportContent").textContent.includes("A clear continuation page is needed"));
      assert($("revisionFocus").hidden,"Unscored, provisional and uncounted answers do not become revision weaknesses");
      assert.equal($("reportContent").querySelectorAll(".answer-example").length,0,"Pending and uncounted answers cannot display a correction as verified");
      $("reportDialog").close();
      rows[0].report=originalReport;
      rows[0].paperOutdated=true;
      rows[0].displayStatus="paper_updated";
      $("refreshBtn").click();
      await wait(()=>w.document.querySelector(".badge.paper_updated"));
      w.document.querySelector("[data-action=report]").click();
      $("downloadPdfBtn").click();
      await wait(() => pdfSaved);
      assert.equal(pdfFilename,"SA1_7th_Student_One_Review.pdf");
      $("reportDialog").close();
      rows[0].paperOutdated = false;
      rows[0].displayStatus = "completed";
      $("refreshBtn").click();
      await wait(() => !$("combinedBtn").disabled);
      $("combinedBtn").click();
      assert(
        $("reportContent").textContent.includes(
          "Combined Descriptive Review",
        ),
      );
      assert.equal($("reportContent").querySelectorAll("[data-evidence-question]").length,0);
      $("reportDialog").close();
      const reviewButton = () => w.document.querySelector("[data-action=review]");
      assert(reviewButton(), "Both roles can request a review of a visible own submission");
      if (!owner)
        assert.equal(w.document.querySelectorAll("[data-action=clearer]").length, 0);
      const pending = rows.find((r) => r.id === "script_2");
      pending.displayStatus = "awaiting_paper";
      $("refreshBtn").click();
      await wait(() => reviewButton()?.disabled);
      assert(reviewButton().title.includes("question-paper"));
      pending.displayStatus = "pending";
      $("refreshBtn").click();
      await wait(() => reviewButton() && !reviewButton().disabled);
      reviewButton().click();
      await wait(() => $("modelDialog").open);
      assert.equal(pending.status, "pending", "Opening model choices must not start a review");
      $("cancelModelBtn").click();
      assert.equal(pending.status, "pending");
      reviewButton().click();
      await wait(() => $("modelDialog").open);
      assert.equal($("reviewModel"), null, "No per-review model selector");
      modelCatalog = [{ id: "model-three", name: "New Model Three" }, { id: "model-two", name: "Model Two" }];
      $("startReviewBtn").click();
      await wait(() =>
        $("modelError").textContent.includes("Connect the review computer"),
      );
      assert(!pending.report);
      reviewOnline = true;
      $("startReviewBtn").click();
      await wait(() => $("confirmationDialog").open && !reviewButton());
      assert.equal(pending.requestedModel, "model-three");
      assert(!$("modelDialog").open);
      assert.equal($("confirmationTitle").textContent, "Sent for review");
      assert.equal(pending.status, "queued");
      assert($("stats").textContent.includes("In progress: 1"));
      w.document.querySelector('[data-close="confirmationDialog"]').click();
      w.document.querySelector('[data-action="review-again"][data-id="script_1"]').click();
      await wait(() => $("modelDialog").open);
      modelCatalog = [{ id: "model-two", name: "Model Two" }];
      $("startReviewBtn").click();
      await wait(() => $("confirmationDialog").open && rows[0].revision === 2 &&
        !w.document.querySelector('[data-action="review-again"]'));
      assert.equal($("confirmationTitle").textContent, "Sent for review again");
      assert.equal(rows[0].report, undefined);
      assert.equal(rows[0].requestedModel, "model-two");
      w.document.querySelector('[data-close="confirmationDialog"]').click();
      await wait(() => w.document.querySelector('[data-action="history"][data-id="script_1"]'));
      w.document.querySelector('[data-action="history"][data-id="script_1"]').click();
      await wait(() => $("historyDialog").open);
      w.document.querySelector('[data-history-report="0"]').click();
      assert(!$("historyDialog").open);
      assert($("reportDialog").open);
      assert($("reportContent").textContent.includes("Review total: 3 / 4"));
      assert($("reportContent").textContent.includes("Answer-script version 1"));
      $("reportContent").querySelector('[data-evidence-question="1"]').click();
      await wait(()=>$("scriptImages").querySelector("img"));
      assert.equal(evidenceRequests.at(-1),"/submissions/script_1/versions/1/pages/0","Historical reports use the archived image version while current submission is version 2");
      $("scriptDialog").close();
      pdfSaved = false;
      $("downloadPdfBtn").click();
      await wait(() => pdfSaved);
      assert.equal(pdfFilename,"SA1_7th_Student_One_Review.pdf");
      $("reportDialog").close();
      const addPagesButton=()=>w.document.querySelector('[data-action="add-pages"][data-id="script_1"]');
      assert(addPagesButton().disabled,"Pages cannot be added during a queued review");
      rows[0].status=rows[0].displayStatus="completed";
      rows[0].report=structuredClone(report);
      $("refreshBtn").click();
      await wait(()=>addPagesButton()&&!addPagesButton().disabled);
      const originalPages=structuredClone(rows[0].pages), originalRevision=rows[0].revision;
      addPagesButton().click();
      assert($("addPagesDialog").open);
      assert($("addPagesTarget").textContent.includes("Student One"));
      assert($("addPagesCount").textContent.includes("1 uploaded"));
      function chooseAdditional(id,files){
        Object.defineProperty($(id),"files",{configurable:true,value:files});
        $(id).dispatchEvent(new w.Event("change"));
      }
      const extraPhoto=new File([new Uint8Array([255,216,255,1])],"missing.jpg",{type:"image/jpeg"});
      chooseAdditional("addPagesGallery",[extraPhoto]);
      await wait(()=>$("additionalPages").children.length===1&&!$("saveAddPagesBtn").disabled);
      $("cancelAddPagesBtn").click();
      assert(!$("addPagesDialog").open);
      assert.equal(appendRequests,0);
      assert.deepEqual(rows[0].pages,originalPages);
      addPagesButton().click();
      assert.equal($("additionalPages").children.length,0);
      chooseAdditional("addPagesGallery",Array(30).fill(extraPhoto));
      await wait(()=>!$("addPagesError").hidden);
      assert($("addPagesError").textContent.includes("30 answer pages"));
      assert.equal($("additionalPages").children.length,0);
      chooseAdditional("addPagesGallery",[extraPhoto]);
      await wait(()=>$("additionalPages").children.length===1&&!$("saveAddPagesBtn").disabled);
      chooseAdditional("addPagesCamera",[extraPhoto]);
      await wait(()=>$("additionalPages").children.length===2&&!$("saveAddPagesBtn").disabled);
      $("additionalPages").querySelector('[data-page-action="rotate"]').click();
      await wait(()=>!$("saveAddPagesBtn").disabled);
      $("additionalPages").querySelector('[data-page-action="down"]').click();
      $("additionalPages").querySelector('[data-page-action="remove"]').click();
      assert.equal($("additionalPages").children.length,1);
      failAppend=true;
      $("saveAddPagesBtn").click();
      await wait(()=>!$("addPagesError").hidden&&!$("saveAddPagesBtn").disabled);
      assert($("addPagesDialog").open);
      assert.equal($("additionalPages").children.length,1,"Failed upload preserves staged photos");
      assert.deepEqual(rows[0].pages,originalPages);
      $("saveAddPagesBtn").click();
      $("saveAddPagesBtn").click();
      await wait(()=>$("confirmationDialog").open&&rows[0].pages.length===2);
      assert.equal(appendRequests,2,"Repeated save clicks do not duplicate added pages");
      assert.equal(rows[0].revision,originalRevision+1);
      assert.equal(rows[0].report,undefined);
      assert.deepEqual(rows[0].pages.slice(0,1),originalPages);
      assert.equal(history.at(-1).report.aiTotal,3);
      assert.equal(history.at(-1).archivedReason,"pages_added");
      assert.equal($("confirmationTitle").textContent,"Pages added successfully");
      assert(!$("addPagesDialog").open);
      w.document.querySelector('[data-close="confirmationDialog"]').click();
      console.log(
        "Evidence links, pending-only recheck and revision focus passed for " + (owner?"in-charge":"teacher"),
      );
      rows[0].status=rows[0].displayStatus="completed";
      rows[0].report={...structuredClone(report),rubricVersion:"visual-teacher-v9",provisional:true,aiTotal:null,aiSubtotal:0,questions:[{...report.questions[0],aiMarks:null,verificationIssue:"unclear_image",neededEvidence:"Verify the faint final line"}]};
      $("refreshBtn").click();
      await wait(()=>w.document.querySelector('[data-action="recheck-pending"][data-id="script_1"]'));
      w.document.querySelector('[data-action="recheck-pending"][data-id="script_1"]').click();
      await wait(()=>$("modelDialog").open);
      assert(!$("reviewScopeNote").hidden);
      assert($("reviewScopeNote").textContent.includes("Other confirmed marks will be retained"));
      $("startReviewBtn").click();
      await wait(()=>pendingOnlyRequests===1&&$("confirmationDialog").open);
      assert.equal(rows[0].status,"queued");
      assert(!w.document.querySelector('[data-action="recheck-pending"]'));
      w.document.querySelector('[data-close="confirmationDialog"]').click();
      rows[0].status=rows[0].displayStatus="reviewing";
      rows[0].reviewLastContactAt=Date.now();
      rows[0].reviewLeaseExpired=false;
      $("refreshBtn").click();
      await wait(()=>$("queue").textContent.includes("Review computer last contact"));
      assert(!w.document.querySelector('[data-action="recover"]'),"An active review has no restart control");
      rows[0].displayStatus="failed";rows[0].reviewLeaseExpired=true;rows[0].reviewLastContactAt=Date.now()-700000;
      $("refreshBtn").click();
      await wait(()=>w.document.querySelector('[data-action="recover"][data-id="script_1"]'));
      assert($("stats").textContent.includes("Interrupted: 1"));
      assert($("queue").textContent.includes("using the saved answer pages"));
      const recoveryPages=structuredClone(rows[0].pages),recoveryRevision=rows[0].revision,uploadsBefore=appendRequests;
      const recoveryButton=w.document.querySelector('[data-action="recover"][data-id="script_1"]');
      recoveryButton.click();recoveryButton.click();
      await wait(()=>$("confirmationDialog").open&&recoveryRequests===1);
      assert.equal(rows[0].revision,recoveryRevision);assert.deepEqual(rows[0].pages,recoveryPages);
      assert.equal(appendRequests,uploadsBefore);assert.equal(rows[0].status,"queued");
      assert(!w.document.querySelector('[data-action="recover"]'));
      w.document.querySelector('[data-close="confirmationDialog"]').click();
      console.log(
        (owner ? "Academic In-charge" : "Teacher") +
          ": saved class/section, roles, photo ordering, rotation, safe context cancellation, submission, PDF handoff and combined report passed",
      );
      dom.window.close();
    }
  },
);
