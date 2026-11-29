import crypto from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
const AUTH = "https://auth.openai.com",
  RESOURCE = "https://api.openai.com/v1";
const SCOPES =
  "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const random = () => crypto.randomBytes(32).toString("base64url");
let discoveryCache;
async function discovery() {
  if (!discoveryCache) {
    const r = await fetch(AUTH + "/.well-known/openid-configuration", {
      signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) throw Error("OpenAI sign-in information is unavailable.");
    const d = await r.json();
    if (d.issuer !== AUTH || new URL(d.jwks_uri).origin !== AUTH)
      throw Error("Unexpected OpenAI identity configuration.");
    discoveryCache = d;
  }
  return discoveryCache;
}
async function tokens(form) {
  const r = await fetch(AUTH + "/api/accounts/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form),
    signal: AbortSignal.timeout(30000),
  });
  if (!r.ok)
    throw Error(
      "ChatGPT authorisation failed. Use Continue with ChatGPT to reconnect.",
    );
  return r.json();
}
export function beginSignIn(hostId, redirectUri, profile = null) {
  const state = random(),
    nonce = random(),
    verifier = random(),
    url = new URL(AUTH + "/api/accounts/authorize");
  const query = {
    client_id: profile?.client_id || "dynamic_agent_client",
    ext_agent_host_id: hostId,
    response_type: "code",
    redirect_uri: redirectUri,
    scope: SCOPES,
    resource: RESOURCE,
    state,
    nonce,
    code_challenge_method: "S256",
    code_challenge: crypto
      .createHash("sha256")
      .update(verifier)
      .digest("base64url"),
  };
  if (profile?.id_token) {
    query.id_token_hint = profile.id_token;
    if (profile.email) query.login_hint = profile.email;
  } else if (!profile)
    query.agent_name_hint = "Campus Connect Descriptive Review";
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  return {
    url: url.toString(),
    state,
    nonce,
    verifier,
    redirectUri,
    profile,
    createdAt: Date.now(),
  };
}
export async function finishSignIn(pending, query) {
  if (
    !pending ||
    Date.now() - pending.createdAt > 10 * 60000 ||
    query.get("state") !== pending.state
  )
    throw Error(
      "Sign-in attempt expired or did not match. Please start again.",
    );
  if (query.has("error"))
    throw Error(
      "ChatGPT sign-in was not authorised. No account was connected.",
    );
  const issued = query.get("client_id") || pending.profile?.client_id;
  if (
    !issued ||
    issued === "dynamic_agent_client" ||
    (pending.profile && issued !== pending.profile.client_id) ||
    !query.get("code")
  )
    throw Error("ChatGPT registration was incomplete.");
  const t = await tokens({
    grant_type: "authorization_code",
    client_id: issued,
    code: query.get("code"),
    code_verifier: pending.verifier,
    redirect_uri: pending.redirectUri,
    resource: RESOURCE,
  });
  const d = await discovery(),
    { payload } = await jwtVerify(
      t.id_token,
      createRemoteJWKSet(new URL(d.jwks_uri)),
      { issuer: AUTH, audience: issued },
    );
  if (
    payload.nonce !== pending.nonce ||
    !payload.sub ||
    (pending.profile && payload.sub !== pending.profile.subject)
  )
    throw Error("ChatGPT account identity could not be verified.");
  const scopes = String(t.scope || "").split(/\s+/);
  if (!scopes.includes("chatgpt.tokens.use.direct"))
    throw Error(
      "This account did not grant ChatGPT plan usage. Your school has not been charged through an API key.",
    );
  if (!t.access_token || !t.refresh_token)
    throw Error("ChatGPT did not return a renewable session.");
  return {
    ...t,
    client_id: issued,
    subject: payload.sub,
    email: payload.email || "",
    scopes,
    expiresAt: Date.now() + Number(t.expires_in || 3600) * 1000,
  };
}
export async function refresh(profile) {
  if (profile.expiresAt > Date.now() + 60000) return profile;
  const t = await tokens({
    grant_type: "refresh_token",
    client_id: profile.client_id,
    refresh_token: profile.refresh_token,
    resource: RESOURCE,
  });
  const scopes = t.scope ? String(t.scope).split(/\s+/) : profile.scopes;
  if (!t.access_token || !scopes.includes("chatgpt.tokens.use.direct"))
    throw Error("ChatGPT plan authorisation has expired. Please reconnect.");
  return {
    ...profile,
    ...t,
    scopes,
    expiresAt: Date.now() + Number(t.expires_in || 3600) * 1000,
  };
}
export async function revoke(profile) {
  const d = await discovery(),
    url = new URL(d.revocation_endpoint);
  if (url.origin !== AUTH) throw Error("Unexpected revocation endpoint.");
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      token: profile.refresh_token,
      token_type_hint: "refresh_token",
      client_id: profile.client_id,
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!r.ok)
    throw Error(
      "Remote sign-out was not confirmed. Disconnect this app in ChatGPT Settings.",
    );
}
export async function models(accessToken) {
  const r = await fetch(RESOURCE + "/models", {
    headers: { Authorization: "Bearer " + accessToken },
    signal: AbortSignal.timeout(30000),
  });
  if (!r.ok)
    throw Error(
      "ChatGPT model access is unavailable. Check your plan authorisation.",
    );
  const data = await r.json();
  return (data.models || [])
    .filter((m) => m.visibility === "list" && m.slug)
    .map((m) => ({ id: m.slug, name: m.display_name || m.slug }));
}
export async function readResponseStream(stream) {
  const decoder = new TextDecoder();
  let buffer = "",
    output = "",
    completed = false,
    terminal;
  function event(block) {
    const line = block
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trimStart())
      .join("\n");
    if (!line || line === "[DONE]") return;
    const e = JSON.parse(line);
    if (e.type === "response.output_text.delta") output += e.delta || "";
    if (["response.failed", "response.incomplete", "error"].includes(e.type))
      throw Error(
        "ChatGPT review did not complete: " +
          (e.response?.error?.code || e.error?.code || e.code || e.type),
      );
    if (e.type === "response.completed") {
      completed = true;
      terminal = e.response;
    }
  }
  for await (const chunk of stream) {
    buffer = (buffer + decoder.decode(chunk, { stream: true })).replace(
      /\r\n/g,
      "\n",
    );
    let n;
    while ((n = buffer.indexOf("\n\n")) >= 0) {
      event(buffer.slice(0, n));
      buffer = buffer.slice(n + 2);
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) event(buffer);
  if (!completed)
    throw Error("ChatGPT stream ended before the review completed.");
  if (!output && terminal?.output)
    output = terminal.output
      .flatMap((o) => o.content || [])
      .filter((c) => c.type === "output_text")
      .map((c) => c.text)
      .join("");
  return { output, usage: terminal?.usage || null };
}
export async function infer(accessToken, model, instructions, content) {
  const r = await fetch(RESOURCE + "/responses", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + accessToken,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      instructions,
      input: [{ role: "user", content }],
      store: false,
      stream: true,
    }),
    signal: AbortSignal.timeout(15 * 60000),
  });
  if (!r.ok) {
    let code = "http_" + r.status;
    try {
      const d = await r.json();
      code = d.error?.code || code;
    } catch {}
    throw Error(
      "ChatGPT request failed: " +
        code +
        ". Check your ChatGPT usage and connection.",
    );
  }
  const result = await readResponseStream(r.body);
  let value = result.output.trim();
  if (value.startsWith("```"))
    value = value.replace(/^```(?:json)?\s*/, "").replace(/\s*```$/, "");
  try {
    return { value: JSON.parse(value), usage: result.usage };
  } catch {
    throw Error(
      "ChatGPT returned an unreadable review format. No completed marks were saved.",
    );
  }
}
