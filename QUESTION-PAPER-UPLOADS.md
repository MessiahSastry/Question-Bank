# Private question-paper images

In Campus Connect, open **Class → Section → Section Tools → Upload Question Papers**.
Teachers sign in with their school accounts, choose a saved academic year, class,
exam and subject, photograph or select JPEG/PNG/WebP pages, arrange/rotate them and
save. Section-specific exam overrides are respected. A submission contains at most
30 images / 24 MB. A confirmed submission is readable only by
`messiah.sastry@stpatricksschool.com`; even the submitting teacher cannot retrieve
the submitted pages. Other school administrators do not inherit this permission.

The admin can preview all or matching submissions, download their ordered images,
or open a paper in the Foundation Exam Builder. The admin-only **Uploaded Paper
Images** source matches the saved class and exam and each exact subject (English
1/2 and Maths variants remain separate). It shows image count, uploader, section
and date, and accepts optional source question numbers for each section.

**Prepare Dot Prompt** checks the section counts, choices and total marks.
**Download Images + Prompt ZIP** includes ordered subject folders,
`Prompt_for_Dot.txt` and `Exam_Model.json`. **Copy Prompt & Open ChatGPT** copies the
prompt and opens ChatGPT. Open the intended Dot and attach the images from the ZIP;
this website cannot attach private files to an arbitrary Dot automatically. Paste
the Dot's plain-text question block or upload its Word file back into the builder.
The existing Build Exam Draft → review/save/print flow continues, including the
existing saved-paper and QR behaviour. Returned questions and MCQ options retain
their order. Internal-choice alternatives in the plain-text input are separate
consecutive blocks, which the existing builder combines into each final pair.

## Privacy and deployment

The existing `descriptiveReviewApi` service mounts the separate
`/api/v1/question-paper-uploads` router. Each request verifies the Firebase ID token
and current school account. All list, metadata and image-read endpoints additionally
require the exact admin email. There is no teacher/shared read route.

Both complete submission records and image bytes use the existing service's
server-side encryption. Firestore stores only an opaque `sealed` field in
`campusQuestionPaperUploadsV1`; Storage objects under `question-paper-uploads/v1/`
are opaque bytes with private/no-store metadata and no download token. The server
returns image bytes only after its admin check, so existing broad client-side rules
cannot reveal question text, photos or submission metadata. This change does not
replace the school's existing Firestore or Storage rules.

The existing isolated descriptive-review deployment workflow copies the new
router and deploys the same service using the existing deployment identity and
encryption configuration. The website files are served by the existing GitHub
Pages deployment. No new API key or teacher-supplied credential is required.

Failed storage writes clean up attempted images. An unchanged upload retry uses
the same request ID and returns the saved receipt rather than duplicating the
paper. Teachers should wait for the confirmed-save message before closing the page.

Run `npm run test:question-papers` with Express, Multer and jsdom installed. The
dedicated Actions workflow installs these in an isolated test directory and checks
authentication/authorization, opaque storage, catalog overrides, invalid files,
idempotency, upload cleanup, Firebase raw multipart bodies, source matching, ZIP
files, prompt numbering/marks and the actual builder return flow.
