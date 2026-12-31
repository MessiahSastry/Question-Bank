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

module.exports = function screenLockRouter({ express, admin, db, secret, sealBox }) {
  const router = express.Router();
  const box = sealBox("question-bank-screen-lock-v1\0" + (secret || ""));
  if (!secret) throw Error("Screen-lock secret is not configured.");
  const signingKey = crypto.createHash("sha256").update("qb-screen-session-v1\0" + secret).digest();
  const records = db.collection("campusQuestionBankPasskeysV1");
  const challenges = db.collection("campusQuestionBankChallengesV1");
  // A reset changes this account's version, invalidating previously issued
  // receipts and challenges even if a browser still has a copy.
  const resets = db.collection("campusQuestionBankScreenLockResetsV1");
  // One explicitly selected exception, never an administrator role.
  const directRef = db.collection("campusQuestionBankDirectAccessV1").doc("active");
  const readDirect = snap => {
    if (!snap.exists) return null;
    const v = unpack(directRef.id, snap.data());
    if (!v || typeof v.uid !== "string" || typeof v.email !== "string")
      throw error(503, "storage_unavailable", "Direct access state could not be verified.");
    return v;
  };
  const matchesDirect = (v, user) => !!v && v.uid === user.uid &&
    v.email === String(user.email || "").toLowerCase();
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
  const mac = payload => crypto.createHmac("sha256", signingKey).update(payload).digest("base64url");
  const issue = (uid, origin, version) => {
    const payload = Buffer.from(JSON.stringify({ uid, origin, version, exp: Date.now() + SESSION_MS, nonce: random() })).toString("base64url");
    return { session: payload + "." + mac(payload), expiresIn: SESSION_MS };
  };
  const sessionValid = (token, uid, origin, version) => {
    if (typeof token !== "string" || token.length > 1500) return false;
    const parts = token.split(".");
    if (parts.length !== 2 || !equal(mac(parts[0]), parts[1])) return false;
    try {
      const v = JSON.parse(Buffer.from(parts[0], "base64url").toString());
      return v.uid === uid && v.origin === origin && (v.version || 0) === version && Number.isSafeInteger(v.exp) && v.exp > Date.now();
    } catch { return false; }
  };
  router.use((req, res, next) => {
    res.set({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
    Promise.resolve().then(async () => {
      const origin = req.headers.origin;
      if (!ORIGINS.has(origin)) throw error(403, "origin", "This site is not authorized.");
      const bearer = /^Bearer (.+)$/.exec(req.headers.authorization || "");
      if (!bearer) throw error(401, "login_required", "Sign in with your school account.");
      let user;
      try {
        user = await admin.auth().verifyIdToken(bearer[1], true);
        const account = await admin.auth().getUser(user.uid);
        if (account.disabled || !user.email || account.email.toLowerCase() !== user.email.toLowerCase()) throw Error();
      } catch { throw error(401, "login_required", "Your school sign-in has expired."); }
      if (!String(user.email).toLowerCase().endsWith("@stpatricksschool.com"))
        throw error(403, "school_account", "Use your school account.");
      req.schoolUser = user; req.schoolOrigin = origin; next();
    }).catch(next);
  });
  router.post("/", (req, res, next) => {
    Promise.resolve().then(async () => {
      const user = req.schoolUser, uid = user.uid, origin = req.schoolOrigin, rpID = new URL(origin).hostname;
      const b = req.body || {}, action = b.action, id = recordId(uid, origin), ref = records.doc(id);
      if (action === "admin-direct-access-enable" || action === "admin-direct-access-disable") {
        if (!isInCharge(user) || !recentAdmin(user))
          throw error(403, "recent_admin_required", "Verify your administrator sign-in first.");
        const target = await resetTarget(b);
        if (target.uid === uid || b.confirmUid !== target.uid ||
            String(b.confirmEmail || "").toLowerCase() !== target.email)
          throw error(400, "confirmation", "Confirm the exact school account first.");
        await db.runTransaction(async tx => {
          const current = readDirect(await tx.get(directRef));
          if (current && current.uid !== target.uid)
            throw error(409, "direct_in_use", "Another account already has direct access. Remove that exception first.");
          if (action === "admin-direct-access-disable") {
            if (current) tx.delete(directRef);
          } else {
            tx.set(directRef, pack(directRef.id, { uid: target.uid, email: target.email,
              enabledBy: uid, enabledAt: Date.now() }));
          }
        });
        return res.json({ enabled: action === "admin-direct-access-enable", email: target.email });
      }
      if (action === "admin-reset-lookup" || action === "admin-reset-confirm") {
        if (!isInCharge(user)) throw error(403, "admin_required", "School administrator access is required.");
        const target = await resetTarget(b);
        if (target.uid === uid) throw error(400, "admin_account", "This account cannot be reset here.");
        if (action === "admin-reset-lookup") {
          const direct = readDirect(await directRef.get());
          return res.json({ target, recentSignIn: recentAdmin(user), directAccessEnabled: matchesDirect(direct, target) });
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
      if (action === "session") return res.json({ valid: !freshLoginRequired && sessionValid(b.session, uid, origin, version) });
      const snap = await ref.get();
      const record = snap.exists ? unpack(id, snap.data()) : { uid, origin, credentials: [] };
      if (record.uid !== uid || record.origin !== origin) throw error(503, "storage_unavailable", "Invalid screen-lock record.");
      // recentPassword is a compatibility flag for cached older clients. No
      // password reauthentication is requested for an already valid school session.
      if (action === "status") {
        const direct = readDirect(await directRef.get());
        return res.json({ registered: record.credentials.length > 0, recentPassword: true,
          screenLockExempt: isInCharge(user) || matchesDirect(direct, user),
          isSchoolAdmin: isInCharge(user), freshLoginRequired });
      }
      if (freshLoginRequired) throw error(401, "fresh_login_required", "Sign in again to set up a new Question Bank screen lock.");
      const registration = action === "register-start" || action === "register-finish";
      const authentication = action === "auth-start" || action === "auth-finish";
      if (!registration && !authentication) throw error(400, "action", "Unknown screen-lock action.");
      if (registration && record.credentials.length && !sessionValid(b.session, uid, origin, version))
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
          if (latest.credentials.length && !sessionValid(b.session, uid, origin, currentVersion))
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
