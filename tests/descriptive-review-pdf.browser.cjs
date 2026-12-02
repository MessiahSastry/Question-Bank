// Runs the actual download path in Chromium; no school sign-in or private scripts.
const fs = require("node:fs"), path = require("node:path"), assert = require("node:assert/strict");
const { chromium } = require("playwright");
const repo = path.join(__dirname, ".."), out = path.join(repo, "test-output", "review-pdf");
const script = fs.readFileSync(path.join(repo, "descriptive-review.js"), "utf8");
const html = fs.readFileSync(path.join(repo, "descriptive-review.html"), "utf8");
const css = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(m => m[1]).join("\n");
const formatting = script.slice(script.indexOf("  function aiNarrative("), script.indexOf("  function showReport("));
const downloading = script.slice(script.indexOf("  function individualReviewFilename("), script.indexOf("  async function start()"));
const context = { year: "2026-27", className: "10th Class", sectionName: "A Section", examName: "Summative Assessment 1", subject: "Physical Science", paperSet: "1", studentName: "Sample Student", roll: "1" };
const short = { number: "1", maxMarks: 1, aiMarks: 1, counted: true, pages: [1], topic: "Acidic, basic and neutral salt solutions", creditSummary: "You correctly chose Group B.", reason: "Correct answer.", evidence: "Group B" };
const long = { ...short, number: "2", maxMarks: 4, aiMarks: 3, topic: "Pickle storage and reactive metal vessels", creditSummary: "You identified the need for safe food storage.", deductionReason: "An airtight container can still be made of copper; you did not recommend a non-reactive material.", correctAnswer: "Store the pickle in a clean glass jar instead of a bare copper vessel. Acid in the pickle can react with copper and contaminate the food. ".repeat(22), correctionType: "complete_answer", correctionVerified: true, nextStep: "When a question names a metal vessel, check whether the food can react with that metal.", referenceSources: [{ title: "Official textbook reference", url: "https://ncert.nic.in/textbook/pdf/jesc102.pdf", pages: [3], basis: "online_reference_search" }] };
const questions = [short, long, ...Array.from({ length: 8 }, (_, i) => ({ ...short, number: String(i + 3) })), { ...long, number: "11", topic: "Mathematical working", correctAnswer: "Part (i): k = ±√24\nPart (ii): k = 6 only.\nCheck: k ≠ 0 because the equation must remain quadratic.\n".repeat(15), correctionType: "corrected_work" }, { ...short, number: "12", topic: "Language feedback", creditSummary: "सही विचार को स्वीकार किया गया है।\nసరైన భావాన్ని మీ మాటల్లో వివరించారు." }];
const report = { questions, aiTotal: 16, aiSubtotal: 16, maxTotal: 18, summary: "Sample report for a PDF layout regression check.", strengths: ["You identify the correct scientific ideas."], improvements: ["Check the missing condition before finalising an answer."], paperReview: [] };
const record = { id: "layout-example", revision: 1, paperRevision: 1, reviewedAt: Date.now(), context, report };

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({ executablePath: process.env.CAMPUS_PDF_CHROME || undefined, headless: true, args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 1200 }, acceptDownloads: true });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.setContent('<!doctype html><html><head><meta charset="utf-8"><style>' + css + '</style></head><body><dialog id="reportDialog" open><div id="reportContent" class="pdf-root"></div></dialog><button id="downloadPdfBtn">Download</button></body></html>');
    await page.addScriptTag({ url: "https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js" });
    await page.addScriptTag({ path: path.join(repo, "vendor/jspdf.umd.min.js") });
    await page.addScriptTag({ path: path.join(repo, "descriptive-review/pdf-export.js") });
    await page.evaluate(data => {
      window.S = { currentReport: data };
      window.$ = id => document.getElementById(id);
      window.esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
      window.reviewText = value => String(value ?? "");
      window.setLabel = c => "Set " + c.paperSet;
      window.date = () => "2 Dec 2026";
      const download = window.CampusReviewPdf.download;
      window.CampusReviewPdf.download = async (...args) => (window.exportResult = await download(...args));
      const toDataURL = HTMLCanvasElement.prototype.toDataURL;
      window.pageImages = [];
      HTMLCanvasElement.prototype.toDataURL = function (...args) {
        const value = toDataURL.apply(this, args);
        if (args[0] === "image/jpeg" && args[1] === 0.98) window.pageImages.push(value);
        return value;
      };
    }, record);
    await page.addScriptTag({ content: formatting + downloading + ';document.getElementById("reportContent").innerHTML=reportMarkup(S.currentReport,S.currentReport.report);window.runExport=downloadPdf;' });
    for (const combined of [false, true]) {
      if (combined) await page.evaluate(() => {
        const first = document.getElementById("reportContent").innerHTML;
        document.getElementById("reportContent").innerHTML = first + '<section data-pdf-new-page style="break-before:page">' + first + '</section>';
        S.currentReport = { context: { examName: "Combined_Review", className: "2026-27" } };
        window.pageImages = [];
      });
      const kind = combined ? "combined" : "individual";
      const downloadEvent = page.waitForEvent("download", { timeout: 90000 });
      await page.evaluate(() => window.runExport());
      const downloaded = await downloadEvent;
      const pdfPath = path.join(out, kind + ".pdf");
      await downloaded.saveAs(pdfPath);
      if (!combined) assert.equal(downloaded.suggestedFilename(), "SA1_10th_Sample_Student_Review.pdf");
      const { result, images } = await page.evaluate(() => ({ result: window.exportResult, images: window.pageImages }));
      assert(result.pages.length >= 3);
      assert.equal(result.pages[0].start, 0);
      assert.equal(result.pages.at(-1).end, result.height);
      assert.equal(images.length, result.pages.length);
      for (let i = 0; i < result.pages.length; i++) {
        const segment = result.pages[i];
        if (i) assert.equal(segment.start, result.pages[i - 1].end);
        assert(segment.end - segment.start <= result.capacity);
        assert(!result.protectedRanges.some(line => line.start < segment.end && line.end > segment.end), "A rendered heading or text line crosses a PDF boundary");
        fs.writeFileSync(path.join(out, kind + "-page-" + (i + 1) + ".jpg"), Buffer.from(images[i].split(",")[1], "base64"));
      }
      assert(fs.statSync(pdfPath).size > 10000);
      assert.equal(await page.locator(".html2pdf__overlay").count(), 0);
      assert.equal(await page.locator(".pdf-export").count(), 0);
      assert.equal(await page.locator("#reportDialog[open]").count(), 1, "Export preserves the open report");
      fs.writeFileSync(path.join(out, kind + "-layout.json"), JSON.stringify(result, null, 2));
      console.log(kind + ": " + result.pages.length + " PDF pages; all rendered text lines and headings stay intact.");
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
