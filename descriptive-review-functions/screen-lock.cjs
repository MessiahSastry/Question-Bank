"use strict";
// Account-bound, server-verified WebAuthn. Firebase sign-in remains the identity
// authority. No passwords, PINs, or biometric templates are received here.
const crypto = require("node:crypto");
const W = require("@simplewebauthn/server");
const { isInCharge } = require("./core.cjs");
const ORIGINS = new Set([
  "https://messiahsastry.github.io",
  "https://stpatricks-questionbank.web.app",
  "https://stpatricks-questionbank.firebaseapp.com",
]);
const random = () => crypto.randomBytes(32).toString("base64url");
const hash = s => crypto.createHash("sha256").update(s).digest("hex");
const valid = s => typeof s === "string" && /^[A-Za-z0-9_-]{43}$/.test(s);
const equal = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const error = (status, code, message) => Object.assign(new Error(message), { status, code });
const SESSION_MS = 8 * 60 * 60 * 1000, CHALLENGE_MS = 90 * 1000;

module.exports = function screenLockRouter({ express, admin, db, secret, sealBox, fetchImpl = globalThis.fetch,
  accessTokenProvider = () => admin.credential.applicationDefault().getAccessToken() }) {
  const router = express.Router();
  const box = sealBox("question-bank-screen-lock-v1\0" + (secret || ""));
  if (!secret) throw Error("Screen-lock secret is not configured.");
  const signingKey = crypto.createHash("sha256").update("qb-screen-session-v1\0" + secret).digest();
  const records = db.collection("campusQuestionBankPasskeysV1");
  const challenges = db.collection("campusQuestionBankChallengesV1");
  // A reset changes this account's version, invalidating previously issued
  // receipts and challenges even if a browser still has a copy.
  const resets = db.collection("campusQuestionBankScreenLockResetsV1");
  // Only the administrator can select the single fallback account. Seal the
  // record so client-side Firestore access cannot forge an exception.
  const fallback = db.collection("campusQuestionBankEmailFallbackV1").doc("active");
  const emailRates = db.collection("campusQuestionBankEmailRatesV1");
  const resetRef = uid => resets.doc(hash(uid));
  const versionOf = (snap, uid) => {
    if (!snap.exists) return 0;
    const r = snap.data();
    if (r.uid !== uid || !Number.isSafeInteger(r.version) || r.version < 1)
      throw error(503, "storage_unavailable", "Screen-lock reset state could not be verified.");
    return r.version;
  };
  const needsFreshLogin = (user, version) => !!version &&
    (!Number.isSafeInteger(user.auth_time) || user.auth_time <= Math.floor(version / 1000));
  const recentAdmin = user => Number.isSafeInteger(user.auth_time) &&
    user.auth_time <= Math.floor(Date.now() / 1000) &&
    Math.floor(Date.now() / 1000) - user.auth_time <= 900;
  async function resetTarget(b) {
    const email = String(b.email || "").trim().toLowerCase();
    if (email.length > 254 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@stpatricksschool\.com$/.test(email))
      throw error(400, "email", "Enter an exact St. Patrick’s School email.");
    let account;
    try { account = await admin.auth().getUserByEmail(email); }
    catch (e) {
      if (e.code === "auth/user-not-found") throw error(404, "not_found", "No school account found for that email.");
      throw error(503, "unavailable", "Could not look up the school account.");
    }
    if (!account || account.disabled || String(account.email || "").toLowerCase() !== email)
      throw error(404, "not_found", "No active school account found for that email.");
    if (isInCharge(account)) throw error(400, "admin_account", "The administrator account cannot be reset here.");
    return { uid: account.uid, email, name: account.displayName || "" };
  }
  const recordId = (uid, origin) => hash(uid + "\0" + origin);
  const challengeRef = (uid, origin, kind) => challenges.doc(hash(uid + "\0" + origin + "\0" + kind));
  const pack = (id, obj) => ({ sealed: box.seal(Buffer.from(JSON.stringify(obj)), id).toString("base64") });
  const unpack = (id, data) => {
    try { return JSON.parse(box.open(Buffer.from(data.sealed, "base64"), id).toString()); }
    catch { throw error(503, "storage_unavailable", "Screen-lock storage could not be verified."); }
  };
  const readFallback = snap => {
    if (!snap.exists) return null;
    const v = unpack(fallback.id, snap.data());
    if (!v || typeof v.uid !== "string" || typeof v.email !== "string" || !valid(v.generation))
      throw error(503, "storage_unavailable", "Email fallback state could not be verified.");
    return v;
  };
  const matchesFallback = (slot, user) => !!slot && slot.uid === user.uid &&
    slot.email === String(user.email || "").toLowerCase();
  async function emailRate(uid) {
    const ref = emailRates.doc(hash(uid));
    await db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      const v = snap.exists ? unpack(ref.id, snap.data()) : { uid, times: [] };
      if (v.uid !== uid || !Array.isArray(v.times)) throw error(503, "storage_unavailable", "Email request state is invalid.");
      const now = Date.now(), times = v.times.filter(t => Number.isSafeInteger(t) && t > now - 3600000);
      if (times.length && times[times.length - 1] > now - 60000 || times.length >= 6)
        throw error(429, "email_rate", "Please wait before requesting another email.");
      times.push(now);
      tx.set(ref, pack(ref.id, { uid, times }));
    });
  }
  // Use the function's Google service identity, not the browser's restricted
  // API key. The Identity Toolkit endpoint accepts cloud-platform OAuth.
  async function exchangeEmailCode(email, oobCode) {
    try {
      const credential = await accessTokenProvider();
      if (!credential?.access_token) throw Error();
      return await fetchImpl("https://identitytoolkit.googleapis.com/v1/accounts:signInWithEmailLink", {
        method: "POST", headers: { "Content-Type": "application/json",
          Authorization: "Bearer " + credential.access_token, "X-Goog-User-Project": "stpatricks-questionbank" },
        body: JSON.stringify({ email, oobCode }), signal: AbortSignal.timeout(10000)
      });
    } catch { throw error(503, "email_unavailable", "Email-link verification is temporarily unavailable."); }
  }
  async function checkEmailService() {
    const r = await exchangeEmailCode("nonexistent-probe@example.invalid", "invalid-probe-code-000000000000000000000000000000000000");
    let d;
    try { d = await r.json(); } catch { throw error(503, "email_unavailable", "Email-link verification is temporarily unavailable."); }
    if (r.status !== 400 || !String(d.error?.message || "").startsWith("INVALID_OOB_CODE"))
      throw error(503, "email_unavailable", "Email-link verification is temporarily unavailable.");
  }
  const mac = payload => crypto.createHmac("sha256", signingKey).update(payload).digest("base64url");
  const issue = (uid, origin, version, emailGeneration = null) => {
    const ttl = emailGeneration ? 30 * 60 * 1000 : SESSION_MS;
    const payload = Buffer.from(JSON.stringify({ uid, origin, version, emailGeneration, exp: Date.now() + ttl, nonce: random() })).toString("base64url");
    return { session: payload + "." + mac(payload), expiresIn: ttl };
  };
  const sessionValid = async (token, uid, origin, version, allowEmail = true) => {
    if (typeof token !== "string" || token.length > 1500) return false;
    const parts = token.split(".");
    if (parts.length !== 2 || !equal(mac(parts[0]), parts[1])) return false;
    try {
      const v = JSON.parse(Buffer.from(parts[0], "base64url").toString());
      if (v.uid !== uid || v.origin !== origin || (v.version || 0) !== version ||
          !Number.isSafeInteger(v.exp) || v.exp <= Date.now()) return false;
      if (!v.emailGeneration) return true;
      if (!allowEmail) return false;
      const slot = readFallback(await fallback.get());
      return !!slot && slot.uid === uid && equal(slot.generation, v.emailGeneration);
    } catch { return false; }
  };
  router.use((req, res, next) => {
    res.set({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
    Promise.resolve().then(async () => {
      const origin = req.headers.origin;
      if (!ORIGINS.has(origin)) throw error(403, "origin", "This site is not authorized.");
      const bearer = /^Bearer (.+)$/.exec(req.headers.authorization || "");
      if (!bearer) throw error(401, "login_required", "Sign in with your school account.");
      let user, account;
      try {
        user = await admin.auth().verifyIdToken(bearer[1], true);
        account = await admin.auth().getUser(user.uid);
        if (account.disabled || !user.email || account.email.toLowerCase() !== user.email.toLowerCase()) throw Error();
      } catch { throw error(401, "login_required", "Your school sign-in has expired."); }
      if (!String(user.email).toLowerCase().endsWith("@stpatricksschool.com"))
        throw error(403, "school_account", "Use your school account.");
      req.schoolUser = user; req.schoolOrigin = origin;
      req.schoolAccount = account;
      next();
    }).catch(next);
  });
  router.post("/", (req, res, next) => {
    Promise.resolve().then(async () => {
      const user = req.schoolUser, uid = user.uid, origin = req.schoolOrigin, rpID = new URL(origin).hostname;
      const b = req.body || {}, action = b.action, id = recordId(uid, origin), ref = records.doc(id);
      if (action === "admin-email-link-enable" || action === "admin-email-link-disable") {
        if (!isInCharge(user) || !recentAdmin(user))
          throw error(403, "recent_admin_required", "Sign in again as administrator to change email fallback.");
        const target = await resetTarget(b);
        if (target.uid === uid || b.confirmUid !== target.uid ||
            String(b.confirmEmail || "").toLowerCase() !== target.email)
          throw error(400, "confirmation", "Confirm the exact school account first.");
        // Do not enable an unusable fallback: verify the runtime service
        // identity can redeem a dummy, invalid code without sending mail.
        if (action === "admin-email-link-enable") await checkEmailService();
        await db.runTransaction(async tx => {
          const current = readFallback(await tx.get(fallback));
          if (current && current.uid !== target.uid)
            throw error(409, "fallback_in_use", "Another account already has the email fallback. Disable that one first.");
          if (action === "admin-email-link-disable") {
            if (current) tx.delete(fallback);
          } else {
            tx.set(fallback, pack(fallback.id, { uid: target.uid, email: target.email,
              generation: random(), enabledBy: uid, enabledAt: Date.now() }));
          }
        });
        return res.json({ enabled: action === "admin-email-link-enable", email: target.email });
      }
      if (action === "admin-reset-lookup" || action === "admin-reset-confirm") {
        if (!isInCharge(user)) throw error(403, "admin_required", "School administrator access is required.");
        const target = await resetTarget(b);
        if (target.uid === uid) throw error(400, "admin_account", "This account cannot be reset here.");
        if (action === "admin-reset-lookup") {
          const slot = readFallback(await fallback.get());
          return res.json({ target, recentSignIn: recentAdmin(user), emailFallbackEnabled: slot?.uid === target.uid });
        }
        if (!recentAdmin(user)) throw error(401, "recent_login_required", "Sign in again as administrator before confirming a reset.");
        if (b.confirmUid !== target.uid || String(b.confirmEmail || "").toLowerCase() !== target.email)
          throw error(400, "confirmation", "Confirm the exact school account first.");
        await db.runTransaction(async tx => {
          const rr = resetRef(target.uid);
          const previous = versionOf(await tx.get(rr), target.uid);
          const version = Math.max(Date.now(), previous + 1);
          for (const o of ORIGINS) {
            tx.delete(records.doc(recordId(target.uid, o)));
            tx.delete(challengeRef(target.uid, o, "register"));
            tx.delete(challengeRef(target.uid, o, "auth"));
          }
          tx.set(rr, { uid: target.uid, version, resetBy: uid, resetAt: Date.now() });
        });
        return res.json({ reset: true, email: target.email });
      }
      const version = versionOf(await resetRef(uid).get(), uid);
      const freshLoginRequired = needsFreshLogin(user, version);
      if (action === "session") return res.json({ valid: !freshLoginRequired && await sessionValid(b.session, uid, origin, version) });
      if (action === "email-link-start" || action === "email-link-finish") {
        const slot = readFallback(await fallback.get());
        if (!matchesFallback(slot, user)) throw error(403, "fallback_disabled", "Email fallback is not enabled for this account.");
        if (freshLoginRequired) throw error(401, "fresh_login_required", "Sign out and sign in with your school account first.");
        if (action === "email-link-start") {
          await emailRate(uid);
          if (req.schoolAccount.emailVerified) await checkEmailService();
          return res.json({ allowed: true, verifyFirst: !req.schoolAccount.emailVerified });
        }
        if (!req.schoolAccount.emailVerified)
          throw error(409, "verify_email_first", "Verify your school email before using an email link.");
        if (typeof b.oobCode !== "string" || !/^[A-Za-z0-9_-]{20,2048}$/.test(b.oobCode))
          throw error(400, "invalid_link", "This email link is invalid or expired.");
        let result;
        try {
          const r = await exchangeEmailCode(slot.email, b.oobCode);
          if (!r.ok) throw Error();
          result = await r.json();
          const verified = await admin.auth().verifyIdToken(result.idToken, true);
          if (verified.uid !== uid || String(verified.email || "").toLowerCase() !== slot.email ||
              verified.email_verified !== true || result.isNewUser === true) throw Error();
        } catch (e) {
          if (e.code === "email_unavailable") throw e;
          throw error(400, "invalid_link", "This email link is invalid, expired, or for a different account.");
        }
        const latest = readFallback(await fallback.get());
        if (!matchesFallback(latest, user) || !equal(latest.generation, slot.generation) ||
            versionOf(await resetRef(uid).get(), uid) !== version)
          throw error(409, "fallback_changed", "Email fallback changed. Ask the administrator for help.");
        return res.json(issue(uid, origin, version, slot.generation));
      }
      const snap = await ref.get();
      const record = snap.exists ? unpack(id, snap.data()) : { uid, origin, credentials: [] };
      if (record.uid !== uid || record.origin !== origin) throw error(503, "storage_unavailable", "Invalid screen-lock record.");
      // recentPassword is a compatibility flag for cached older clients. No
      // password reauthentication is requested for an already valid school session.
      if (action === "status") return res.json({ registered: record.credentials.length > 0, recentPassword: true,
        screenLockExempt: isInCharge(user), freshLoginRequired,
        emailFallbackAllowed: matchesFallback(readFallback(await fallback.get()), user),
        emailVerified: req.schoolAccount.emailVerified === true });
      if (freshLoginRequired) throw error(401, "fresh_login_required", "Sign in again to set up a new Question Bank screen lock.");
      const registration = action === "register-start" || action === "register-finish";
      const authentication = action === "auth-start" || action === "auth-finish";
      if (!registration && !authentication) throw error(400, "action", "Unknown screen-lock action.");
      if (registration && record.credentials.length && !await sessionValid(b.session, uid, origin, version, false))
        throw error(409, "screen_lock_required", "Verify your existing screen lock before adding another device.");
      if (registration && record.credentials.length >= 8) throw error(409, "limit", "Please ask the administrator to reset your screen-lock devices.");
      if (authentication && !record.credentials.length) throw error(404, "not_registered", "Set up screen lock first.");
      const kind = registration ? "register" : "auth", chRef = challengeRef(uid, origin, kind);
      if (action.endsWith("-start")) {
        const options = registration ? await W.generateRegistrationOptions({
          rpName: "St. Patrick’s Question Bank", rpID,
          userName: user.email, userDisplayName: user.email,
          // A reset starts a new credential generation. Reusing the old user
          // handle can cause the phone to offer or replace its stale passkey.
          // Keep the handle stable within this generation and for untouched accounts.
          userID: Buffer.from(hash(uid + "\0" + origin + (version ? "\0reset\0" + version : "")), "hex"),
          attestationType: "none", supportedAlgorithmIDs: [-7, -257],
          authenticatorSelection: { authenticatorAttachment: "platform", residentKey: "preferred", userVerification: "required" },
          excludeCredentials: record.credentials.map(c => ({ id: c.id, transports: c.transports || ["internal"] })),
          timeout: 60000,
        }) : await W.generateAuthenticationOptions({
          rpID, userVerification: "required", timeout: 60000,
          allowCredentials: record.credentials.map(c => ({ id: c.id, transports: c.transports || ["internal"] })),
        });
        const nonce = random();
        await chRef.set(pack(chRef.id, { uid, origin, kind, version, nonce, challenge: options.challenge, exp: Date.now() + CHALLENGE_MS }));
        return res.json({ options, nonce });
      }
      if (!valid(b.nonce) || !b.response || typeof b.response !== "object") throw error(400, "invalid", "Invalid verification response.");
      const ch = await db.runTransaction(async tx => {
        const s = await tx.get(chRef);
        if (!s.exists) throw error(409, "challenge", "Verification expired. Try again.");
        const c = unpack(chRef.id, s.data());
        if (c.uid !== uid || c.origin !== origin || c.kind !== kind || (c.version || 0) !== version || c.exp <= Date.now() || !equal(c.nonce, b.nonce))
          throw error(409, "challenge", "Verification expired. Try again.");
        tx.delete(chRef);
        return c;
      });
      let verified;
      try {
        if (registration) {
          verified = await W.verifyRegistrationResponse({
            response: b.response, expectedChallenge: ch.challenge, expectedOrigin: origin, expectedRPID: rpID,
            requireUserVerification: true, requireUserPresence: true, supportedAlgorithmIDs: [-7, -257],
          });
          if (!verified.verified || !verified.registrationInfo.userVerified) throw Error();
        } else {
          const cred = record.credentials.find(c => c.id === b.response.id);
          if (!cred) throw Error();
          verified = await W.verifyAuthenticationResponse({
            response: b.response, expectedChallenge: ch.challenge, expectedOrigin: origin, expectedRPID: rpID,
            requireUserVerification: true,
            credential: { id: cred.id, publicKey: Buffer.from(cred.publicKey, "base64url"), counter: cred.counter, transports: cred.transports },
          });
          if (!verified.verified || !verified.authenticationInfo.userVerified) throw Error();
        }
      } catch { throw error(400, "verification_failed", "Screen-lock verification was not completed."); }
      await db.runTransaction(async tx => {
        const currentVersion = versionOf(await tx.get(resetRef(uid)), uid);
        if (currentVersion !== version) throw error(409, "retry", "Screen lock changed. Sign in again and retry.");
        const s = await tx.get(ref);
        const latest = s.exists ? unpack(id, s.data()) : { uid, origin, credentials: [] };
        if (latest.uid !== uid || latest.origin !== origin) throw error(503, "storage_unavailable", "Invalid screen-lock record.");
        if (registration) {
          // An existing account may add a device only after a previously
          // registered screen lock has been verified, even if two starts raced.
          if (latest.credentials.length && !await sessionValid(b.session, uid, origin, currentVersion, false))
            throw error(409, "screen_lock_required", "Verify your existing screen lock before adding another device.");
          const c = verified.registrationInfo.credential;
          if (latest.credentials.length >= 8 || latest.credentials.some(x => x.id === c.id))
            throw error(409, "duplicate", "This screen lock is already registered.");
          latest.credentials.push({ id: c.id, publicKey: Buffer.from(c.publicKey).toString("base64url"),
            counter: c.counter, transports: c.transports || ["internal"], addedAt: Date.now() });
        } else {
          const c = latest.credentials.find(x => x.id === b.response.id);
          const before = record.credentials.find(x => x.id === b.response.id);
          if (!c || !before || c.counter !== before.counter || c.publicKey !== before.publicKey)
            throw error(409, "retry", "Verification changed. Try again.");
          c.counter = verified.authenticationInfo.newCounter;
        }
        tx.set(ref, pack(id, latest));
      });
      return res.json(issue(uid, origin, version));
    }).catch(next);
  });
  router.use((err, _req, res, _next) => {
    res.status(err.status || 503).json({ code: err.code || "unavailable", error: err.status ? err.message : "Screen-lock service is temporarily unavailable." });
  });
  return router;
};
