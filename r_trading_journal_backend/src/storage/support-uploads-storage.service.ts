import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NodeHttpHandler } from '@smithy/node-http-handler';
import {
  GetObjectCommand,
  NoSuchKey,
  NotFound,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

export interface PutObjectParams {
  key: string;
  body: Buffer;
  /** Sniffed server-side. Never the client's declared Content-Type. */
  contentType: string;
  /**
   * Download name offered if the object is ever opened by navigation. Not the
   * uploader's file name — that is untrusted and never stored.
   */
  downloadFilename: string;
}

/**
 * Object storage for Help & Feedback screenshots.
 *
 * Why object storage and not a Postgres `bytea` column: it keeps multi-MiB blobs
 * out of the row store and out of every `pg_dump` (the cost is one dependency,
 * `@aws-sdk/client-s3`, and five env vars). The upload goes THROUGH the API, not
 * a browser presigned PUT, so every object is size- and content-checked before
 * it exists. A Docker volume was rejected (it would be user data outside the
 * backup job). The object key is `support/<YYYYMM>/<uuid>.<ext>`, never taken
 * from the client file name.
 *
 * Accepted residuals: a failed PutObject does not prove the object is absent (a
 * timeout can hide a committed write), and a DB failure after a good upload
 * leaves one object no row points to. Nothing deletes objects yet; the bucket
 * lifecycle rule in DEPLOY.md §7d is the backstop until the retention cron in
 * TODO.md ships. Each in-flight upload holds up to 5 MiB of heap (about 30 s if
 * the bucket stalls), limited only per user; accepted at the ~100 concurrent
 * user target.
 *
 * Named for the bucket it owns rather than as generic "object storage",
 * because that is the boundary that actually holds: the credentials, the
 * bucket and the lifecycle are all support-specific. A future second consumer
 * should get its OWN service and its OWN scoped bucket — sharing this one
 * would either undo the per-bucket credential scoping, or
 * force a bucket/credential parameter onto every call, which is the
 * options-flag smell `.agent/rules/technical-best-practises.md` warns about.
 *
 * Configuration is env-driven, and the bucket is deliberately SEPARATE from
 * the one `scripts/pg-backup.sh` writes encrypted database dumps to, with its
 * own scoped credentials:
 *
 *   SUPPORT_UPLOADS_S3_ENDPOINT    (e.g. https://<account>.r2.cloudflarestorage.com)
 *   SUPPORT_UPLOADS_S3_BUCKET
 *   SUPPORT_UPLOADS_S3_ACCESS_KEY
 *   SUPPORT_UPLOADS_S3_SECRET_KEY
 *   SUPPORT_UPLOADS_S3_REGION      (optional; default "auto", which is R2's)
 *
 * If ANY of the required four is unset the service reports `isConfigured`
 * false and refuses to store anything. It never silently no-ops: callers are
 * expected to branch on `isConfigured` and tell the user their attachment was
 * not saved. That keeps local dev working without credentials while making the
 * degraded state visible rather than mysterious.
 */
@Injectable()
export class SupportUploadsStorageService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(SupportUploadsStorageService.name);
  private client: S3Client | null = null;
  private bucket: string | null = null;

  constructor(private readonly config: ConfigService) {}

  onModuleInit(): void {
    const endpoint = this.config.get<string>('SUPPORT_UPLOADS_S3_ENDPOINT');
    const bucket = this.config.get<string>('SUPPORT_UPLOADS_S3_BUCKET');
    const accessKeyId = this.config.get<string>(
      'SUPPORT_UPLOADS_S3_ACCESS_KEY',
    );
    const secretAccessKey = this.config.get<string>(
      'SUPPORT_UPLOADS_S3_SECRET_KEY',
    );

    if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
      this.logger.warn(
        'SUPPORT_UPLOADS_S3_* not fully set — screenshot uploads are disabled. ' +
          'Support requests still submit; the attachment is reported as not stored.',
      );
      return;
    }

    this.bucket = bucket;
    this.client = new S3Client({
      endpoint,
      // R2 and Spaces ignore the region but the SDK always requires one;
      // Amazon S3 signs with it, so it stays configurable.
      //
      // Addressing is left at the SDK default (virtual-hosted:
      // `https://<bucket>.<endpoint-host>`), which R2 accepts. A path-style-only
      // gateway, or a bucket name containing a dot (which breaks TLS
      // validation), would fail here — and only as an opaque upload failure,
      // since a storage error never fails the submission. See DEPLOY.md §7d's
      // one-time verification step.
      // `||`, not `??`, and deliberately so: an env var that is present but
      // EMPTY means "not set". Docker Compose interpolates an unset variable
      // to an empty string rather than omitting it, so `??` would hand the
      // SDK `region: ''` on any droplet that left this commented out — which
      // is exactly what .env.example tells the operator to do. That fails
      // only in production, where compose is the thing supplying the env.
      region: this.config.get<string>('SUPPORT_UPLOADS_S3_REGION') || 'auto',
      credentials: { accessKeyId, secretAccessKey },
      // Explicit timeouts. The SDK's defaults leave a hung TCP connection
      // waiting effectively forever, which on a 1-vCPU droplet means a stalled
      // bucket pins a request handler rather than failing fast (DEPLOY.md §7b
      // describes how little headroom there is).
      requestHandler: new NodeHttpHandler({
        connectionTimeout: 3_000,
        requestTimeout: 15_000,
      }),
      maxAttempts: 2,
    });
  }

  /**
   * Releases the client's keep-alive sockets so a redeploy does not wait out
   * the container-stop grace period holding open connections to the bucket.
   */
  onModuleDestroy(): void {
    this.client?.destroy();
  }

  /**
   * Whether uploads can be stored at all. False when env vars are missing.
   *
   * Note this reports "credentials are PRESENT", not "storage works": a
   * revoked token or a deleted bucket still reads true, and every upload then
   * returns FAILED. Verifying reachability would mean a network call on every
   * settings read, which is not worth it for a flag whose only job is to
   * decide whether the form offers an attachment control.
   */
  get isConfigured(): boolean {
    return this.client !== null && this.bucket !== null;
  }

  /**
   * Reads one object back into memory.
   *
   * The bytes are proxied through the API rather than handed to the browser
   * as a presigned URL. A presigned URL would point at the bucket's
   * own origin, which the admin console's Content-Security-Policy does not
   * allow as an `img-src` — and could not honestly be added to it, because
   * the bucket endpoint is RUNTIME configuration while the CSP is baked into
   * the nginx image at build time. Proxying also means no bearer-capability
   * URL exists to leak, and no CORS has to be opened on the bucket.
   *
   * Objects are capped at 5 MiB on the way in, so buffering ONE is bounded;
   * concurrent reads are bounded only by the admin-only access this route
   * sits behind.
   *
   * Returns null when the object is not in the bucket. That is a normal
   * state, not an error: `DEPLOY.md` §7d recommends a bucket lifecycle rule
   * and `TODO.md` plans a retention cron, so a row can legitimately outlive
   * its object. The caller turns it into a 404.
   */
  async getObject(key: string): Promise<Buffer | null> {
    if (this.client === null || this.bucket === null) {
      throw new Error(
        'SupportUploadsStorageService.getObject called while unconfigured',
      );
    }
    let result;
    try {
      result = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      );
    } catch (error) {
      // Only "it is not there" becomes null. Every other failure — bad
      // credentials, an unreachable bucket — must stay loud rather than be
      // reported to the admin as "this request has no screenshot".
      if (error instanceof NoSuchKey || error instanceof NotFound) {
        return null;
      }
      throw error;
    }
    if (!result.Body) {
      throw new Error(`Object ${key} returned no body`);
    }
    return Buffer.from(await result.Body.transformToByteArray());
  }

  /**
   * Stores one object. Throws when unconfigured — callers must check
   * `isConfigured` first, so reaching this is a programming error, not a
   * runtime condition to swallow.
   */
  async putObject({
    key,
    body,
    contentType,
    downloadFilename,
  }: PutObjectParams): Promise<void> {
    if (this.client === null || this.bucket === null) {
      throw new Error(
        'SupportUploadsStorageService.putObject called while unconfigured',
      );
    }
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        // Written at PUT time so the protection lives ON THE OBJECT and
        // travels with every GET, rather than depending on a future read path
        // remembering to override response headers (that could be forgotten; see the
        // prefix-check residual in image-sniff.ts). Browsers ignore
        // Content-Disposition for subresource loads, so an inline <img>
        // preview still works; it takes effect on direct navigation, which is
        // the case worth defending against a polyglot.
        ContentDisposition: `attachment; filename="${downloadFilename}"`,
      }),
    );
  }
}
