import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { AppService } from '../app.service';
import { env } from '../config/env';
import { API_PREFIX } from '../openapi/document';
import { PrismaService } from '../prisma/prisma.service';

const DOWNLOAD_URL_TTL_SECONDS = 5 * 60;
const SIGNING_SECRET_NAME = 'storage-download-signing-key';

/** Filename safe to put in a Content-Disposition header. */
export const safeFilename = (filename: string) => filename.replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'download';

/**
 * Private file storage. Files are never public: clients get short-lived
 * signed download links.
 *
 * - With real S3 credentials (S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY): files go to the bucket.
 * - Without them (the default): files are stored in PostgreSQL (StoredFile) and
 *   downloaded through GET /api/v1/storage/download with an HMAC-signed, expiring link.
 *   No extra configuration is needed.
 */
@Injectable()
export class StorageService implements OnModuleInit {
  private readonly logger = new Logger('Storage');
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly useS3: boolean;
  private signingKey: string | null = null;

  constructor(
    private readonly app: AppService,
    private readonly prisma: PrismaService,
  ) {
    const e = env();
    this.useS3 = e.isS3Configured;
    this.bucket = e.S3_BUCKET;
    this.client = new S3Client({
      region: e.S3_REGION,
      endpoint: e.S3_ENDPOINT || undefined,
      forcePathStyle: e.S3_FORCE_PATH_STYLE,
      credentials: { accessKeyId: e.S3_ACCESS_KEY_ID, secretAccessKey: e.S3_SECRET_ACCESS_KEY },
    });
  }

  async onModuleInit() {
    const e = env();
    if (!this.useS3) {
      this.logger.log('Storing uploaded files in PostgreSQL (no S3 bucket configured).');
      return;
    }
    this.app.registerReadinessCheck('storage', async () => {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    });
    // Development convenience only; production buckets are provisioned by infrastructure.
    if (!e.isProd) {
      try {
        await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
      } catch {
        try {
          await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
          this.logger.log(`Created bucket ${this.bucket}`);
        } catch (err) {
          this.logger.warn(`Storage not reachable: ${(err as Error).message}`);
        }
      }
    }
  }

  async put(key: string, body: Buffer, contentType: string) {
    if (!this.useS3) {
      const data = new Uint8Array(body); // copy into a plain ArrayBuffer, as Prisma's Bytes type expects
      await this.prisma.storedFile.upsert({
        where: { key },
        create: { key, contentType, data },
        update: { contentType, data },
      });
      return;
    }
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        ...(env().S3_SSE ? { ServerSideEncryption: 'AES256' as const } : {}),
      }),
    );
  }

  async delete(key: string) {
    if (!this.useS3) {
      await this.prisma.storedFile.deleteMany({ where: { key } });
      return;
    }
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  /** Short-lived URL that downloads the file as an attachment named `filename`. */
  async downloadUrl(key: string, filename: string): Promise<{ url: string; expiresAt: Date }> {
    const name = safeFilename(filename);
    const expiresAt = new Date(Date.now() + DOWNLOAD_URL_TTL_SECONDS * 1000);
    if (!this.useS3) {
      const expires = String(expiresAt.getTime());
      const sig = this.sign(await this.key(), key, name, expires);
      const base = (process.env.RENDER_EXTERNAL_URL || `http://localhost:${env().PORT}`).replace(/\/$/, '');
      const query = new URLSearchParams({ key, filename: name, expires, sig });
      return { url: `${base}/${API_PREFIX}/storage/download?${query}`, expiresAt };
    }
    const url = await getSignedUrl(
      this.client,
      new GetObjectCommand({ Bucket: this.bucket, Key: key, ResponseContentDisposition: `attachment; filename="${name}"` }),
      { expiresIn: DOWNLOAD_URL_TTL_SECONDS },
    );
    return { url, expiresAt };
  }

  /** The file behind a signed link, or null if the link is invalid, expired, or the file is gone. */
  async readSigned(q: { key: string; filename: string; expires: string; sig: string }) {
    const expires = Number(q.expires);
    if (!Number.isFinite(expires) || Date.now() > expires) return null;
    const expected = Buffer.from(this.sign(await this.key(), q.key, q.filename, q.expires), 'hex');
    const given = Buffer.from(q.sig, 'hex');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    return this.prisma.storedFile.findUnique({ where: { key: q.key } });
  }

  private sign(secret: string, key: string, filename: string, expires: string) {
    return createHmac('sha256', secret).update(`download\n${key}\n${filename}\n${expires}`).digest('hex');
  }

  /**
   * Signing key: HASH_SECRET when it is really set. Otherwise a random key
   * generated once and kept in the database — never a value from the source
   * code, which anyone with the repo could use to forge links.
   */
  private async key(): Promise<string> {
    if (this.signingKey) return this.signingKey;
    const configured = process.env.HASH_SECRET;
    if (configured && configured.length >= 16 && !configured.includes('change-me')) {
      this.signingKey = configured;
      return configured;
    }
    // Two instances starting together both try to insert; the first wins and both read it back.
    await this.prisma.systemSecret.createMany({
      data: [{ name: SIGNING_SECRET_NAME, value: randomBytes(32).toString('hex') }],
      skipDuplicates: true,
    });
    const row = await this.prisma.systemSecret.findUniqueOrThrow({ where: { name: SIGNING_SECRET_NAME } });
    this.signingKey = row.value;
    return row.value;
  }
}

// ── Upload content checks ────────────────────────────────────────────────────

export const PDF = 'application/pdf';
export const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const PNG = 'image/png';
export const JPEG = 'image/jpeg';

/** Detects the real type from file contents (never trusts the extension or the browser's claim). */
export function sniffType(buf: Buffer): string | null {
  if (buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-') return PDF;
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return PNG;
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return JPEG;
  // DOCX is a ZIP whose entries include word/document.xml (entry names are stored uncompressed).
  if (buf.length >= 4 && buf.readUInt32LE(0) === 0x04034b50 && buf.includes('word/document.xml')) return DOCX;
  return null;
}
