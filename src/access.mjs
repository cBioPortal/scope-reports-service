import { createHash } from "node:crypto";

const MAX_CACHE_ENTRIES = 10_000;

/** Supabase could not answer (network failure, or a status other than 200/401). */
export class UpstreamError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "UpstreamError";
  }
}

/**
 * Asks Supabase, as the user, whether they may see a report. Row-level security on `reports`
 * decides: one row back means allowed, none means denied (or the report doesn't exist).
 * This service holds no Supabase secret; it sends the user's own token and the publishable key.
 */
export function createAccessChecker({ supabaseUrl, publishableKey, cacheSeconds, fetchImpl = fetch, now = Date.now }) {
  const cache = new Map();
  const ttlMs = cacheSeconds * 1000;
  const base = supabaseUrl.replace(/\/+$/, "");

  return async function checkAccess(token, reportId) {
    const key = `${createHash("sha256").update(token).digest("hex")}:${reportId}`;
    const cached = cache.get(key);
    if (cached) {
      if (cached.expiresAt > now()) return cached.result;
      cache.delete(key);
    }

    const url = `${base}/rest/v1/reports?id=eq.${encodeURIComponent(reportId)}&select=id`;
    let response;
    try {
      response = await fetchImpl(url, {
        headers: { Authorization: `Bearer ${token}`, apikey: publishableKey, Accept: "application/json" },
      });
    } catch (error) {
      throw new UpstreamError("Supabase request failed", { cause: error });
    }

    if (response.status === 401) return "unauthenticated";
    if (response.status !== 200) {
      throw new UpstreamError(`Supabase answered ${response.status}`);
    }

    let rows;
    try {
      rows = await response.json();
    } catch (error) {
      throw new UpstreamError("Supabase sent a body that is not JSON", { cause: error });
    }
    if (!Array.isArray(rows)) throw new UpstreamError("Supabase sent an unexpected body");

    const result = rows.length > 0 ? "allowed" : "denied";
    if (cache.size >= MAX_CACHE_ENTRIES) cache.clear();
    cache.set(key, { result, expiresAt: now() + ttlMs });
    return result;
  };
}
