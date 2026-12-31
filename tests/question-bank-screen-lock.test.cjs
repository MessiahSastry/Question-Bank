"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), crypto = require("node:crypto");
const { createRequire } = require("node:module");
const dep = createRequire(require.resolve("../descriptive-review-functions/package.json"));
const express = dep("express"), { encodeCBOR } = dep("@levischuck/tiny-cbor");
const createRouter = require("../descriptive-review-functions/screen-lock.cjs");
const { sealBox } = require("../descriptive-review/core.cjs");
const b64 = x => Buffer.from(x).toString("base64url");
const sha = x => crypto.createHash("sha256").update(x).digest();
const origin = "https://messiahsastry.github.io";
function fakeDB() {
  const data = new Map();
  const collection = name => ({ doc(id) {
    const key = name + "/" + id;
    return { id, async get() { const v = data.get(key); return { exists: v !== undefined, data: () => structuredClone(v) }; },
      async set(v) { data.set(key, structuredClone(v)); }, _key: key };
  } });
  return { collection, async runTransaction(fn) {
    const changes = []; const tx = {
      get: r => r.get(), delete: r => changes.push(() => data.delete(r._key)),
      set: (r, v) => changes.push(() => data.set(r._key, structuredClone(v)))
    };
    const result = await fn(tx); changes.forEach(f => f()); return result;
  } };
}
test("screen lock verifies school identity, user verification, origin, replay and signed sessions", async () => {
  const users = {
    fresh: { uid: "teacher1", email: "teacher@stpatricksschool.com", auth_time: Math.floor(Date.now()/1000), firebase: {sign_in_provider:"password"} },
    old: { uid: "teacher1", email: "teacher@stpatricksschool.com", auth_time: 1, firebase: {sign_in_provider:"password"} },
    other: { uid: "teacher2", email: "other@stpatricksschool.com", auth_time: Math.floor(Date.now()/1000), firebase: {sign_in_provider:"password"} },
    owner: { uid: "owner", email: "messiah.sastry@stpatricksschool.com", auth_time: 1, firebase: {sign_in_provider:"password"} },
    adminFresh: { uid: "owner", email: "messiah.sastry@stpatricksschool.com", auth_time: Math.floor(Date.now()/1000), firebase: {sign_in_provider:"password"} },
    mailGood: { uid: "teacher1", email: "teacher@stpatricksschool.com", email_verified: true, auth_time: Math.floor(Date.now()/1000) },
    mailBad: { uid: "teacher2", email: "other@stpatricksschool.com", email_verified: true, auth_time: Math.floor(Date.now()/1000) },
    outsider: { uid: "outsider", email: "x@example.org", auth_time: Math.floor(Date.now()/1000), firebase: {sign_in_provider:"password"} },
  };
  let emailVerified = true;
  const admin = { auth: () => ({
    async verifyIdToken(t) { if (!users[t]) throw Error(); return users[t]; },
    async getUser(uid) { return { uid, email: Object.values(users).find(u => u.uid === uid).email, disabled: false, emailVerified }; },
    async getUserByEmail(email) {
      const u = Object.values(users).find(x => x.email === email);
      if (!u) throw Object.assign(Error("not found"), { code: "auth/user-not-found" });
      return { uid: u.uid, email: u.email, disabled: false };
    }
  }) };
  const app = express(); app.use(express.json());
  let exchanges = 0;
  const fetchImpl = async (url, opts) => {
    assert(!url.includes("?key="));
    assert.equal(opts.headers.Authorization,"Bearer test-access");
    const b=JSON.parse(opts.body);
    if (b.email==="nonexistent-probe@example.invalid")
      return {ok:false,status:400,json:async()=>({error:{message:"INVALID_OOB_CODE"}})};
    exchanges++;
    assert.equal(b.email,"teacher@stpatricksschool.com");
    return { ok:true, json:async()=>({idToken:b.oobCode[0]==="a"?"mailGood":"mailBad",isNewUser:false}) };
  };
  app.use("/lock", createRouter({ express, admin, db: fakeDB(), secret: "synthetic-test-secret", sealBox,
    accessTokenProvider:async()=>({access_token:"test-access"}), fetchImpl }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise(r => server.once("listening", r));
  const url = "http://127.0.0.1:" + server.address().port + "/lock";
  const call = async (action, fields={}, token="fresh", o=origin) => {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type":"application/json", Authorization:"Bearer "+token, Origin:o }, body:JSON.stringify({action,...fields}) });
    return { status:r.status, body:await r.json() };
  };
  try {
    assert.equal((await call("status", {}, "bad")).status,401);
    assert.equal((await call("status", {}, "outsider")).status,403);
    assert.equal((await call("status", {}, "owner")).body.screenLockExempt,true);
    assert.equal((await call("status", {email:"messiah.sastry@stpatricksschool.com"}, "other")).body.screenLockExempt,false);
    assert.equal((await call("status", {}, "fresh", "https://evil.example")).status,403);
    // A valid, already signed-in school session can enroll its first screen lock
    // without asking for the school password again.
    assert.equal((await call("register-start", {}, "old")).status,200);
    assert.equal((await call("status")).body.registered,false);
    const start=await call("register-start", {}, "old"); assert.equal(start.status,200);
    assert.equal(start.body.options.authenticatorSelection.userVerification,"required");
    const { publicKey, privateKey }=crypto.generateKeyPairSync("ec",{namedCurve:"prime256v1"});
    const jwk=publicKey.export({format:"jwk"}), cred=crypto.randomBytes(32), cid=b64(cred), rp=sha("messiahsastry.github.io");
    const cose=Buffer.from(encodeCBOR(new Map([[1,2],[3,-7],[-1,1],[-2,Buffer.from(jwk.x,"base64url")],[-3,Buffer.from(jwk.y,"base64url")]])));
    const reg=(challenge,flags) => {
      const len=Buffer.alloc(2);len.writeUInt16BE(cred.length);
      const auth=Buffer.concat([rp,Buffer.from([flags]),Buffer.alloc(4),Buffer.alloc(16),len,cred,cose]);
      return {id:cid,rawId:cid,type:"public-key",clientExtensionResults:{},authenticatorAttachment:"platform",response:{
        clientDataJSON:b64(JSON.stringify({type:"webauthn.create",challenge,origin,crossOrigin:false})),
        attestationObject:b64(encodeCBOR(new Map([["fmt","none"],["attStmt",new Map()],["authData",auth]]))),transports:["internal"]}};
    };
    assert.notEqual((await call("register-finish",{nonce:start.body.nonce,response:reg(start.body.options.challenge,0x41)})).status,200);
    const s2=await call("register-start");
    const done=await call("register-finish",{nonce:s2.body.nonce,response:reg(s2.body.options.challenge,0x45)});
    assert.equal(done.status,200,JSON.stringify(done.body)); assert.ok(done.body.session);
    assert.equal((await call("status")).body.registered,true);
    // A remembered Firebase session alone must not replace an existing lock.
    assert.equal((await call("register-start", {}, "old")).body.code,"screen_lock_required");
    assert.equal((await call("register-start",{session:done.body.session},"old")).status,200);
    assert.equal((await call("register-start",{session:done.body.session+"x"})).body.code,"screen_lock_required");
    assert.equal((await call("status",{},"other")).body.registered,false);
    assert.equal((await call("session",{session:done.body.session})).body.valid,true);
    assert.equal((await call("session",{session:done.body.session},"other")).body.valid,false);
    assert.equal((await call("session",{session:done.body.session+"x"})).body.valid,false);
    const auth=(challenge,flags,count,orig=origin)=>{
      const n=Buffer.alloc(4);n.writeUInt32BE(count);
      const a=Buffer.concat([rp,Buffer.from([flags]),n]);
      const c=Buffer.from(JSON.stringify({type:"webauthn.get",challenge,origin:orig,crossOrigin:false}));
      return {id:cid,rawId:cid,type:"public-key",clientExtensionResults:{},response:{
        authenticatorData:b64(a),clientDataJSON:b64(c),signature:b64(crypto.sign("sha256",Buffer.concat([a,sha(c)]),privateKey))}};
    };
    let a=await call("auth-start"); assert.equal(a.body.options.userVerification,"required");
    assert.notEqual((await call("auth-finish",{nonce:a.body.nonce,response:auth(a.body.options.challenge,1,1)})).status,200);
    a=await call("auth-start");
    const good=await call("auth-finish",{nonce:a.body.nonce,response:auth(a.body.options.challenge,5,1)});
    assert.equal(good.status,200,JSON.stringify(good.body));assert.ok(good.body.session);
    assert.notEqual((await call("auth-finish",{nonce:a.body.nonce,response:auth(a.body.options.challenge,5,1)})).status,200);
    a=await call("auth-start");
    assert.notEqual((await call("auth-finish",{nonce:a.body.nonce,response:auth(a.body.options.challenge,5,2,"https://evil.example")})).status,200);
    const email = "teacher@stpatricksschool.com";
    const confirm={email,confirmEmail:email,confirmUid:"teacher1"};
    assert.equal((await call("email-link-start")).status,403);
    assert.equal((await call("admin-email-link-enable",confirm)).status,403);
    assert.equal((await call("admin-email-link-enable",confirm,"owner")).status,403);
    assert.equal((await call("admin-email-link-enable",{...confirm,confirmUid:"teacher2"},"adminFresh")).status,400);
    const enabled=await call("admin-email-link-enable",confirm,"adminFresh"); assert.equal(enabled.body.enabled,true,JSON.stringify(enabled));
    assert.equal((await call("status")).body.emailFallbackAllowed,true);
    assert.equal((await call("status",{},"other")).body.emailFallbackAllowed,false);
    assert.equal((await call("email-link-start",{},"other")).status,403);
    emailVerified=false;
    assert.equal((await call("email-link-finish",{oobCode:"a".repeat(30)})).body.code,"verify_email_first");
    assert.equal((await call("status")).body.emailVerified,false);
    emailVerified=true;
    assert.equal((await call("email-link-start")).body.verifyFirst,false);
    assert.equal((await call("email-link-start")).status,429);
    assert.equal((await call("email-link-finish",{oobCode:"b".repeat(30)})).status,400);
    const mail=await call("email-link-finish",{oobCode:"a".repeat(30)});
    assert.equal(mail.status,200,JSON.stringify(mail.body));
    assert.equal(mail.body.expiresIn,30*60*1000);
    assert.equal((await call("session",{session:mail.body.session})).body.valid,true);
    assert.equal((await call("register-start",{session:mail.body.session})).status,409,
      "email fallback must not authorize enrolling another passkey");
    assert.equal((await call("admin-email-link-disable",confirm,"adminFresh")).body.enabled,false);
    assert.equal((await call("session",{session:mail.body.session})).body.valid,false);
    assert.equal(exchanges,2);
    assert.equal((await call("admin-reset-lookup",{email})).status,403);
    assert.equal((await call("admin-reset-lookup",{email:"not-school@example.org"},"adminFresh")).status,400);
    assert.equal((await call("admin-reset-lookup",{email:"missing@stpatricksschool.com"},"adminFresh")).status,404);
    assert.equal((await call("admin-reset-lookup",{email:"messiah.sastry@stpatricksschool.com"},"adminFresh")).status,400);
    const lookup=await call("admin-reset-lookup",{email},"adminFresh");
    assert.equal(lookup.body.target.uid,"teacher1"); assert.equal(lookup.body.recentSignIn,true);
    assert.equal((await call("admin-reset-confirm",{email,confirmEmail:email,confirmUid:"teacher1"},"owner")).body.code,"recent_login_required");
    assert.equal((await call("admin-reset-confirm",{email,confirmEmail:email,confirmUid:"teacher2"},"adminFresh")).status,400);
    // Another account's registration must survive the reset.
    const os=await call("register-start",{},"other");
    const od=await call("register-finish",{nonce:os.body.nonce,response:reg(os.body.options.challenge,0x45)},"other");
    assert.equal(od.status,200,JSON.stringify(od.body));
    const stale=await call("auth-start");
    const reset=await call("admin-reset-confirm",{email,confirmEmail:email,confirmUid:"teacher1"},"adminFresh");
    assert.equal(reset.body.reset,true);
    const st=await call("status"); assert.equal(st.body.registered,false); assert.equal(st.body.freshLoginRequired,true);
    assert.equal((await call("session",{session:done.body.session})).body.valid,false);
    assert.equal((await call("register-start")).body.code,"fresh_login_required");
    assert.equal((await call("status",{},"other")).body.registered,true);
    assert.equal((await call("session",{session:od.body.session},"other")).body.valid,true);
    users.renewed={...users.fresh,auth_time:Math.floor(Date.now()/1000)+2};
    assert.equal((await call("status",{},"renewed")).body.freshLoginRequired,false);
    assert.equal((await call("auth-finish",{nonce:stale.body.nonce,response:auth(stale.body.options.challenge,5,2)},"renewed")).status,404);
    const replacement=await call("register-start",{},"renewed");
    assert.equal(replacement.status,200);
    assert.notEqual(replacement.body.options.user.id,start.body.options.user.id,
      "a reset must not reuse the stale platform passkey user handle");
    const replacementAgain=await call("register-start",{},"renewed");
    assert.equal(replacementAgain.body.options.user.id,replacement.body.options.user.id,
      "the handle stays stable until the next reset");
    const otherStart=await call("register-start",{session:od.body.session},"other");
    assert.equal(otherStart.status,200);
    assert.notEqual(otherStart.body.options.user.id,replacement.body.options.user.id);
  } finally { await new Promise(r=>server.close(r)); }
});
