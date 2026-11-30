"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict");
test("ChatGPT stream must reach response.completed, including split CRLF boundaries", async () => {
  const { readResponseStream } = await import(
    "../descriptive-review-worker/chatgpt.mjs"
  );
  async function* stream(text) {
    for (let i = 0; i < text.length; i += 3)
      yield Buffer.from(text.slice(i, i + 3));
  }
  const completed =
    "data: " +
    JSON.stringify({
      type: "response.output_text.delta",
      delta: '{"ok":true}',
    }) +
    "\r\n\r\ndata: " +
    JSON.stringify({
      type: "response.completed",
      response: { usage: { input_tokens: 1 } },
    }) +
    "\r\n\r\n";
  const value = await readResponseStream(stream(completed));
  assert.equal(value.output, '{"ok":true}');
  await assert.rejects(
    () =>
      readResponseStream(
        stream(
          'data: {"type":"response.output_text.delta","delta":"partial"}\n\n',
        ),
      ),
    /before the review completed/,
  );
  await assert.rejects(
    () =>
      readResponseStream(
        stream(
          'data: {"type":"response.failed","response":{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}}\n\n',
        ),
      ),
    /usage_limit_exceeded/,
  );
});
test("ChatGPT registration uses PKCE, state, nonce and persistent host ID, without an API key", async () => {
  const { beginSignIn } = await import(
    "../descriptive-review-worker/chatgpt.mjs"
  );
  const p = beginSignIn(
      "urn:uuid:test-host",
      "http://127.0.0.1:14551/auth/callback",
    ),
    u = new URL(p.url);
  assert.equal(u.origin, "https://auth.openai.com");
  assert.equal(u.searchParams.get("client_id"), "dynamic_agent_client");
  assert.equal(u.searchParams.get("ext_agent_host_id"), "urn:uuid:test-host");
  assert.equal(u.searchParams.get("code_challenge_method"), "S256");
  assert(u.searchParams.get("scope").includes("chatgpt.tokens.use.direct"));
  assert(p.state && p.nonce && p.verifier);
  const returning = beginSignIn(
    "urn:uuid:test-host",
    "http://127.0.0.1:14551/auth/callback",
    {
      client_id: "oaiapp_existing",
      id_token: "test-hint",
      email: "owner@example.test",
    },
  );
  assert.equal(
    new URL(returning.url).searchParams.get("client_id"),
    "oaiapp_existing",
  );
  assert(!new URL(returning.url).searchParams.has("agent_name_hint"));
});
test("ChatGPT callback verifies signature, audience, nonce, identity and granted plan scope", async () => {
  const { beginSignIn, finishSignIn } = await import(
    "../descriptive-review-worker/chatgpt.mjs"
  );
  const josePath = require.resolve("jose", {
      paths: [
        require("node:path").join(__dirname, "../descriptive-review-worker"),
      ],
    }),
    { generateKeyPair, exportJWK, SignJWT } = await import(josePath);
  const { privateKey, publicKey } = await generateKeyPair("RS256"),
    jwk = await exportJWK(publicKey);
  jwk.kid = "test-key";
  jwk.alg = "RS256";
  const oldFetch = global.fetch;
  let pending,
    override = {},
    scopes = "openid email resource.invoke chatgpt.tokens.use.direct";
  global.fetch = async (url) => {
    url = String(url);
    if (url.endsWith("/.well-known/openid-configuration"))
      return Response.json({
        issuer: "https://auth.openai.com",
        jwks_uri: "https://auth.openai.com/test-jwks",
      });
    if (url.endsWith("/test-jwks")) return Response.json({ keys: [jwk] });
    if (url.endsWith("/oauth/token")) {
      const jwt = await new SignJWT({
        sub: "account-owner",
        email: "owner@example.test",
        nonce: pending.nonce,
        ...override,
      })
        .setProtectedHeader({ alg: "RS256", kid: "test-key" })
        .setIssuer("https://auth.openai.com")
        .setAudience(override.aud || "oaiapp_test")
        .setExpirationTime("5m")
        .sign(privateKey);
      return Response.json({
        id_token: jwt,
        access_token: "test-only-access",
        refresh_token: "test-only-refresh",
        expires_in: 3600,
        scope: scopes,
      });
    }
    throw Error("Unexpected network request.");
  };
  try {
    pending = beginSignIn(
      "urn:uuid:test",
      "http://127.0.0.1:14551/auth/callback",
    );
    let q = new URLSearchParams({
      state: pending.state,
      code: "test-code",
      client_id: "oaiapp_test",
    });
    const p = await finishSignIn(pending, q);
    assert.equal(p.subject, "account-owner");
    assert.equal(p.client_id, "oaiapp_test");
    await assert.rejects(
      () =>
        finishSignIn(
          pending,
          new URLSearchParams({ ...Object.fromEntries(q), state: "wrong" }),
        ),
      /did not match/,
    );
    override = { nonce: "wrong" };
    await assert.rejects(
      () => finishSignIn(pending, q),
      /identity could not be verified/,
    );
    override = { aud: "different-client" };
    await assert.rejects(() => finishSignIn(pending, q));
    override = {};
    scopes = "openid email";
    await assert.rejects(
      () => finishSignIn(pending, q),
      /did not grant ChatGPT plan usage/,
    );
  } finally {
    global.fetch = oldFetch;
  }
});
test("review pipeline uses shared criteria and produces AI-only marking with one selected model", async () => {
  const { reviewJob } = await import("../descriptive-review-worker/review.mjs"),
    oldFetch = global.fetch,
    requests = [];
  const rubric = {
    maxTotal: 4,
    choiceGroups: [],
    questions: [
      {
        number: "1",
        question: "Explain A",
        maxMarks: 4,
        choiceGroup: null,
        criteria: "Four points",
      },
    ],
  };
  const outputs = [
    rubric,
    {
      answers: [
        {
          number: "1",
          studentWork: "A correct answer",
          pages: [1],
          unclear: false,
        },
      ],
      teacherMarks: [{ number: "1", marks: 2 }],
      missingOrUnreadablePages: [],
    },
    {
      questions: [
        {
          number: "1",
          counted: true,
          aiMarks: 3,
          pages: [1],
          reason: "Three points",
          evidence: "Correct answer",
        },
      ],
      summary: "Summary",
      strengths: ["Strength"],
      improvements: ["Improve"],
    },
    { correctionReview: ["Partial credit"], paperReview: ["Clear question"] },
  ];
  global.fetch = async (url, options) => {
    assert.equal(String(url), "https://api.openai.com/v1/responses");
    const body = JSON.parse(options.body);
    assert.equal(body.store, false);
    assert.equal(body.stream, true);
    assert(!("max_output_tokens" in body));
    requests.push(body);
    const value = outputs.shift();
    return new Response(
      "data: " +
        JSON.stringify({
          type: "response.output_text.delta",
          delta: JSON.stringify(value),
        }) +
        '\n\ndata: {"type":"response.completed","response":{}}\n\n',
      { headers: { "Content-Type": "text/event-stream" } },
    );
  };
  const call = async (route, body, binary) => {
    if (route.endsWith("/file")) {
      assert(binary);
      return Buffer.from("%PDF-test");
    }
    if (route.endsWith("/rubric")) return { rubric: body.rubric };
    throw Error("Unexpected school request.");
  };
  try {
    const result = await reviewJob({
      job: {
        id: "test-job",
        claim: "test-claim",
        paper: { rubric: null },
        pages: [{ type: "image/jpeg" }],
      },
      call,
      accessToken: async () => "test-only-oauth-token",
      model: "test-model",
    });
    assert.equal(result.questions[0].aiMarks, 3);
    assert.equal(result.questions[0].teacherMarks, null);
    assert.deepEqual(result.correctionReview, []);
    assert(requests.every((r) => r.model === "test-model"));
    assert.equal(requests.length, 4, "Teacher-like marking uses the existing request count");
    assert(requests.every((r) => r.instructions.includes("Avoid penalising the same underlying mistake repeatedly")));
    assert(requests.every((r) => r.instructions.includes("including answers not anticipated in the shared criteria")));
    assert.match(JSON.stringify(requests[0].input), /acceptable alternative methods/);
    assert.match(JSON.stringify(requests[1].input), /without silently correcting/);
    const gradingPrompt = JSON.stringify(requests[2].input);
    for (const phrase of ["MATHEMATICS", "SCIENCE", "LANGUAGES", "SOCIAL STUDIES", "previously saved rubric is indicative", "prevents a fair score", "no single error is penalised twice"])
      assert(gradingPrompt.includes(phrase), "Missing grading principle: " + phrase);
    assert(!JSON.stringify(requests[2].input).includes('"teacherMarks"'));
    assert.equal(outputs.length, 0);
  } finally {
    global.fetch = oldFetch;
  }
});
test("review-model selection never silently substitutes an unavailable model", async () => {
  const { chooseReviewModel } = await import("../descriptive-review-worker/review.mjs");
  const models = [{ id: "new-model" }, { id: "default-model" }];
  assert.equal(chooseReviewModel("new-model", models, "default-model"), "new-model");
  assert.equal(chooseReviewModel("", models, "default-model"), "default-model");
  assert.throws(() => chooseReviewModel("removed-model", models, "default-model"), /no longer available/);
});
