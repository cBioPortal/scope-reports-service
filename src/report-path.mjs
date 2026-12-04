// Path rules for report files. These match the scope portal's service worker
// (cancer-cell-portal, public/report-sw-lib.js parseReportPath); keep the two in step.
// This copy is the one that counts for access: the service rejects anything it doesn't accept.

export const REPORT_ID_RE = /^[a-z0-9_-]+$/;

// "<reportId>/<path>" (the part after /files/, still percent-encoded) → { reportId, objectPath },
// or null if invalid. Folder paths (trailing slash or bare id) resolve to their index.html.
// Rejects "..", ".", empty segments and encoded slashes.
export function parseReportFilePath(rest) {
  if (typeof rest !== "string") return null;
  let segments;
  try {
    segments = rest.split("/").map(decodeURIComponent);
  } catch {
    return null;
  }
  const reportId = segments.shift();
  if (!REPORT_ID_RE.test(reportId ?? "")) return null;
  if (segments.length === 0) segments = ["index.html"];
  if (segments[segments.length - 1] === "") segments[segments.length - 1] = "index.html";
  for (const segment of segments) {
    if (segment === "" || segment === "." || segment === ".." || segment.includes("/")) return null;
  }
  return { reportId, objectPath: segments.join("/") };
}
