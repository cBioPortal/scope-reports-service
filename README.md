# scope-reports-service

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
| `GET /files/<reportId>/<path>?download=<filename>` | the same, but the link makes S3 send `Content-Disposition: attachment` with that file name. The service first checks that the file exists (S3 `HeadObject`) and answers `404` if it doesn't, so the browser never lands on S3's error page |
| `OPTIONS *` | `204`, with CORS headers only for an allowed origin |

**Path rules:**
- `<reportId>` must match `[a-z0-9_-]+`.
- A path ending in `/`, or a bare report id, means `index.html`.
- `..`, `.`, empty segments and encoded slashes are rejected.
- `src/report-path.mjs` implements these. They match the portal's service worker (`public/report-sw-lib.js` in [cancer-cell-portal](https://github.com/knowledgesystems/cancer-cell-portal)), so keep the two in step. This copy is the one that decides access.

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
npm ci
npm test

SUPABASE_URL=https://<project>.supabase.co SUPABASE_PUBLISHABLE_KEY=<key> \
REPORTS_BUCKET=msk-scope-reports ALLOWED_ORIGINS=http://localhost:8084 \
npm start
```

## Image

`.github/workflows/image.yml` runs the tests on every push and pull request. On `main` it also
builds `ghcr.io/cbioportal/scope-reports-service:sha-<7-char sha>` for `linux/amd64` and
`linux/arm64` and pushes it. The run summary shows the digest.

To deploy a new version, pin the new tag and digest in the Deployment, which lives in
`knowledgesystems-k8s-deployment`
(`argocd/aws/203403084713/clusters/cbioportal-prod/apps/cell-explorer/scope-reports-deployment.yaml`).

```sh
docker build -t scope-reports-service:local .
```

## Where this fits

The scope portal (https://scope.mskcc.org) code is
[knowledgesystems/cancer-cell-portal](https://github.com/knowledgesystems/cancer-cell-portal).
- Its service worker (`public/report-sw.js`) calls `/files/...` for every report file.
- Its report page calls `?download=` for download links.
- Its `yarn publish-report` and `yarn migrate-reports` upload report files to the bucket.
