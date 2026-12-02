# Campus Connect: AI Descriptive Review

Entry point: **Campus Connect → Class → Section → Section Tools → AI Descriptive Review**, immediately below OMR Scanner.

## Teacher workflow

The selected year, class and section are carried forward. Choose an existing school exam, its subject, and a student by name/roll. Add JPEG, PNG or WebP answer-page photos, preview/reorder/rotate them, and choose **Send for Review**. In **My submissions**, the teacher can then tap **Review and Analyse** from a mobile or computer to start their own paper without an Academic In-charge approval step. A matching question-paper PDF and a running paired review computer are required. The page preserves the exam and subject for the next student.

The Academic In-charge sets the school’s default model using the account-specific list published by the connected review computer. Teachers confirm and start reviews without a per-script model selector. The configured model is recorded on the job, used throughout its stages and verified when the result is accepted. Unavailable models are not replaced silently.

Teachers see only their own submissions and completed reports. Replacements require explicit confirmation and the current revision; earlier scripts and reports remain available in Previous Versions. A script being reviewed cannot be replaced. Student identity includes year, class, section, exam, subject and student ID, so English 1/2 and Maths 1/2 remain distinct.

After a review is completed, **Review and Analyse Again** lets the submission’s teacher or the Academic In-charge queue a fresh review using the same uploaded pages and the current matching question-paper PDF. The server archives the completed report and starts a new version in one transaction. Repeated taps cannot queue duplicate runs, and an interrupted new review cannot remove the earlier report. **Previous Versions → View / Download Review PDF** opens an archived report with its original model, paper version and review date. Re-review uses the connected ChatGPT allowance again; an existing review worker does not need reinstalling or reconnecting.

For a current `visual-teacher-v9` report with unresolved counted questions, **Recheck Pending Questions** checks only those answers, their full choice groups and any conflicting answer assignments discovered during matching. Confirmed marks elsewhere are retained. The server requires an updated v9 worker, the same model, exact paper revision, unchanged saved images and complete question coverage. It rejects a result that omits the pending scope or changes confirmed scores outside the reviewed scope. Use a full review if the paper or settings changed. Added images require reviewing the combined script in full.

Question-wise **View answer** buttons open the original supporting photos from the report’s exact answer-script revision, including historical reports after photos have been replaced. Downloads remain authenticated and ownership-checked. Source-image controls are omitted from exported and combined PDFs. Pending rows state the particular unresolved evidence or interrupted check. **Revision focus** groups current assessed answers by concept/skill, class, subject and exam; unscored answers and pending checks are excluded.

For missing pages, choose **Add Pages** on the existing submission. Select or photograph only the missing pages, preview/reorder/rotate the additions, and choose **Save Added Pages**. The server appends them to the existing images, preserves the previous script/report in **Previous Versions**, and returns the updated script to **Pending Review**. Choose **Review and Analyse** to assess all saved pages together. The student, uploader and paper set are retained. Both the teacher who submitted the script and the Academic In-charge can add pages. The combined script remains limited to 30 pages and 28 MB; queued or running reviews must finish before pages can be added. Concurrent saves are checked against the script revision, and rejected new uploads are cleaned up.

## Academic In-charge

Only the authenticated Firebase account `messiah.sastry@stpatricksschool.com` can see all submissions, pair/revoke a review computer, manage shared question-paper PDFs, start/retry any teacher’s reviews, or request clearer images. Teachers may upload section-specific papers and start/retry their own submissions; the server checks ownership again inside the queue transaction. Other accounts that are administrators elsewhere in Campus Connect do not inherit the Academic In-charge permissions.

Upload a PDF for the selected section, or explicitly share it across sections of the same class/exam/subject. A section-specific PDF takes precedence over a shared PDF. Replacing the paper creates a new version and resets its generated criteria; completed reports retain their original paper-version reference.

Only the latest matching PDF can be accepted for a review. Queued jobs resolve the current paper when claimed, and result acceptance checks the effective paper inside the same database transaction as saving the report. If a PDF changes during a review, stale files/criteria/results are rejected and the existing worker requeues the job with the latest paper. A section-specific upload also supersedes a shared paper for that section; changing a shared fallback does not override a section’s own PDF. Completed reports that used a superseded PDF show **Question Paper Updated** and require **Review and Analyse Again**. They remain downloadable as clearly labelled historical reports and are excluded from current completed counts and combined current-report PDFs.

Statuses: Awaiting Question Paper, Pending Review, Question Paper Updated, Queued for Review, Reviewing, Clearer Images Required, Completed, Review Interrupted. Status and mark totals are derived from persisted records, not optimistic UI counters.

A running review shows its review-computer last-contact time. This records connection activity; marking progress is available on the laptop at `http://127.0.0.1:14551`. Stopping or updating the program can leave a run claimed until its ten-minute lease expires. Expired or missing leases display **Review Interrupted**, with **Restart Interrupted Review** for the uploader or Academic In-charge. Restarting queues the existing saved pages without changing the script revision or requiring another upload. Active runs and completed reports cannot be restarted through this action. The transaction invalidates the earlier claim, so late heartbeats or results cannot overwrite the restarted run. Automatic worker polling also reclaims expired and legacy missing-lease jobs. These recovery controls work with existing workers; no worker update is required for them.

## Backend deployment

The new HTML/JS is hosted with the existing GitHub Pages site. The authenticated submission service is an isolated Firebase HTTP function in the existing school project, at:

`https://asia-south1-stpatricks-questionbank.cloudfunctions.net/descriptiveReviewApi/api/v1/descriptive-reviews`

The GitHub workflow `firebase-functions-descriptive-review.yml` reuses the existing Firebase deployment identity and deploys only the `descriptive-review` codebase using its separate Firebase configuration. It does not deploy/delete Zoom functions, default functions, Hosting or Firebase client rules. The function uses application-default service credentials. Its encryption key is injected as a private runtime environment variable by the deployment workflow; no project API or IAM permissions are changed. The key is not included in GitHub or browser code.

The old Render service was suspended when this feature was published, so it is not used by the page or review computer. The root Express router remains available as an optional alternative deployment. It does not require an OpenAI API key.

A request to `/session` without a school bearer token must return **401**, which confirms the Firebase route is deployed. Signed-in school accounts are still required for every teacher or in-charge request.

The bucket is `stpatricks-questionbank.firebasestorage.app`. Metadata is in `campusDescriptiveReviewsV1`; media uses `descriptive-review/v1/`. Records and media are AES-256-GCM encrypted with storage identity as authenticated data. Media never receives a public Firebase download token. Downloads go through the authenticated server, even if existing general Firebase client rules are permissive. Do not add broad public rules for this feature. Image uploads are limited to 28 MB per submission to fit the function request limit; each PDF is limited to 20 MB.

By default the workflow derives a stable, purpose-specific key from the existing private Firebase deployment credential without copying that credential into the function. For long-term key rotation independence, a project owner can configure the GitHub Actions secret `CAMPUS_DESCRIPTIVE_REVIEW_KEY` (64 hexadecimal characters). Set it before first use, or preserve the exact current key when migrating. **Changing the deployment private key or the override without preserving the encryption key makes existing encrypted records unreadable.** The generated `.env.stpatricks-questionbank` file is private to deployment and is ignored by git; never print or commit it.

Cloud hosting, storage and invocation charges follow the existing Firebase project’s billing. There is no paid OpenAI API-key fallback.

## ChatGPT Plus connection

The site does not call a paid OpenAI API key for descriptive reviews. A locally hosted, open-source companion runs on the Academic In-charge’s computer. It uses the official Sign in with ChatGPT plan-authorisation flow and public Responses endpoint. See [review computer setup](../descriptive-review-worker/README.md).

This connection requires the account holder to sign in and approve plan usage. Its availability and limits depend on the account and OpenAI’s supported-client eligibility. That live authorisation cannot be completed by a GitHub commit. There is no browser scraping, ChatGPT password collection, shared browser session, or automatic paid-API fallback. A disconnected/ineligible/limited account leaves the submission pending or interrupted and produces no fabricated marks.

Only jobs explicitly started through **Review and Analyse** by the submission’s teacher or the Academic In-charge are offered to the paired computer. Uploads alone do not spend plan usage. All queued reviews use the connected Academic In-charge’s authorised ChatGPT allowance, and the requesting school account is recorded for each review. A worker credential is limited to queued-job input, heartbeat, criteria and result endpoints; it cannot upload or replace question papers. It expires after 30 days and can be revoked from the in-charge page. OAuth credentials stay in owner-only local storage and are never sent to teachers or the school backend.

## Marking and PDF reports

The worker renders every question-paper page as an image and reads student answer images directly, ignoring teacher annotations and awarded marks. No OCR or intermediate transcription is used for marking. Methodology `visual-teacher-v9` refreshes criteria from older versions. It matches answers to the question by their actual content and assesses correctness, relevance, reasoning and subject understanding. Correct explanations in a student's own words, equivalent answers and alternative methods receive appropriate credit; textbook wording is required only when the question actually demands it or precision is necessary. Partial credit follows the correct concepts, steps and subparts demonstrated. The absence of a textbook copy or answer key alone does not block marking. Genuinely uncertain facts or missing/unreadable evidence remain identified rather than invented. Reports show review marks only: teacher scores, comparisons and correction-review sections are omitted from individual, historical and combined reports. Existing stored teacher fields are retained for backward compatibility but are not displayed. No separate teacher approval/import stage is used.

Uncertain mappings get a separate location check over every original question-paper and answer image. Reassignment conflicts are verified as linked units so the same response is not credited twice. Unresolved subject criteria are checked after locating the answer, using the original question and the student's claims only as hypotheses to test independently. Automatic check failures, uncertain subject facts, unclear images, possible missing continuations and choice problems have separate pending reasons.

Blocked subject facts trigger automatic online reference search against official educational sources. Teachers do not download books or paste links. Search inputs contain the question and academic context, excluding student identity, answer photos and marks. The worker accepts a source only if its URL is present in the completed search-tool results and independently confirms that it addresses the exact question. Successful references are cached locally and attached to the repaired criteria; report links allow optional source inspection. Search availability depends on the connected model/account policy. Failures leave unresolved evidence explicit and preserve other marks. A narrowly matched, independently verified SCERT note also resolves the symbolic gift in the Class 10 Hindi Raju story when fresh search is unavailable, with its saved-source status identified accurately.

The server checks coverage of all rubric questions, question maximums, internal choices and supporting page numbers. It recomputes all totals. Unscoreable answers remain null and yield a provisional subtotal. Stored school/OMR/descriptive marks are never overwritten.

Only terminal `response.completed` streams and validated results can create a Completed record. Interrupted, refused, malformed, out-of-range or incomplete results produce no completed report. Retries use leases and version checks so duplicate jobs and replacements cannot overwrite a newer script.

The page generates individual PDFs and a combined compilation of the currently filtered completed reviews using html2pdf.js. Unicode text is rendered by the browser. Combined PDFs contain the individual reviews and a comparison table; they do not invent a class-wide academic conclusion.

Question-wise feedback is laid out as full-width student-facing blocks instead of a narrow explanation column. Each assessed deduction can show what the student did correctly, why the displayed marks were lost, a verified complete short answer/corrected work/improved writing excerpt, and one reminder. The lost-mark amount is calculated from the stored score and maximum. Full-credit answers remain concise. Pending and uncounted answers never display a correction as final. Earlier reports keep their original notes without generating missing answers; a new review is required for newly structured feedback. Student identity, grades, choices, original-photo access, source links, historical versions and the short download filename remain intact.

PDF export renders an independent A4-width copy outside the report dialog, waits for fonts, and closes dialogs only inside html2canvas’s cloned document. This prevents modal/scroll offsets from creating a blank first page and preserves the on-screen report. The exporter measures the browser's actual text-line rectangles and heading openings before rendering. It then slices the canvas at safe positions between lines, rather than cutting it at fixed heights or moving an entire question to the next page. A question heading, the feedback label and the first actual answer line remain together; longer explanations can continue on the next page. Every source pixel is used exactly once. Source links are mapped to their new PDF page positions. Standard A4 margins and deliberate separation between students in combined reports remain. This layout change also applies when downloading an existing saved review; it does not require re-marking or a worker update. Temporary export containers are removed after success or failure.

The browser regression check in `tests/descriptive-review-pdf.browser.cjs` exercises the same formatter and download handler with synthetic individual and combined reports. CI saves the actual PDFs, their page images and measured boundary diagnostics as `descriptive-review-pdf-layout`. It requires every rendered line and heading opening to remain intact, complete contiguous source coverage, normal A4 capacity, the original short filename and export cleanup. The ordinary test suite also checks the pure page planner at many line positions.

Answer length does not carry a mark penalty. Printed or suggested word, sentence, line and page limits guide presentation; a complete correct answer receives its deserved content marks even when longer. Extra correct detail and repetition do not trigger automatic half-mark deductions or score caps. Actual errors and missing required content are assessed separately. Existing reports require a fresh review to reflect the current methodology.

## Updating an existing Windows review computer

Stop its running review program with **Ctrl+C** after the current review finishes. Save **update-review-worker.cmd** in the existing **Question-Bank-main** folder and run it. It downloads and syntax-checks the two updated worker files before replacing them, then restarts the program. The protected settings file is outside this folder, so the saved ChatGPT sign-in and school pairing remain intact. The updater stops if the old local review program is still running. Model lists refresh while idle and before each job; account credentials are never published with them.

## Validation

```sh
npm install
npm --prefix descriptive-review-worker install
npm run test:descriptive
npm --prefix descriptive-review-worker run check
```

Tests cover authentication/role enforcement, encrypted at-rest data, subject/student identity, exam override precedence, duplicate replacement races and history, the queued-job lifecycle, no-worker behaviour, internal choices, provisional totals, OAuth signature/nonce/audience/scope checks, interrupted SSE streams, independent answer location, chained reassignment conflicts, specific pending reasons, retained-score protection and exact-version source images. Mocked model responses verify software behaviour; they do not establish real handwriting recognition or academic marking accuracy.

The DOM interface checks exercise both roles, page ordering/rotation, preserving student selection when a context change is cancelled, submission, report markup, safe source links and the PDF-library handoff. Reference-search tests check the Responses request, completed-search provenance, context-specific cache reuse, rejected invented URLs/pages, restriction handling and independent regrading without forcing full credit. Actual browser PDF rendering, live account search eligibility and real-script academic accuracy are not covered by these mocked checks.
