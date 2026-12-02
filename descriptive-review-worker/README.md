# Academic In-charge review computer

This companion connects your own ChatGPT plan to the Campus Connect review queue. Keep it on a computer you control. Teachers upload scripts through the website and may start their own reviews from **My submissions**, including on mobile. You may start any submission from the Academic In-charge queue. The computer reads queued jobs, performs the AI review and sends the results back automatically. These reviews all use the connected account’s authorised allowance.

## First setup

1. Install Node.js **22 or newer** and Python **3.10 or newer** on the school laptop/desktop and obtain this repository. The visual question-paper renderer requires Python PDFium and Pillow.
2. In the repository folder, run:

   ```sh
   python -m venv descriptive-review-worker/.paper-render-env
   # Windows: descriptive-review-worker\\.paper-render-env\\Scripts\\python.exe -m pip install -r descriptive-review-worker/requirements-render.txt
   # macOS/Linux: descriptive-review-worker/.paper-render-env/bin/python -m pip install -r descriptive-review-worker/requirements-render.txt
   npm --prefix descriptive-review-worker install
   npm --prefix descriptive-review-worker start
   ```

3. Open **http://127.0.0.1:14551** on that same computer. Choose **Continue with ChatGPT**, sign in on OpenAI’s own page and approve use of your plan. Choose a model offered for that account. No OpenAI API key is needed.
4. In Campus Connect, sign in as **messiah.sastry@stpatricksschool.com**. Open AI Descriptive Review and choose **Connect Review Computer**. Enter that one-time code in the companion’s School pairing box. It expires after ten minutes and is accepted only once.
5. Leave the program running. In the website queue, you or the submission’s teacher can choose **Review and Analyse**, select an available review model, then choose **Start Review**. Progress updates automatically; the completed AI-only report can be downloaded as PDF. Teachers can download the report for their own submissions.

## One-time update for existing Windows installations

After the current review finishes, stop the running program with **Ctrl+C**. Download **update-review-worker.cmd** from the repository into your existing **Question-Bank-main** folder and run it there. It stages the worker, visual PDF renderer and pinned rendering requirements, installs the dependencies into a local virtual environment, syntax-checks the JavaScript files, copies the files into `descriptive-review-worker`, and starts the same program. The renderer produces lossless PNG page images at up to 220 DPI (maximum 3200 pixels on the longer edge); every page is required. It refuses documents over 60 pages, 40 MiB input or 32 MiB rendered PNG data rather than truncating them. No OCR or text extraction is used for question-paper analysis. Visual criteria use a new cache version. If every counted question is unscored, the report is labelled unavailable, not zero. It does not modify the protected credential file or require a new school pairing. Older workers still support their default model, but this update is required to publish selectable models to the school page.

The worker publishes only the account’s available model IDs/names and default model. It refreshes the list while idle and before each review, validates the requested model again, and pins that model for every inference call in the job. A retired/unavailable requested model interrupts the review with a clear message instead of substituting another model. Reports contain only AI marks; teacher annotations and marks are ignored by the new review pipeline.

Methodology `visual-teacher-v8` regenerates criteria cached by older marking versions. Marking judges the student's written content against the actual question using appropriate subject knowledge. It accepts correct explanations in the student's own words, equivalent answers and valid alternative methods, with partial marks for correct concepts and steps. It does not demand an exact textbook sentence, matching keywords or model-answer length. Exact wording is required only when the question expressly demands it or correctness depends on precision. A missing textbook or official key alone does not prevent marking.

Readable questions with unresolved criteria receive a focused reread of the original question-paper images before marking. Verified paper structure and other criteria are reused. A repair must preserve the question maximum and choice group and supply specific subject reasoning, a solution/context explanation, and page references identifying the question checked. Genuinely uncertain facts and unreadable evidence remain unresolved; the worker does not currently retrieve textbooks or dictionary references automatically.

Examiner responses are checked for unresolved assessment as well as valid JSON. An unlocated answer, uncertain mapping or score still flagged for verification gets one targeted retry with all original answer images. Other accepted questions remain intact, and genuinely unresolved scores stay provisional or unscored. Reports retain the answer assessment alongside any unresolved criteria and distinguish the maximum of questions with marks from marks still awaiting assessment.

Teachers can use **Add Pages** on an existing submission to upload missing photos. The earlier images are retained and the previous report is archived. The next explicitly started review receives the complete combined image collection; adding photos does not itself start model usage.

If OpenAI does not authorise this client/account for plan usage, setup stops and displays the error. Uploaded papers remain stored; no paid API route is used. Limits are shared with your existing ChatGPT usage. Manage them at [ChatGPT usage settings](https://chatgpt.com/settings/usage). Do not enable extra paid credits unless you choose to do so separately.

Methodology v8 applies the school's content-only length policy throughout criteria generation, initial marking and senior verification. Extra length, repetition and additional correct details do not lose marks, including when a paper suggests a word or sentence limit. Complete correct content receives full content marks whether concise or lengthy. Deductions must identify an actual error or missing required content. Earlier cached criteria are regenerated so old length penalties do not remain in use.

## Subsequent use

Run `npm --prefix descriptive-review-worker start` again. Existing authorised sessions refresh automatically where allowed. The program stops processing if authorisation expires or is revoked. Pair again when the 30-day school pairing expires or after you disconnect it. Use the companion’s saved-account menu to select a different ChatGPT account; account credentials and client IDs remain separate.

The default connection is to the isolated descriptive-review function in the existing school Firebase project. Its deployment workflow and private encryption key are described in [the feature setup](../descriptive-review/README.md).

## Security and storage

- The control page binds to `127.0.0.1` only and checks Host, Origin and a local control nonce. It is not exposed to the school network.
- OAuth uses PKCE, random state and nonce, validated OpenID signatures, audience and account identity, and explicit plan-usage scope. New registration uses OpenAI’s documented dynamic-agent flow. Existing registrations reuse their issued client ID and persistent host identifier.
- Credentials are stored outside the repository at `~/.config/campus-connect-review/credentials.json` with owner-only permissions on Unix. Keep this directory private on Windows too. Never copy it into a public drive, repository or support message.
- `CAMPUS_REVIEW_CONFIG_DIR` can select another private directory. `CAMPUS_REVIEW_PORT` can select another local port. Keep the same directory and host ID for the same computer.
- The access and refresh tokens never go into the website, browser storage, report PDF or school database. A separately scoped school worker credential gives access only to explicitly queued work.
- Sign out in the companion to revoke the active renewable session. If revocation cannot be confirmed, disconnect the app in ChatGPT Settings. Disconnect the review computer in Campus Connect to revoke its school access.

This locally hosted client follows the published [ChatGPT plan-usage integration](https://developers.openai.com/siwc/token-sharing-open-source) and [preview requirements](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations). It does not scrape `chatgpt.com` or call private backend endpoints. Hosting a general remote service or sharing access beyond the authorised account can require a different supported arrangement; do not move the credential file to a shared hosted service.
