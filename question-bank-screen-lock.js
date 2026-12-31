/* St. Patrick's Question Bank: per-tab screen-lock gate. Firebase remains the
 * identity authority; the school service verifies WebAuthn before issuing a
 * short-lived, signed unlock receipt. No PIN or biometric data is collected. */
(function (root) {
  "use strict";
  const API = "https://asia-south1-stpatricks-questionbank.cloudfunctions.net/descriptiveReviewApi/api/v1/question-bank-screen-lock";
  const KEY = "sp-qb-screen-session-v1", MAX_AGE = 8 * 60 * 60 * 1000;
  let pending = null, unlockedUid = null, currentUser = null, hiddenWhileUnlocked = false, overlay, title, text, action, exit, emailAction;
  let emailFallback = null;
  const EMAIL_KEY = "sp-qb-email-link-pending-v1";
  const doc = root.document;
  if (!doc) return;
  // Keep the one-time action code out of the address bar and referrers. It
  // remains in this tab only while the school sign-in is restored, if needed.
  try {
    const u = new URL(root.location.href), code = u.searchParams.get("oobCode");
    if (u.searchParams.get("mode") === "signIn" && code) {
      root.sessionStorage.setItem(EMAIL_KEY, JSON.stringify({ code, exp: Date.now() + 20 * 60 * 1000 }));
      for (const key of ["mode","oobCode","apiKey","continueUrl","lang","tenantId","qb_email_link"]) u.searchParams.delete(key);
      root.history.replaceState(null, "", u.pathname + u.search + u.hash);
    }
  } catch {}
  function pendingEmailCode() {
    try {
      const v = JSON.parse(root.sessionStorage.getItem(EMAIL_KEY) || "null");
      if (v && v.exp > Date.now() && typeof v.code === "string") return v.code;
      root.sessionStorage.removeItem(EMAIL_KEY);
    } catch {}
    return null;
  }
  function clearEmailCode() { try { root.sessionStorage.removeItem(EMAIL_KEY); } catch {} }
  // A bookmark, external link or reload is a new opening, even when the browser
  // reuses an existing tab's sessionStorage. Only internal navigation may reuse
  // this tab's verified receipt.
  try {
    const nav = root.performance?.getEntriesByType?.("navigation")?.[0]?.type;
    const ref = doc.referrer ? new URL(doc.referrer) : null;
    const internal = ref && ref.origin === root.location.origin &&
      /\/(combined-dashboard|questionbank-dashboard|bank|ai-gen|exam-builder|question-paper-uploads|descriptive-review)\.html$/i.test(ref.pathname);
    if (nav === "reload" || nav === "back_forward" || !internal) root.sessionStorage.removeItem(KEY);
  } catch { try { root.sessionStorage.removeItem(KEY); } catch {} }
  doc.documentElement.classList.add("sp-qb-pending");
  const style = doc.createElement("style");
  style.textContent = `
    html.sp-qb-pending body > :not(#sp-qb-lock):not(script):not(style) { display:none!important }
    #sp-qb-lock { position:fixed;inset:0;z-index:2147483647;background:#eef4fa;
      display:grid;place-items:center;padding:20px;font-family:system-ui,Segoe UI,Arial,sans-serif;color:#123456 }
    #sp-qb-lock .box { width:min(100%,420px);background:#fff;border:1px solid #cad9e8;
      border-radius:20px;box-shadow:0 12px 35px #12345625;padding:25px;box-sizing:border-box;text-align:center }
    #sp-qb-lock h2 { margin:0 0 8px;font-size:23px } #sp-qb-lock p { line-height:1.5 }
    #sp-qb-lock button { font:inherit;box-sizing:border-box;border-radius:10px;padding:11px 14px;margin:5px 0 }
    #sp-qb-lock button { cursor:pointer;border:1px solid #0f3d6b;background:#0f3d6b;color:#fff;width:100%;font-weight:650 }
    #sp-qb-lock button.secondary { background:white;color:#0f3d6b }
    #sp-qb-lock [hidden] { display:none!important }
  `;
  doc.head.append(style);
  function mount() {
    if (overlay) return;
    overlay = doc.createElement("section"); overlay.id = "sp-qb-lock";
    overlay.setAttribute("role", "dialog"); overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-labelledby", "sp-qb-lock-title");
    overlay.innerHTML = `<div class="box">
      <h2 id="sp-qb-lock-title">St. Patrick’s Question Bank</h2>
      <p id="sp-qb-lock-text" role="status" aria-live="polite">Checking your school sign-in…</p>
      <button type="button" id="sp-qb-action" hidden>Verify with screen lock</button>
      <button type="button" class="secondary" id="sp-qb-email" hidden>Use school email link</button>
      <button type="button" class="secondary" id="sp-qb-exit">Sign out</button>
    </div>`;
    doc.body.append(overlay);
    title = overlay.querySelector("h2"); text = overlay.querySelector("p");
    action = overlay.querySelector("#sp-qb-action");
    emailAction = overlay.querySelector("#sp-qb-email");
    exit = overlay.querySelector("#sp-qb-exit");
    exit.onclick = async () => {
      clear();
      try { await root.firebase.auth().signOut(); } finally { root.location.replace("index.html"); }
    };
  }
  function domReady() {
    if (doc.body) { mount(); return Promise.resolve(); }
    return new Promise(resolve => doc.addEventListener("DOMContentLoaded", () => { mount(); resolve(); }, { once: true }));
  }
  function clear() {
    unlockedUid = null;
    if (pending) { pending.resolve(false); pending = null; }
    try { root.sessionStorage.removeItem(KEY); } catch {}
  }
  function release(user) {
    unlockedUid = user.uid; currentUser = user;
    if (overlay) { overlay.remove(); overlay = null; }
    doc.documentElement.classList.remove("sp-qb-pending");
    if (pending?.uid === user.uid) { const p = pending; pending = null; p.resolve(true); }
  }
  function receipt() {
    try { return JSON.parse(root.sessionStorage.getItem(KEY) || "null"); } catch { return null; }
  }
  function save(user, result) {
    if (!result.session || !Number.isFinite(result.expiresIn)) throw Error("Screen lock could not be saved.");
    root.sessionStorage.setItem(KEY, JSON.stringify({ uid: user.uid, session: result.session, exp: Date.now() + Math.min(result.expiresIn, MAX_AGE) }));
  }
  async function request(user, body) {
    const token = await user.getIdToken();
    let response;
    try { response = await root.fetch(API, { method: "POST", cache: "no-store", credentials: "omit",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token }, body: JSON.stringify(body) }); }
    catch { throw Object.assign(Error("Cannot reach the screen-lock service. Check your connection."), { code: "network" }); }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(Error(data.error || "Screen-lock service unavailable."), { code: data.code || "service" });
    return data;
  }
  const bytes = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), c => c.charCodeAt(0));
  const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  function options(o, create) {
    const x = { ...o, challenge: bytes(o.challenge) };
    if (create) x.user = { ...o.user, id: bytes(o.user.id) };
    for (const k of ["allowCredentials", "excludeCredentials"]) if (o[k]) x[k] = o[k].map(c => ({ ...c, id: bytes(c.id) }));
    return x;
  }
  function serialize(c) {
    if (typeof c.toJSON === "function") return c.toJSON();
    const r = c.response, response = { clientDataJSON: b64(r.clientDataJSON) };
    for (const k of ["attestationObject", "authenticatorData", "signature", "userHandle"]) if (r[k]) response[k] = b64(r[k]);
    if (r.getTransports) response.transports = r.getTransports();
    return { id: c.id, rawId: b64(c.rawId), type: c.type, authenticatorAttachment: c.authenticatorAttachment,
      clientExtensionResults: c.getClientExtensionResults(), response };
  }
  function message(msg) { text.textContent = msg; action.hidden = true; emailAction.hidden = true; }
  function showEmail(user) {
    if (!emailFallback?.allowed || emailFallback.uid !== user.uid || !emailAction) return;
    emailAction.hidden = false; emailAction.disabled = false;
    emailAction.textContent = emailFallback.verified ? "Use school email link" : "Verify school email first";
    emailAction.onclick = async () => {
      emailAction.disabled = true;
      try {
        const start = await request(user, { action: "email-link-start" });
        const dest = new URL("combined-dashboard.html", root.location.href);
        if (start.verifyFirst) {
          await user.sendEmailVerification({ url: dest.href });
          message("A verification email was requested. Open it to verify your school email, then return here.");
        } else {
          dest.searchParams.set("qb_email_link", "1");
          await root.firebase.auth().sendSignInLinkToEmail(user.email, { url: dest.href, handleCodeInApp: true });
          message("A one-time sign-in link was requested. Open it from your school email in this browser.");
        }
      } catch (e) {
        message(e.message || "The email could not be requested. Try again later.");
      } finally { if (overlay) showEmail(user); }
    };
  }
  function button(label, fn) { action.textContent = label; action.hidden = false; action.disabled = false; action.onclick = fn; }
  function finish(user, result) {
    save(user, result); release(user);
  }
  function retry(user, msg) {
    message(msg); button("Try screen lock again", () => flow(user)); showEmail(user);
  }
  async function getAssertion(user, start) {
    message("Waiting for your phone’s screen lock…");
    let busy = false;
    const attempt = async () => {
      if (busy) return; busy = true;
      action.hidden = true;
      try {
        // The cached challenge lets a retry invoke the native prompt directly
        // within the user's tap, even on browsers requiring a user gesture.
        const c = await navigator.credentials.get({ publicKey: options(start.options, false) });
        if (!c) throw Error("Cancelled");
        const result = await request(user, { action: "auth-finish", nonce: start.nonce, response: serialize(c) });
        finish(user, result);
      } catch {
        busy = false; retry(user, "Screen-lock verification was not completed. Try again with your registered screen lock, or contact the school administrator if it is no longer available.");
      }
    };
    await attempt();
    if (overlay && !action.hidden) action.onclick = () => {
      // Challenges expire after 90 seconds; obtain a new one if needed.
      if (Date.now() - start.createdAt > 60000) flow(user);
      else attempt();
    };
  }
  async function prepareSetup(user) {
    message("Preparing screen-lock setup…");
    try {
      const status = await request(user, { action: "status" });
      if (status.registered) return flow(user);
      const start = await request(user, { action: "register-start" });
      message("Set up this device’s fingerprint, face unlock or screen-lock PIN for future openings.");
      button("Set up screen lock", async () => {
        action.disabled = true;
        try {
          const c = await navigator.credentials.create({ publicKey: options(start.options, true) });
          if (!c) throw Error("Cancelled");
          const result = await request(user, { action: "register-finish", nonce: start.nonce, response: serialize(c) });
          finish(user, result);
        } catch { message("Setup was not completed. Please try again."); button("Set up screen lock", () => prepareSetup(user)); showEmail(user); }
      });
    } catch (e) { message(e.message); button("Try again", () => prepareSetup(user)); showEmail(user); }
  }
  async function flow(user) {
    message("Checking screen-lock access…");
    try {
      // Only the server can grant the school administrator's exception, after
      // verifying the Firebase school session. Never infer it from local data.
      const s = await request(user, { action: "status" });
      emailFallback = { uid: user.uid, allowed: s.emailFallbackAllowed === true, verified: s.emailVerified === true };
      if (s.screenLockExempt === true) { clearEmailCode(); release(user); return; }
      if (s.freshLoginRequired) {
        message("Your school administrator reset this account’s Question Bank screen lock. Sign out, then sign in once to set it up again.");
        return;
      }
      const emailCode = pendingEmailCode();
      if (emailCode) {
        clearEmailCode();
        if (!emailFallback.allowed) {
          message("This email link is not enabled for this school account. Sign in with the correct account.");
          return;
        }
        if (!emailFallback.verified) {
          message("Verify your school email first, then request a new sign-in link.");
          showEmail(user); return;
        }
        try {
          message("Verifying your one-time email link…");
          const result = await request(user, { action: "email-link-finish", oobCode: emailCode });
          finish(user, result); return;
        } catch (e) {
          message(e.message || "This email link could not be verified.");
          showEmail(user); return;
        }
      }
      if (!root.isSecureContext || !root.PublicKeyCredential || !navigator.credentials?.get || !navigator.credentials?.create) {
        message("Screen lock is unavailable here. Open this page in Chrome or Safari on a device with a screen lock.");
        button("Try again", () => flow(user)); showEmail(user); return;
      }
      const old = receipt();
      if (old?.uid === user.uid && old.exp > Date.now()) {
        const r = await request(user, { action: "session", session: old.session });
        if (r.valid) { release(user); return; }
      }
      try { root.sessionStorage.removeItem(KEY); } catch {}
      if (!s.registered) return prepareSetup(user);
      const start = await request(user, { action: "auth-start" }); start.createdAt = Date.now();
      await getAssertion(user, start);
    } catch (e) {
      message(e.message || "Screen-lock service unavailable.");
      button("Try again", () => flow(user));
    }
  }
  function ensure(user) {
    if (!user) { clear(); return Promise.resolve(false); }
    if (unlockedUid === user.uid) return Promise.resolve(true);
    if (pending?.uid === user.uid) return pending.promise;
    if (pending) { pending.resolve(false); pending = null; }
    let resolve;
    const promise = new Promise(r => { resolve = r; });
    pending = { uid: user.uid, promise, resolve };
    domReady().then(() => flow(user)).catch(() => {});
    return promise;
  }
  // A resumed installed web app may retain its document rather than reload.
  // Cover it while away and re-verify on return without discarding form data.
  function resumeLock() {
    if (!unlockedUid || !currentUser) return;
    const user = currentUser;
    clear(); doc.documentElement.classList.add("sp-qb-pending");
    ensure(user);
  }
  doc.addEventListener("visibilitychange", () => {
    if (doc.hidden && unlockedUid) {
      hiddenWhileUnlocked = true; doc.documentElement.classList.add("sp-qb-pending");
    } else if (!doc.hidden && hiddenWhileUnlocked) {
      hiddenWhileUnlocked = false; resumeLock();
    }
  });
  root.addEventListener("pageshow", e => {
    if (e.persisted) { hiddenWhileUnlocked = false; resumeLock(); }
  });
  root.QBScreenLock = { ensure, clear };
})(typeof window === "undefined" ? globalThis : window);
