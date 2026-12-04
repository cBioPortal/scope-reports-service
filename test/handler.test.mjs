import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createHandler } from "../src/handler.mjs";
import { UpstreamError } from "../src/access.mjs";

const LISTED = "https://scope.mskcc.org";
const SIGNED = "https://msk-scope-reports.s3.us-east-1.amazonaws.com/r1/x?X-Amz-Signature=sig";

// Per-test behavior, swapped by each test.
let decide;
let signCalls;
let accessCalls;
let logs;
let existsCalls;
let present;
let server;

function reset(decision = "allowed") {
  decide = async () => decision;
  signCalls = [];
  accessCalls = [];
  logs = [];
  existsCalls = [];
  present = async () => true;
}

before(async () => {
  reset();
  const handler = createHandler({
    allowedOrigins: [LISTED, "http://localhost:8084"],
    checkAccess: async (token, reportId) => {
      accessCalls.push({ token, reportId });
      return decide(token, reportId);
    },
    sign: async (args) => {
      signCalls.push(args);
      return SIGNED;
    },
    objectExists: async (args) => {
      existsCalls.push(args);
      return present(args);
    },
    urlTtlSeconds: 300,
    log: (entry) => logs.push(entry),
  });
  server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
});

after(() => new Promise((resolve) => server.close(resolve)));

// Raw request, so paths like /files/r1/../x reach the server unnormalized.
function request(path, { method = "GET", headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const { port } = server.address();
    const req = http.request({ host: "127.0.0.1", port, path, method, headers }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

const auth = { Authorization: "Bearer secret-token" };

test("healthz needs no token", async () => {
  reset();
  const res = await request("/healthz");
  assert.equal(res.status, 200);
  assert.equal(res.body, "ok");
  assert.match(res.headers["content-type"], /^text\/plain/);
  assert.equal(res.headers["cache-control"], "no-store");
});

test("returns 401 without a bearer token and never calls checkAccess", async () => {
  reset();
  for (const headers of [{}, { Authorization: "Basic abc" }, { Authorization: "Bearer " }]) {
    const res = await request("/files/r1/index.html", { headers });
    assert.equal(res.status, 401);
    assert.deepEqual(JSON.parse(res.body), { error: "missing bearer token" });
  }
  assert.equal(accessCalls.length, 0);
});

test("returns 400 for ../ and for an invalid report id", async () => {
  reset();
  for (const path of ["/files/Bad!/x", "/files/r1/../x", "/files/r1/%2e%2e/x", "/files/"]) {
    const res = await request(path, { headers: auth });
    assert.equal(res.status, 400, path);
    assert.ok(JSON.parse(res.body).error, path);
  }
  assert.equal(accessCalls.length, 0);
});

test("maps unauthenticated to 401, denied to 404, UpstreamError to 502", async () => {
  reset("unauthenticated");
  assert.equal((await request("/files/r1/index.html", { headers: auth })).status, 401);

  reset("denied");
  const denied = await request("/files/r1/index.html", { headers: auth });
  assert.equal(denied.status, 404);
  assert.deepEqual(JSON.parse(denied.body), { error: "not found" });

  reset();
  decide = async () => {
    throw new UpstreamError("Supabase answered 503");
  };
  const upstream = await request("/files/r1/index.html", { headers: auth });
  assert.equal(upstream.status, 502);
  assert.equal(signCalls.length, 0);
});

test("returns the signed URL for an allowed report", async () => {
  reset("allowed");
  const res = await request("/files/r1/a%20b/c.csv", { headers: auth });

  assert.equal(res.status, 200);
  assert.match(res.headers["content-type"], /^application\/json/);
  assert.equal(res.headers["cache-control"], "no-store");
  assert.deepEqual(JSON.parse(res.body), { url: SIGNED, expiresIn: 300 });
  assert.deepEqual(accessCalls, [{ token: "secret-token", reportId: "r1" }]);
  assert.deepEqual(signCalls, [{ reportId: "r1", objectPath: "a b/c.csv" }]);
});

test("passes ?download through as downloadFilename", async () => {
  reset("allowed");
  await request(`/files/r1/data/t.csv?download=${encodeURIComponent("my table é.csv")}`, { headers: auth });
  assert.deepEqual(signCalls, [{ reportId: "r1", objectPath: "data/t.csv", downloadFilename: "my table é.csv" }]);
});

test("a folder path signs index.html", async () => {
  reset("allowed");
  await request("/files/r1/", { headers: auth });
  assert.deepEqual(signCalls, [{ reportId: "r1", objectPath: "index.html" }]);
});

test("echoes a listed origin and answers its preflight", async () => {
  reset("allowed");
  const get = await request("/files/r1/index.html", { headers: { ...auth, Origin: LISTED } });
  assert.equal(get.headers["access-control-allow-origin"], LISTED);
  assert.match(get.headers.vary, /Origin/);

  const preflight = await request("/files/r1/index.html", {
    method: "OPTIONS",
    headers: { Origin: LISTED, "Access-Control-Request-Method": "GET" },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers["access-control-allow-origin"], LISTED);
  assert.match(preflight.headers.vary, /Origin/);
  assert.equal(preflight.headers["access-control-allow-methods"], "GET");
  assert.equal(preflight.headers["access-control-allow-headers"], "Authorization");
  assert.equal(preflight.headers["access-control-max-age"], "600");
  assert.equal(accessCalls.length, 1, "only the GET checks access; the preflight does not");
});

test("does not reflect an unlisted origin", async () => {
  reset("allowed");
  const evil = { Origin: "https://evil.example" };
  for (const res of [
    await request("/files/r1/index.html", { headers: { ...auth, ...evil } }),
    await request("/files/r1/index.html", { method: "OPTIONS", headers: evil }),
  ]) {
    const corsHeaders = Object.keys(res.headers).filter((h) => h.startsWith("access-control-"));
    assert.deepEqual(corsHeaders, []);
  }
});

test("answers other methods with 405 and other paths with 404", async () => {
  reset("allowed");
  assert.equal((await request("/files/r1/index.html", { method: "POST", headers: auth })).status, 405);
  assert.equal((await request("/files/r1/index.html", { method: "DELETE", headers: auth })).status, 405);
  assert.equal((await request("/nope", { headers: auth })).status, 404);
  assert.equal(signCalls.length, 0);
});

test("logs without the token or URL", async () => {
  reset("allowed");
  await request("/files/r1/index.html", { headers: auth });

  assert.equal(logs.length, 1);
  assert.deepEqual(
    { ...logs[0], ms: 0 },
    { method: "GET", reportId: "r1", objectPath: "index.html", decision: "allowed", status: 200, ms: 0 },
  );
  assert.equal(typeof logs[0].ms, "number");
  const text = JSON.stringify(logs);
  assert.ok(!text.includes("secret-token"));
  assert.ok(!text.includes("X-Amz-Signature"));
});

test("a download of a missing file is 404, so the portal shows its message instead of S3's error page", async () => {
  reset("allowed");
  present = async () => false;

  const res = await request("/files/r1/data/gone.csv?download=gone.csv", { headers: { ...auth, Origin: LISTED } });

  assert.equal(res.status, 404);
  assert.deepEqual(JSON.parse(res.body), { error: "not found" });
  assert.equal(res.headers["access-control-allow-origin"], LISTED);
  assert.deepEqual(existsCalls, [{ reportId: "r1", objectPath: "data/gone.csv" }]);
  assert.equal(signCalls.length, 0);
  assert.equal(logs[0].decision, "missing");
});

test("checks that the file exists only for downloads, after the access check", async () => {
  reset("allowed");
  await request("/files/r1/index.html", { headers: auth });
  assert.equal(existsCalls.length, 0, "page loads don't pay for an extra S3 call");

  reset("denied");
  await request("/files/r1/data/t.csv?download=t.csv", { headers: auth });
  assert.equal(existsCalls.length, 0, "no S3 call for someone without access");
});

test("a failed existence check is a 502", async () => {
  reset("allowed");
  present = async () => {
    throw new Error("S3 unreachable");
  };
  const res = await request("/files/r1/data/t.csv?download=t.csv", { headers: auth });
  assert.equal(res.status, 502);
  assert.equal(signCalls.length, 0);
});

test("CORS headers are on a 401, so the worker can read it and retry with a fresh token", async () => {
  reset("unauthenticated");
  const res = await request("/files/r1/index.html", { headers: { ...auth, Origin: LISTED } });
  assert.equal(res.status, 401);
  assert.equal(res.headers["access-control-allow-origin"], LISTED);
});
