import { GetObjectCommand, HeadObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

/** `Content-Disposition` for a download, safe for any file name (RFC 6266 / RFC 5987). */
export function contentDisposition(filename) {
  const fallback = filename.replace(/[^\x20-\x7e]|["\\]/g, "_");
  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

/**
 * Presigns short-lived GET links to report files at `<reportId>/<objectPath>` in the bucket.
 * S3 serves the bytes directly, so there is no size limit here.
 */
export function createSigner({ bucket, region, ttlSeconds, client = new S3Client({ region }) }) {
  return async function sign({ reportId, objectPath, downloadFilename }) {
    const command = new GetObjectCommand({
      Bucket: bucket,
      Key: `${reportId}/${objectPath}`,
      ...(downloadFilename ? { ResponseContentDisposition: contentDisposition(downloadFilename) } : {}),
    });
    return getSignedUrl(client, command, { expiresIn: ttlSeconds });
  };
}

/**
 * Checks that a report file exists (HeadObject). Used only for downloads: a presigned link to a
 * missing file would make the browser navigate the portal tab to S3's XML error page.
 * Resolves false for 404; other failures reject.
 */
export function createObjectChecker({ bucket, region, client = new S3Client({ region }) }) {
  return async function objectExists({ reportId, objectPath }) {
    try {
      await client.send(new HeadObjectCommand({ Bucket: bucket, Key: `${reportId}/${objectPath}` }));
      return true;
    } catch (error) {
      if (error?.name === "NotFound" || error?.$metadata?.httpStatusCode === 404) return false;
      throw error;
    }
  };
}
