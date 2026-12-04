import http from "node:http";
import { createAccessChecker } from "./access.mjs";
import { loadConfig } from "./config.mjs";
import { createHandler } from "./handler.mjs";
import { createObjectChecker, createSigner } from "./signer.mjs";

const config = loadConfig(process.env);

const handler = createHandler({
  allowedOrigins: config.allowedOrigins,
  checkAccess: createAccessChecker({
    supabaseUrl: config.supabaseUrl,
    publishableKey: config.publishableKey,
    cacheSeconds: config.accessCacheSeconds,
  }),
  sign: createSigner({ bucket: config.bucket, region: config.region, ttlSeconds: config.urlTtlSeconds }),
  objectExists: createObjectChecker({ bucket: config.bucket, region: config.region }),
  urlTtlSeconds: config.urlTtlSeconds,
  log: (entry) => console.log(JSON.stringify(entry)),
});

const server = http.createServer(handler);
server.listen(config.port, () => {
  console.log(JSON.stringify({ msg: "listening", port: config.port, bucket: config.bucket }));
});

process.on("SIGTERM", () => {
  server.close(() => process.exit(0));
  // Don't hang on idle keep-alive connections.
  server.closeIdleConnections();
});
