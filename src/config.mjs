const REQUIRED = ["SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "REPORTS_BUCKET", "ALLOWED_ORIGINS"];

function wholeNumber(env, name, fallback) {
  const raw = env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  if (!/^\d+$/.test(raw.trim())) throw new Error(`${name} must be a whole number, got "${raw}"`);
  return Number(raw.trim());
}

/** Reads the service's settings from environment variables. */
export function loadConfig(env) {
  const missing = REQUIRED.filter((name) => !env[name] || env[name].trim() === "");
  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
  }

  const allowedOrigins = env.ALLOWED_ORIGINS.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (allowedOrigins.length === 0) {
    throw new Error("Missing required environment variables: ALLOWED_ORIGINS");
  }

  return {
    port: wholeNumber(env, "PORT", 8080),
    supabaseUrl: env.SUPABASE_URL.trim(),
    publishableKey: env.SUPABASE_PUBLISHABLE_KEY.trim(),
    bucket: env.REPORTS_BUCKET.trim(),
    region: env.AWS_REGION?.trim() || "us-east-1",
    allowedOrigins,
    urlTtlSeconds: wholeNumber(env, "URL_TTL_SECONDS", 300),
    accessCacheSeconds: wholeNumber(env, "ACCESS_CACHE_SECONDS", 60),
  };
}
