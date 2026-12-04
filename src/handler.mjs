import { UpstreamError } from "./access.mjs";
import { parseReportFilePath } from "./report-path.mjs";

const FILES_PREFIX = "/files/";

/**
 * HTTP contract:
 *   GET /healthz                                   → 200 "ok" (no auth)
 *   GET /files/<reportId>/<path>[?download=<name>] → 200 {"url", "expiresIn"} | 400 | 401 | 404 | 502
 *   OPTIONS *                                      → 204 (CORS preflight for listed origins)
 */
export function createHandler({ allowedOrigins, checkAccess, sign, objectExists, urlTtlSeconds, log = () => {} }) {
  const origins = new Set(allowedOrigins);

  return async function handle(req, res) {
    const started = Date.now();
    // Split the raw URL by hand: new URL() would resolve "../" before we can reject it.
    const rawUrl = req.url ?? "/";
    const queryAt = rawUrl.indexOf("?");
    const rawPath = queryAt === -1 ? rawUrl : rawUrl.slice(0, queryAt);
    const query = new URLSearchParams(queryAt === -1 ? "" : rawUrl.slice(queryAt + 1));

    res.setHeader("Cache-Control", "no-store");
    const origin = req.headers.origin;
    if (origin && origins.has(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
    }
    res.setHeader("Vary", "Origin");

    const entry = { method: req.method, reportId: undefined, objectPath: undefined, decision: undefined };
    const finish = (status, body, contentType = "application/json") => {
      res.statusCode = status;
      if (body !== undefined) res.setHeader("Content-Type", contentType);
      res.end(body);
      if (rawPath !== "/healthz") log({ ...entry, status, ms: Date.now() - started });
    };
    const fail = (status, error, decision = error) => {
      entry.decision = decision;
      finish(status, JSON.stringify({ error }));
    };

    if (req.method === "OPTIONS") {
      if (origin && origins.has(origin)) {
        res.setHeader("Access-Control-Allow-Methods", "GET");
        res.setHeader("Access-Control-Allow-Headers", "Authorization");
        res.setHeader("Access-Control-Max-Age", "600");
      }
      entry.decision = "preflight";
      return finish(204);
    }

    if (rawPath === "/healthz") {
      if (req.method !== "GET" && req.method !== "HEAD") return fail(405, "method not allowed");
      return finish(200, "ok", "text/plain; charset=utf-8");
    }

    if (!rawPath.startsWith(FILES_PREFIX)) return fail(404, "not found", "no-route");
    if (req.method !== "GET") return fail(405, "method not allowed");

    const parsed = parseReportFilePath(rawPath.slice(FILES_PREFIX.length));
    if (!parsed) return fail(400, "invalid report path", "invalid-path");
    entry.reportId = parsed.reportId;
    entry.objectPath = parsed.objectPath;

    const authorization = req.headers.authorization ?? "";
    const token = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
    if (!token) return fail(401, "missing bearer token", "no-token");

    let decision;
    try {
      decision = await checkAccess(token, parsed.reportId);
    } catch (error) {
      if (error instanceof UpstreamError) return fail(502, "could not check report access", "upstream-error");
      return fail(500, "internal error", "error");
    }
    if (decision === "unauthenticated") return fail(401, "invalid or expired token", decision);
    if (decision !== "allowed") return fail(404, "not found", decision);

    const downloadFilename = query.get("download");
    if (downloadFilename) {
      // The browser navigates to a download link, so a missing file must fail here (the
      // portal shows its message) rather than land the user on S3's error page.
      let exists;
      try {
        exists = await objectExists({ reportId: parsed.reportId, objectPath: parsed.objectPath });
      } catch {
        return fail(502, "could not check the file", "exists-error");
      }
      if (!exists) return fail(404, "not found", "missing");
    }
    let url;
    try {
      url = await sign({
        reportId: parsed.reportId,
        objectPath: parsed.objectPath,
        ...(downloadFilename ? { downloadFilename } : {}),
      });
    } catch {
      return fail(500, "internal error", "sign-error");
    }
    entry.decision = decision;
    return finish(200, JSON.stringify({ url, expiresIn: urlTtlSeconds }));
  };
}
