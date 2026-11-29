# Campus Connect: AI Descriptive Review

Entry point: **Campus Connect → Class → Section → Section Tools → AI Descriptive Review**, immediately below OMR Scanner.

## Teacher workflow

The selected year, class and section are carried forward. Choose an existing school exam, its subject, and a student by name/roll. Add JPEG, PNG or WebP answer-page photos, preview/reorder/rotate them, and choose **Send for Review**. The page preserves the exam and subject for the next student.

Teachers see only their own submissions and completed reports. Replacements require explicit confirmation and the current revision; earlier scripts and reports remain available in Previous Versions. A script being reviewed cannot be replaced. Student identity includes year, class, section, exam, subject and student ID, so English 1/2 and Maths 1/2 remain distinct.

## Academic In-charge

Only the authenticated Firebase account `messiah.sastry@stpatricksschool.com` can upload question-paper PDFs, see all submissions, pair/revoke a review computer, start/retry reviews, or request clearer images. The server checks this independently of the page controls. Other accounts that are administrators elsewhere in Campus Connect do not inherit this permission.

Upload a PDF for the selected section, or explicitly share it across sections of the same class/exam/subject. A section-specific PDF takes precedence over a shared PDF. Replacing the paper creates a new version and resets its generated criteria; completed reports retain their original paper-version reference.

Statuses: Awaiting Question Paper, Pending Review, Queued for Review, Reviewing, Clearer Images Required, Completed, Review Interrupted. Status and mark totals are derived from persisted records, not optimistic UI counters.

## Backend deployment

The new HTML/JS is hosted with the existing GitHub Pages site. The authenticated submission service is mounted in the existing Express server at:

`https://question-bank-lqsu.onrender.com/api/v1/descriptive-reviews`

Deploy the updated root `index.js`, `package.json`, and `descriptive-review/` files to the existing Render service; its ordinary dependency installation installs Multer 2.5.0. No Firebase rules or other application collections are changed. The existing Firebase Admin service account must retain Firestore and Storage access. A request to `/session` without a school bearer token must return **401**, which also confirms the route is deployed. The page reports a missing/unreachable service instead of claiming an upload succeeded.

The bucket is `stpatricks-questionbank.firebasestorage.app`. Metadata is in `campusDescriptiveReviewsV1`; media uses `descriptive-review/v1/`. Records and media are AES-256-GCM encrypted with storage identity as authenticated data. Media never receives a public Firebase download token. Downloads go through the authenticated server, even if existing general Firebase client rules are permissive. Do not add broad public rules for this feature.

Set a stable private `DESCRIPTIVE_REVIEW_ENCRYPTION_KEY` in Render for long-term installations. Without that variable, the existing Firebase service-account private key supplies the encryption secret, allowing initial deployment without another credential. **Preserve the same encryption secret when rotating the Firebase service-account key** or stored files cannot be decrypted. Never publish either value. The service's existing credentials are not copied into HTML.

## ChatGPT Plus connection

The site does not call a paid OpenAI API key for descriptive reviews. A locally hosted, open-source companion runs on the Academic In-charge’s computer. It uses the official Sign in with ChatGPT plan-authorisation flow and public Responses endpoint. See [review computer setup](../descriptive-review-worker/README.md).

This connection requires the account holder to sign in and approve plan usage. Its availability and limits depend on the account and OpenAI’s supported-client eligibility. That live authorisation cannot be completed by a GitHub commit. There is no browser scraping, ChatGPT password collection, shared browser session, or automatic paid-API fallback. A disconnected/ineligible/limited account leaves the submission pending or interrupted and produces no fabricated marks.

Only jobs explicitly started by the Academic In-charge are offered to the paired computer. Teacher uploads alone do not spend plan usage. A worker credential is limited to queued-job input, heartbeat, criteria and result endpoints; it cannot upload or replace question papers. It expires after 30 days and can be revoked from the in-charge page. OAuth credentials stay in owner-only local storage and are never sent to teachers or the school backend.

## Marking and PDF reports

The worker reads the question-paper PDF and creates one shared, explicitly AI-generated rubric per PDF version. It then extracts student work and teacher annotations separately, awards AI marks in a stage that excludes teacher-mark fields, and compares the two assessments afterward. No separate teacher approval/import stage is used.

The server checks coverage of all rubric questions, question maximums, internal choices and supporting page numbers. It recomputes all totals. Unscoreable answers remain null and yield a provisional subtotal. Stored school/OMR/descriptive marks are never overwritten.

Only terminal `response.completed` streams and validated results can create a Completed record. Interrupted, refused, malformed, out-of-range or incomplete results produce no completed report. Retries use leases and version checks so duplicate jobs and replacements cannot overwrite a newer script.

The page generates individual PDFs and a combined compilation of the currently filtered completed reviews using html2pdf.js. Unicode text is rendered by the browser. Combined PDFs contain the individual reviews and a comparison table; they do not invent a class-wide academic conclusion.

## Validation

```sh
npm install
npm --prefix descriptive-review-worker install
npm run test:descriptive
npm --prefix descriptive-review-worker run check
```

Tests cover authentication/role enforcement, encrypted at-rest data, subject/student identity, exam override precedence, duplicate replacement races and history, the queued-job lifecycle, no-worker behaviour, internal choices, provisional totals, OAuth signature/nonce/audience/scope checks, and interrupted SSE streams. Live school storage permissions, account eligibility and real handwriting/marking quality require a signed-in school trial.

The DOM interface checks exercise both roles, page ordering/rotation, preserving student selection when a context change is cancelled, submission, report markup and the PDF-library handoff. Actual browser PDF rendering and a live Plus-authorised review are not covered by these mocked checks.
