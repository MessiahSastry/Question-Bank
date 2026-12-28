# Private question-paper images

In Campus Connect, open **Class → Section → Section Tools → Upload Question Papers**.
Teachers sign in with their school accounts, choose a saved academic year, class,
exam and subject, enter Max Marks, photograph or select JPEG/PNG/WebP pages,
arrange/rotate them and save. Section-specific exam overrides are respected without
a Section selector. A submission contains at most 30 images / 24 MB. New uploads
require Max Marks in the form; older uploads retain an unset value.

**My Uploads** lets a teacher open their own saved pages, add images, delete selected
images, or delete the whole paper. Both deletion choices require two confirmation
steps; Cancel at either step sends no deletion request. Removing the final image
also removes the paper from active lists. Only the uploader and
`messiah.sastry@stpatricksschool.com` can open or change a submission; the admin can
list all submissions. Other school administrators do not inherit this permission.

The admin can preview all or matching submissions, download their ordered images,
or open a paper in the Foundation Exam Builder. The admin-only **Uploaded Paper
Images** source matches the saved class and exam and each exact subject (English
1/2 and Maths variants remain separate). It shows image count, uploader, section
and date, and accepts optional source question numbers for each section. Saved Max
Marks are shown alongside the paper and prefilled when opening it in the builder.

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
and current school account. The all-submissions list requires the exact admin
email; `/my-submissions` returns only the authenticated uploader's records.
Metadata, image reads, appends and deletes check the uploader UID or the exact admin
email again on the server. There is no cross-teacher shared read route.

Both complete submission records and image bytes use the existing service's
server-side encryption. Firestore stores only an opaque `sealed` field in
`campusQuestionPaperUploadsV1`; Storage objects under `question-paper-uploads/v1/`
are opaque bytes with private/no-store metadata and no download token. The server
returns image bytes only after its ownership/admin check, so existing broad client-side rules
cannot reveal question text, photos or submission metadata. This change does not
replace the school's existing Firestore or Storage rules.

The existing isolated descriptive-review deployment workflow copies the new
router and deploys the same service using the existing deployment identity and
encryption configuration. The website files are served by the existing GitHub
Pages deployment. No new API key or teacher-supplied credential is required.

Failed storage writes clean up attempted images. An unchanged upload retry uses
the same request ID and returns the saved receipt rather than duplicating the
paper. Teachers should wait for the confirmed-save message before closing the page.

Saved-paper edits check the expected revision in a transaction. Append and delete
operations use operation IDs to deduplicate unchanged retries. Image reads can pin
the revision so previews/download packets cannot mix versions during edits. Deleted
objects are removed after the transaction; a sealed tombstone preserves the retry
receipt for a deleted paper. Failed object removals remain recorded for cleanup.
The authenticated capabilities endpoint lets new clients wait for the updated
service before saving metadata or editing uploads during deployment.

Run `npm run test:question-papers` with Express, Multer and jsdom installed. The
dedicated Actions workflow installs these in an isolated test directory and checks
authentication/authorization, opaque storage, catalog overrides, invalid files,
idempotency, upload cleanup, Firebase raw multipart bodies, source matching, ZIP
files, Max Marks persistence/validation, ownership and revision checks, edit retries,
both deletion modes, two-confirmation/cancel behaviour and the builder return flow.

