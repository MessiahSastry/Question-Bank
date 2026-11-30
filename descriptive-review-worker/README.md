# Academic In-charge review computer

This companion connects your own ChatGPT plan to the Campus Connect review queue. Keep it on a computer you control. Teachers upload scripts through the website and may start their own reviews from **My submissions**, including on mobile. You may start any submission from the Academic In-charge queue. The computer reads queued jobs, performs the AI review and sends the results back automatically. These reviews all use the connected account’s authorised allowance.

## First setup

1. Install Node.js **22 or newer** on the school laptop/desktop and obtain this repository.
2. In the repository folder, run:

   ```sh
   npm --prefix descriptive-review-worker install
   npm --prefix descriptive-review-worker start
   ```

3. Open **http://127.0.0.1:14551** on that same computer. Choose **Continue with ChatGPT**, sign in on OpenAI’s own page and approve use of your plan. Choose a model offered for that account. No OpenAI API key is needed.
4. In Campus Connect, sign in as **messiah.sastry@stpatricksschool.com**. Open AI Descriptive Review and choose **Connect Review Computer**. Enter that one-time code in the companion’s School pairing box. It expires after ten minutes and is accepted only once.
5. Leave the program running. In the website queue, you or the submission’s teacher can choose **Review and Analyse**. Progress updates automatically; the completed report can be downloaded as PDF. Teachers can download the report for their own submissions. This server and website change does not require reinstalling an existing worker.

If OpenAI does not authorise this client/account for plan usage, setup stops and displays the error. Uploaded papers remain stored; no paid API route is used. Limits are shared with your existing ChatGPT usage. Manage them at [ChatGPT usage settings](https://chatgpt.com/settings/usage). Do not enable extra paid credits unless you choose to do so separately.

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
