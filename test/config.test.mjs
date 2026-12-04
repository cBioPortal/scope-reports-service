import { test } from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/config.mjs";

const REQUIRED = {
  SUPABASE_URL: "https://p.supabase.co",
  SUPABASE_PUBLISHABLE_KEY: "pk",
  REPORTS_BUCKET: "msk-scope-reports",
  ALLOWED_ORIGINS: "https://scope.mskcc.org",
};

test("applies defaults", () => {
  assert.deepEqual(loadConfig(REQUIRED), {
    port: 8080,
    supabaseUrl: "https://p.supabase.co",
    publishableKey: "pk",
    bucket: "msk-scope-reports",
    region: "us-east-1",
    allowedOrigins: ["https://scope.mskcc.org"],
    urlTtlSeconds: 300,
    accessCacheSeconds: 60,
  });

  const custom = loadConfig({
    ...REQUIRED,
    PORT: "9000",
    AWS_REGION: "us-west-2",
    URL_TTL_SECONDS: "120",
    ACCESS_CACHE_SECONDS: "0",
  });
  assert.equal(custom.port, 9000);
  assert.equal(custom.region, "us-west-2");
  assert.equal(custom.urlTtlSeconds, 120);
  assert.equal(custom.accessCacheSeconds, 0);
});

test("throws naming every missing required variable", () => {
  assert.throws(
    () => loadConfig({ SUPABASE_URL: "https://p.supabase.co", ALLOWED_ORIGINS: " " }),
    (error) =>
      /SUPABASE_PUBLISHABLE_KEY/.test(error.message) &&
      /REPORTS_BUCKET/.test(error.message) &&
      /ALLOWED_ORIGINS/.test(error.message) &&
      !/SUPABASE_URL\b/.test(error.message),
  );
});

test("rejects a number setting that is not a whole number", () => {
  assert.throws(() => loadConfig({ ...REQUIRED, URL_TTL_SECONDS: "five" }), /URL_TTL_SECONDS/);
});

test("splits and trims ALLOWED_ORIGINS", () => {
  const config = loadConfig({ ...REQUIRED, ALLOWED_ORIGINS: " https://scope.mskcc.org , http://localhost:8084,," });
  assert.deepEqual(config.allowedOrigins, ["https://scope.mskcc.org", "http://localhost:8084"]);
});
