// The same path rules as the scope portal's service worker (cancer-cell-portal,
// public/report-sw-lib.js parseReportPath); keep the two in step.
import { test } from "node:test";
import assert from "node:assert/strict";
import { REPORT_ID_RE, parseReportFilePath } from "../src/report-path.mjs";

test("maps a report folder to its index.html", () => {
  assert.deepEqual(parseReportFilePath("report_res0_3/"), { reportId: "report_res0_3", objectPath: "index.html" });
  assert.deepEqual(parseReportFilePath("report_res0_3"), { reportId: "report_res0_3", objectPath: "index.html" });
});

test("keeps nested paths and maps sub-folders to index.html", () => {
  assert.deepEqual(parseReportFilePath("abc/assets/app.js"), { reportId: "abc", objectPath: "assets/app.js" });
  assert.deepEqual(parseReportFilePath("abc/assets/"), { reportId: "abc", objectPath: "assets/index.html" });
});

test("decodes percent-encoded segments", () => {
  assert.deepEqual(parseReportFilePath("abc/my%20file.csv"), { reportId: "abc", objectPath: "my file.csv" });
});

test("rejects invalid ids and segments", () => {
  for (const rest of [
    "",
    "ABC/index.html",
    "a.b/index.html",
    "abc/../other/index.html",
    "abc/%2e%2e/other/index.html",
    "abc/./index.html",
    "abc//index.html",
    "abc/a%2Fb.html",
    "abc/%E0%A4%A.html",
  ]) {
    assert.equal(parseReportFilePath(rest), null, rest);
  }
});

test("REPORT_ID_RE accepts lowercase ids with digits, underscores and hyphens only", () => {
  assert.ok(REPORT_ID_RE.test("report_res0_3"));
  assert.ok(REPORT_ID_RE.test("a-b"));
  assert.ok(!REPORT_ID_RE.test("Report"));
  assert.ok(!REPORT_ID_RE.test(""));
});
