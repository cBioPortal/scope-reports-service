# scope-reports

A small service that lets signed-in scope portal users open report files stored in the
private S3 bucket `msk-scope-reports` (AWS account 890742576217).

For each file the portal's service worker needs, it:

1. Checks the user's Supabase token and asks Supabase, **as that user**, whether they may see
   the report (`GET /rest/v1/reports?id=eq.<id>&select=id`). Row-level security decides. The
   service holds no Supabase secret.
2. If allowed, returns a presigned S3 link that is valid for 5 minutes. The browser downloads the
   file straight from S3, so there is no size limit.

It runs on the cbioportal-prod cluster (namespace `cell-explorer`) as the ServiceAccount
`scope-reports`. That account maps to the IAM role
`arn:aws:iam::203403084713:role/userServiceRoleScopeReports`, which the bucket policy allows to
read. The infrastructure lives in `knowledgesystems-k8s-deployment`.

## HTTP contract

| Request | Response |
|---|---|
| `GET /healthz` | `200 ok`; no auth needed |
| `GET /files/<reportId>/<path>` with `Authorization: Bearer <supabase access token>` | `200 {"url": "<presigned S3 URL>", "expiresIn": 300}` |
| `GET /files/<reportId>/<path>?download=<filename>` | the same, but the link makes S3 send `Content-Disposition: attachment` with that file name |
| `OPTIONS *` | `204`, with CORS headers only for an allowed origin |

**Path rules:**
- `<reportId>` must match `[a-z0-9_-]+`.
- A path ending in `/`, or a bare report id, means `index.html`.
- `..` and empty segments are rejected.
- These are the same rules as `public/report-sw-lib.js`, which is shared with the service worker.

**Errors** come back as JSON `{"error": "..."}`:

| Status | Meaning |
|---|---|
| `400` | invalid path |
| `401` | missing, invalid or expired token |
| `404` | no access, or no such report; the two are deliberately indistinguishable |
| `405` | wrong method |
| `502` | Supabase unreachable |

**Every response:**
- carries `Cache-Control: no-store`
- echoes an allowed `Origin` with `Vary: Origin`, and never echoes any other origin

**Caching and logs:**
- Access decisions are cached for 60 s per (token hash, report).
- Each request is logged as one JSON line, without the token or the URL. `/healthz` isn't logged.

## Configuration

| Variable | Required | Default | |
|---|---|---|---|
| `SUPABASE_URL` | yes | | e.g. `https://<project>.supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` | yes | | the publishable (anon) key, not the service-role key |
| `REPORTS_BUCKET` | yes | | `msk-scope-reports` |
| `ALLOWED_ORIGINS` | yes | | comma-separated, e.g. `https://scope.mskcc.org,http://localhost:8084` |
| `PORT` | | `8080` | |
| `AWS_REGION` | | `us-east-1` | |
| `URL_TTL_SECONDS` | | `300` | presigned link lifetime |
| `ACCESS_CACHE_SECONDS` | | `60` | |

AWS credentials come from the default chain. On the cluster that's IRSA. Locally it's your
`AWS_PROFILE`, which needs read access to the bucket.

## Develop

```sh
cd scope-reports
npm ci
npm test

SUPABASE_URL=https://<project>.supabase.co SUPABASE_PUBLISHABLE_KEY=<key> \
REPORTS_BUCKET=msk-scope-reports ALLOWED_ORIGINS=http://localhost:8084 \
npm start
```

## Image

`.github/workflows/scope-reports-image.yml` tests and builds the image on every push that
touches this service. It pushes `ghcr.io/knowledgesystems/scope-reports:sha-<7-char sha>` for
`linux/amd64` and `linux/arm64`, and the run summary shows the digest.

Build it locally from the repo root. The image includes `public/report-sw-lib.js` and its loader
at their repo paths:

```sh
docker build -f scope-reports/Dockerfile -t scope-reports:local .
```
