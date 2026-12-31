"use strict";
// Real Chromium checks with school authentication/API fixtures; no live papers are changed.
const assert = require("node:assert/strict"), fs = require("node:fs"), http = require("node:http"), path = require("node:path"), os = require("node:os");
const { chromium } = require("playwright");
const root = path.resolve(__dirname, ".."), ADMIN = "messiah.sastry@stpatricksschool.com";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC", "base64");
const paper = { id: "qp_fixture", context: { year: "2026-27", classId: "c6", className: "6th Class", sectionId: "a", sectionName: "A", examId: "fa3", examName: "FA3", subject: "Biology" }, maxMarks: 20, pageCount: 4, totalBytes: PNG.length*4, revision: 1, teacherName: "Teacher One", createdAt: 1234 };
async function main() {
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, "http://local").pathname;
    const filename = path.resolve(root, "." + pathname);
    if (!filename.startsWith(root + path.sep) || !fs.existsSync(filename)) { res.writeHead(404); return res.end("Not found"); }
    res.setHeader("Content-Type", ({ ".html": "text/html", ".js": "application/javascript", ".css": "text/css" })[path.extname(filename)] || "application/octet-stream");
    res.end(fs.readFileSync(filename));
  });
  server.listen(0, "127.0.0.1"); await new Promise(resolve => server.once("listening", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  const browser = await chromium.launch({ executablePath: process.env.CAMPUS_PAPER_CHROME || chromium.executablePath(), headless: true, args: ["--no-sandbox"] }).catch(async error => { await new Promise(resolve => server.close(resolve)); throw error; });
  try {
    async function session(email, mobile = false) {
      const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 980 }, acceptDownloads: true });
      const page = await context.newPage(), errors = [], calls = [], submittedContexts = [], records = new Map(email===ADMIN ? [[paper.id,structuredClone(paper)]] : []);
      page.on("pageerror", error => errors.push(error.message));
      await page.addInitScript(() => { localStorage.setItem("sp_selectedYear", "2026-27"); localStorage.setItem("sp_selectedClassId", "c6"); localStorage.setItem("sp_selectedSectionId", "a"); window.open = url => { window.__opened = url; return null; }; });
      // This suite tests upload/builder behaviour after the separate screen-lock gate.
      await page.route("**/question-bank-screen-lock.js*", route => route.fulfill({
        contentType: "application/javascript",
        body: "window.QBScreenLock = { ensure: async () => true, clear() {} };"
      }));
      await page.route("https://www.gstatic.com/firebasejs/**", route => {
        const source = 'window.firebase = {initializeApp(){},auth:()=>({onAuthStateChanged(fn){setTimeout(()=>fn({uid:"fixture",email:' + JSON.stringify(email) + ',getIdToken:async()=>"fixture-token"}),0)}}),firestore:()=>({collection(){return this},where(){return this},get:async()=>({forEach(){}})})};';
        return route.fulfill({ contentType: "application/javascript", body: source });
      });
      await page.route("https://cdnjs.cloudflare.com/**", route => route.fulfill({ contentType: route.request().url().endsWith(".css") ? "text/css" : "application/javascript", body: "" }));
      await page.route("https://unpkg.com/**", route => route.fulfill({ contentType: "application/javascript", body: "" }));
      await page.route("**/descriptiveReviewApi/api/v1/question-paper-uploads/**", async route => {
        const request = route.request(), url = new URL(request.url()); calls.push(request.method() + " " + url.pathname);
        const headers = { "access-control-allow-origin": base, "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "GET, POST, OPTIONS" };
        if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
        const item = /\/submissions\/([^/]+)(?:\/pages(?:\/(\d+))?)?$/.exec(url.pathname), saved = item && records.get(item[1]);
        if (/\/pages\/\d+$/.test(url.pathname)) return route.fulfill({ contentType: "image/png", body: PNG, headers });
        let result;
        if (request.method() === "POST" && url.pathname.endsWith('/submissions')) {
          const data = request.postDataBuffer().toString(), match = data.match(/name="context"\r\n\r\n([^\r\n]+)/);
          submittedContexts.push(JSON.parse(match[1]));
          const c=submittedContexts.at(-1), count=(data.match(/name="pages"; filename=/g)||[]).length;
          const record={id:'qp_saved',context:{...c,className:'6th Class',sectionName:'A',examName:'FA3'},maxMarks:c.maxMarks,pageCount:count,totalBytes:count*PNG.length,revision:1,teacherName:'Teacher One',createdAt:1234};
          records.set(record.id,record); result={...record,saved:true};
        }
        else if (request.method()==='POST' && item && url.pathname.endsWith('/pages')) {
          const count=(request.postDataBuffer().toString().match(/name="pages"; filename=/g)||[]).length;
          saved.pageCount+=count; saved.totalBytes+=count*PNG.length; saved.revision++; result={...saved,saved:true};
        }
        else if (request.method()==='DELETE' && item) {
          const body=JSON.parse(request.postData()), whole=!url.pathname.endsWith('/pages');
          const remaining=whole?0:saved.pageCount-body.pages.length; saved.pageCount=remaining; saved.totalBytes=remaining*PNG.length; saved.revision++;
          if(!remaining) records.delete(saved.id); result={...saved,deleted:!remaining,saved:true};
        }
        else if (url.pathname.endsWith('/capabilities')) result={maxMarks:true,manageOwnUploads:true};
        else if (url.pathname.endsWith("/my-submissions") || url.pathname.endsWith("/submissions")) result = { submissions: [...records.values()] };
        else if (item && saved) result = saved;
        else if (!url.searchParams.get("year")) result = { years: [{ id: "2026-27", name: "2026-27" }] };
        else result = { year: "2026-27", classId: "c6", className: "6th Class", classes: Array.from({length:8},(_,i)=>({id:'c'+(i+3),name:(i+3)+'th Class'})), sections: [{ id: "a", name: "A" }], exams: [{ id: "fa3", name: "FA3", subjects: ["Biology", "English 1", "English 2"] }] };
        return route.fulfill({ contentType: "application/json", headers, body: JSON.stringify(result) });
      });
      return { context, page, errors, calls, submittedContexts };
    }
    const teacher = await session("teacher@stpatricksschool.com", true);
    await teacher.page.goto(base + "/question-paper-uploads.html?year=2026-27&classId=c6&sectionId=a");
    await teacher.page.locator('#qp-exam option[value="fa3"]').waitFor({ state: "attached" });
    assert.equal(await teacher.page.locator('.qp-header .school-title').innerText(),"St. Patrick's School");
    assert.equal(await teacher.page.locator('.qp-header .school-subtitle').innerText(),'IIT & NEET FOUNDATION');
    assert.equal(await teacher.page.locator('#qp-academic-year').innerText(),'2026-27');
    assert.equal(await teacher.page.locator('#qp-section').count(),0);
    assert.equal(await teacher.page.locator('#qp-account').count(),0);
    assert.equal(await teacher.page.locator('#qp-admin').count(),0);
    assert.doesNotMatch(await teacher.page.locator('body').innerText(),/Messiah|admin|submitted question papers|visible only|JPEG|24 MB/i);
    // Open the app's own menu, search it and choose using its visible options.
    const classChoice = teacher.page.getByRole('combobox',{name:'Class',exact:true});
    await classChoice.click();
    await teacher.page.getByRole('combobox',{name:'Search class',exact:true}).fill('6th');
    await teacher.page.getByRole('option',{name:'6th Class',exact:true}).click();
    assert.equal(await classChoice.getAttribute('aria-expanded'),'false');
    await teacher.page.getByRole('combobox',{name:'Exam Name',exact:true}).click();
    const menuBounds = await teacher.page.locator('.qp-select-popover').boundingBox();
    assert.ok(menuBounds.x >= 0 && menuBounds.x + menuBounds.width <= 390);
    await teacher.page.getByRole('option',{name:'FA3',exact:true}).click();
    const subjectChoice = teacher.page.getByRole('combobox',{name:'Subject',exact:true});
    await subjectChoice.press('ArrowDown'); await subjectChoice.press('End'); await subjectChoice.press('Enter');
    assert.equal(await teacher.page.locator('#qp-subject').inputValue(),'English 2');
    await subjectChoice.click(); await subjectChoice.press('Escape');
    assert.equal(await subjectChoice.getAttribute('aria-expanded'),'false');
    await subjectChoice.click(); await teacher.page.getByRole('option',{name:'Biology',exact:true}).click();
    assert.equal(await teacher.page.locator('#qp-subject').getAttribute('aria-hidden'),'true');
    assert.equal(await teacher.page.locator("#qp-camera-input").getAttribute("capture"), "environment");
    await teacher.page.setInputFiles("#qp-files", [{ name: "page1.png", mimeType: "image/png", buffer: PNG }, { name: "page2.png", mimeType: "image/png", buffer: PNG }]);
    await teacher.page.waitForFunction(() => document.querySelectorAll(".qp-page-tile").length === 2);
    await teacher.page.locator('.qp-page-tile').first().getByRole('button', {name:'Rotate',exact:true}).click();
    await teacher.page.waitForFunction(() => !document.getElementById('qp-submit').disabled);
    await teacher.page.locator('.qp-page-tile [data-action="down"]').first().click();
    assert.equal(await teacher.page.locator("#qp-admin").isVisible(), false);
    assert.ok(!teacher.calls.some(call => call.includes("/submissions") && call.startsWith("GET")));
    assert.equal(await teacher.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await teacher.page.getByRole("button", { name: "Save Question Paper", exact: true }).click();
    assert.equal(teacher.submittedContexts.length,0);
    assert.equal(await teacher.page.locator('#qp-max-marks').evaluate(field => field.validity.valueMissing),true);
    await teacher.page.getByLabel('Max Marks',{exact:true}).fill('20');
    await teacher.page.getByRole("button", { name: "Save Question Paper", exact: true }).click();
    await teacher.page.waitForFunction(() => document.getElementById("qp-message").textContent.includes("Saved 2"));
    assert.equal(teacher.submittedContexts.length,1); assert.equal(teacher.submittedContexts[0].maxMarks,20);
    assert.equal(await teacher.page.locator('#qp-message').innerText(),'Saved 2 question-paper image(s).');
    assert.doesNotMatch(await teacher.page.locator('body').innerText(),/Messiah|admin|submitted question papers/i);
    assert.equal(await teacher.page.locator('.qp-page-tile').count(), 0); assert.deepEqual(teacher.errors, []);
    await teacher.page.getByRole('heading',{name:'My Uploads',exact:true}).waitFor();
    // Viewing saved pages is read-only and uses the authenticated, revision-pinned image route.
    assert.equal(await teacher.page.locator('#qp-my-submissions [data-action="download"]').count(),0);
    assert.equal(await teacher.page.getByRole('link',{name:'Use in Foundation Exam Builder'}).count(),0);
    const beforePreview = teacher.calls.length;
    await teacher.page.getByRole('button',{name:'View',exact:true}).click();
    await teacher.page.waitForFunction(()=>document.querySelectorAll('.qp-preview-images img').length===2);
    assert.equal(await teacher.page.locator('.qp-preview-dialog h2').innerText(),'Biology — 2 images');
    assert.deepEqual(await teacher.page.locator('.qp-preview-images figcaption').allTextContents(),['Image 1','Image 2']);
    await teacher.page.locator('.qp-preview-dialog').getByRole('button',{name:'Close',exact:true}).click();
    await teacher.page.locator('.qp-preview-dialog').waitFor({state:'detached'});
    assert.ok(teacher.calls.slice(beforePreview).filter(call=>call.startsWith('GET ')&&call.includes('/submissions/qp_saved/pages/')).length===2);
    assert.ok(!teacher.calls.slice(beforePreview).some(call=>/^(POST|DELETE|PATCH) /.test(call)));
    await teacher.page.locator('#qp-my-submissions [data-action="add"]').click();
    await teacher.page.waitForFunction(()=>!document.getElementById('qp-add-choose').disabled);
    await teacher.page.setInputFiles('#qp-add-files',{name:'missing.png',mimeType:'image/png',buffer:PNG});
    await teacher.page.waitForFunction(()=>!document.getElementById('qp-save-added').disabled);
    await teacher.page.locator('#qp-save-added').click();
    await teacher.page.waitForFunction(()=>document.getElementById('qp-my-submissions').textContent.includes('3 images'));
    assert.equal(teacher.calls.filter(call=>call.startsWith('POST ')&&call.endsWith('/qp_saved/pages')).length,1);
    await teacher.page.locator('#qp-my-submissions [data-action="delete"]').click();
    await teacher.page.waitForFunction(()=>document.querySelectorAll('#qp-saved-pages input[type=checkbox]').length===3 && !document.getElementById('qp-delete-paper').disabled);
    await teacher.page.locator('#qp-saved-pages input[type=checkbox]').first().check();
    const deletes=()=>teacher.calls.filter(call=>call.startsWith('DELETE ')).length;
    // Cancel at either warning must leave the saved paper untouched.
    await teacher.page.locator('#qp-delete-selected').click(); await teacher.page.locator('#qp-delete-cancel').click(); assert.equal(deletes(),0);
    await teacher.page.locator('#qp-delete-selected').click(); await teacher.page.locator('#qp-delete-confirm').click();
    assert.equal(await teacher.page.locator('#qp-delete-title').innerText(),'Confirm Deletion'); assert.equal(deletes(),0);
    await teacher.page.locator('#qp-delete-cancel').click(); assert.equal(deletes(),0);
    await teacher.page.locator('#qp-delete-selected').click(); await teacher.page.locator('#qp-delete-confirm').click(); assert.equal(deletes(),0);
    await teacher.page.locator('#qp-delete-confirm').click();
    await teacher.page.waitForFunction(()=>document.querySelectorAll('#qp-saved-pages input[type=checkbox]').length===2 && !document.getElementById('qp-delete-paper').disabled);
    assert.equal(deletes(),1);
    await teacher.page.locator('#qp-delete-paper').click(); await teacher.page.locator('#qp-delete-confirm').click(); assert.equal(deletes(),1);
    await teacher.page.locator('#qp-delete-confirm').click();
    await teacher.page.waitForFunction(()=>document.getElementById('qp-my-submissions').textContent==='No uploads yet.'); assert.equal(deletes(),2);
    assert.deepEqual(teacher.errors,[]);
    await teacher.page.goto(base + '/exam-builder.html');
    await teacher.page.waitForFunction(() => document.getElementById('exam-source-dropdown').children.length > 0);
    assert.ok(!(await teacher.page.locator('#exam-source-dropdown').textContent()).includes('Uploaded Paper Images'));
    await teacher.context.close();

    const admin = await session(ADMIN);
    await admin.page.goto(base + "/question-paper-uploads.html?year=2026-27&classId=c6&sectionId=a");
    await admin.page.getByRole('link', {name:'Use in Foundation Exam Builder'}).waitFor();
    assert.match(await admin.page.locator('#qp-submissions').innerText(),/Max Marks: 20/);
    assert.equal(await admin.page.getByRole('heading',{name:'Submitted Question Papers',exact:true}).count(),1);
    assert.doesNotMatch(await admin.page.locator('body').innerText(),/Only your admin account|Messiah Sastry|visible only/i);
    await admin.page.getByRole('button', {name:'View Images',exact:true}).click();
    await admin.page.waitForFunction(() => document.querySelectorAll('.qp-preview-images img').length === 4);
    await admin.page.getByRole('button', {name:'Close',exact:true}).click();
    await admin.page.getByRole('link', {name:'Use in Foundation Exam Builder'}).click();
    await admin.page.waitForFunction(() => document.querySelector('#qp-builder-papers')?.textContent.includes('4 images') && document.querySelector('.num-questions-input'));
    assert.equal(await admin.page.inputValue('#max-marks-input'),'20');
    assert.equal(await admin.page.locator('#exam-name-input').getAttribute('list'),null);
    await admin.page.getByRole('combobox',{name:'Exam Name',exact:true}).click();
    await admin.page.getByRole('option',{name:'FA3',exact:true}).click();
    await admin.page.getByRole('combobox',{name:'Biology',exact:true}).click();
    await admin.page.getByRole('option',{name:/Biology — 4 images · 20 marks/}).click();
    await admin.page.fill('.num-questions-input','4'); await admin.page.fill('.marks-per-question-input','1'); await admin.page.fill('#max-marks-input','4'); await admin.page.fill('.qp-source-numbers','1-4');
    await admin.page.getByRole('button', {name:'Prepare Dot Prompt',exact:true}).click();
    assert.ok((await admin.page.inputValue('#qp-builder-prompt')).includes('source question numbers: 1-4'));
    const downloadEvent = admin.page.waitForEvent('download');
    await admin.page.getByRole('button', {name:'Download Images + Prompt ZIP',exact:true}).click();
    const download = await downloadEvent, target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'qp-packet-')), 'packet.zip');
    await download.saveAs(target); const zip = fs.readFileSync(target);
    assert.equal(zip.readUInt32LE(0),0x04034b50); assert.ok(zip.includes(Buffer.from('page_004.png'))); assert.ok(zip.includes(Buffer.from('Prompt_for_Dot.txt'))); assert.ok(zip.includes(Buffer.from('Exam_Model.json')));
    await admin.page.fill('#global-paste-area','1. First question A) One B) Two C) Three D) Four\n2. Second question\n3. Third question\n4. Fourth question');
    await admin.page.getByRole('button', {name:'Build Exam Draft',exact:true}).click(); await admin.page.waitForURL('**/exam-review.html');
    const saved = await admin.page.evaluate(() => JSON.parse(sessionStorage.getItem('examPaper')));
    assert.equal(saved.subjects[0].sections[0].questions.length,4); assert.match(saved.subjects[0].sections[0].questions[0].text,/First question/);
    assert.deepEqual(saved.subjects[0].sections[0].questions[0].options,['One','Two','Three','Four']); assert.deepEqual(admin.errors,[]);
    await admin.context.close();
    console.log('Chromium passed: Max Marks save/prefill; own upload management; added images; selected-image and whole-paper deletion only after two confirmations; cancelling either warning prevents deletion; full mobile upload and builder flow.');
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });



