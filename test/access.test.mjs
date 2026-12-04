import { test } from "node:test";
import assert from "node:assert/strict";
import { createAccessChecker, UpstreamError } from "../src/access.mjs";

const SUPABASE_URL = "https://p.supabase.co";

function stubFetch(responder) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), headers: init?.headers ?? {} });
    return responder(String(url), init);
  };
  return { fetchImpl, calls };
}

const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function checker({ responder, now = () => 0, cacheSeconds = 60 }) {
  const { fetchImpl, calls } = stubFetch(responder);
  const checkAccess = createAccessChecker({
    supabaseUrl: SUPABASE_URL,
    publishableKey: "pk",
    cacheSeconds,
    fetchImpl,
    now,
  });
  return { checkAccess, calls };
}

test("sends the user token and publishable key to the reports query", async () => {
  const { checkAccess, calls } = checker({ responder: () => json(200, [{ id: "report_res0_3" }]) });

  await checkAccess("tok", "report_res0_3");

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://p.supabase.co/rest/v1/reports?id=eq.report_res0_3&select=id");
  const headers = new Headers(calls[0].headers);
  assert.equal(headers.get("authorization"), "Bearer tok");
  assert.equal(headers.get("apikey"), "pk");
});

test("one row is allowed, an empty list is denied, 401 is unauthenticated", async () => {
  const byToken = {
    member: () => json(200, [{ id: "r1" }]),
    outsider: () => json(200, []),
    expired: () => json(401, { message: "JWT expired" }),
  };
  const { checkAccess } = checker({
    responder: (url, init) => byToken[new Headers(init.headers).get("authorization").slice(7)](),
  });

  assert.equal(await checkAccess("member", "r1"), "allowed");
  assert.equal(await checkAccess("outsider", "r1"), "denied");
  assert.equal(await checkAccess("expired", "r1"), "unauthenticated");
});

test("caches allowed and denied for cacheSeconds per token and report", async () => {
  let clock = 0;
  const { checkAccess, calls } = checker({
    now: () => clock,
    responder: (url) => json(200, url.includes("eq.denied") ? [] : [{ id: "r1" }]),
  });

  assert.equal(await checkAccess("tok", "r1"), "allowed");
  assert.equal(await checkAccess("tok", "denied"), "denied");
  assert.equal(calls.length, 2);

  clock = 59_000;
  assert.equal(await checkAccess("tok", "r1"), "allowed");
  assert.equal(await checkAccess("tok", "denied"), "denied");
  assert.equal(calls.length, 2, "a second call within 60 s makes no fetch");

  await checkAccess("tok", "r2");
  assert.equal(calls.length, 3, "another report id refetches");
  await checkAccess("other-token", "r1");
  assert.equal(calls.length, 4, "another token refetches");

  clock = 61_000;
  await checkAccess("tok", "r1");
  assert.equal(calls.length, 5, "a call at 61 s refetches");
});

test("does not cache unauthenticated or upstream errors", async () => {
  let status = 401;
  const { checkAccess, calls } = checker({ responder: () => json(status, status === 200 ? [] : {}) });

  assert.equal(await checkAccess("tok", "r1"), "unauthenticated");
  assert.equal(await checkAccess("tok", "r1"), "unauthenticated");
  assert.equal(calls.length, 2);

  status = 503;
  await assert.rejects(checkAccess("tok", "r1"), UpstreamError);
  status = 200;
  assert.equal(await checkAccess("tok", "r1"), "denied");
  assert.equal(calls.length, 4);
});

test("throws UpstreamError on 500 and on a network failure", async () => {
  const { checkAccess: on500 } = checker({ responder: () => json(500, { message: "boom" }) });
  await assert.rejects(on500("tok", "r1"), UpstreamError);

  const { checkAccess: offline } = checker({
    responder: () => {
      throw new TypeError("fetch failed");
    },
  });
  await assert.rejects(offline("tok", "r1"), UpstreamError);
});
