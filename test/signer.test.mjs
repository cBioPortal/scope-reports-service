import { test } from "node:test";
import assert from "node:assert/strict";
import { S3Client } from "@aws-sdk/client-s3";
import { contentDisposition, createSigner } from "../src/signer.mjs";

const client = new S3Client({
  region: "us-east-1",
  credentials: { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "secret" },
});
const sign = createSigner({ bucket: "msk-scope-reports", region: "us-east-1", ttlSeconds: 300, client });

test("presigns the decoded key with a 300 s expiry", async () => {
  const url = new URL(await sign({ reportId: "r1", objectPath: "data/my file+1 é.csv" }));

  assert.equal(url.host, "msk-scope-reports.s3.us-east-1.amazonaws.com");
  assert.equal(decodeURIComponent(url.pathname), "/r1/data/my file+1 é.csv");
  assert.equal(url.searchParams.get("X-Amz-Expires"), "300");
  assert.equal(url.searchParams.has("response-content-disposition"), false);
});

test("adds response-content-disposition only for downloads", async () => {
  const plain = new URL(await sign({ reportId: "r1", objectPath: "index.html" }));
  assert.equal(plain.searchParams.has("response-content-disposition"), false);

  const download = new URL(
    await sign({ reportId: "r1", objectPath: "data/table.csv", downloadFilename: "table.csv" }),
  );
  assert.equal(
    download.searchParams.get("response-content-disposition"),
    `attachment; filename="table.csv"; filename*=UTF-8''table.csv`,
  );
});

test("contentDisposition escapes quotes, backslashes, newlines and non-ASCII", () => {
  assert.equal(
    contentDisposition('a"b\\c\nd é.csv'),
    `attachment; filename="a_b_c_d _.csv"; filename*=UTF-8''a%22b%5Cc%0Ad%20%C3%A9.csv`,
  );
  assert.equal(
    contentDisposition("it's (1)*.csv"),
    `attachment; filename="it's (1)*.csv"; filename*=UTF-8''it%27s%20%281%29%2A.csv`,
  );
});
