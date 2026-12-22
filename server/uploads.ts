import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { GridFSBucketReadStream } from 'mongodb';
import { HttpError } from './db.ts';
import { getMongoDb, getUploadsBucket, isMongoEnabled } from './mongo.ts';

const ALLOWED_TYPES: Record<string, { ext: string; magic: (buf: Buffer) => boolean }> = {
  'image/png': {
    ext: '.png',
    magic: (buf) => buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47,
  },
  'image/jpeg': {
    ext: '.jpg',
    magic: (buf) => buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff,
  },
  'image/webp': {
    ext: '.webp',
    magic: (buf) =>
      buf.length > 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP',
  },
};

const MAX_UPLOAD_BYTES = 2 * 1024 * 1024; // 2 MB

export function getUploadsDir(): string {
  const dataDir = process.env.OMS_DATA_DIR
    ? path.resolve(process.env.OMS_DATA_DIR)
    : path.resolve(process.cwd(), 'data');
  const dir = path.join(dataDir, 'uploads');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

export function validateUploadFileName(fileName: string): string {
  if (
    !fileName ||
    fileName.includes('..') ||
    fileName.includes('/') ||
    fileName.includes('\\') ||
    fileName !== path.basename(fileName)
  ) {
    throw new HttpError(400, 'INVALID_FILENAME', 'Invalid file identifier.');
  }
  const base = path.basename(fileName);
  if (!/^[a-zA-Z0-9_-]+\.(png|jpg|webp)$/.test(base)) {
    throw new HttpError(400, 'INVALID_FILENAME', 'Invalid file identifier.');
  }
  return base;
}

/**
 * Stores a validated base64 image. Uses GridFS when MongoDB is the database,
 * otherwise the local data/uploads directory.
 */
export async function saveValidatedImageDataUrl(dataUrl: string, shopId: string, category: string): Promise<string> {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!match) {
    throw new HttpError(400, 'INVALID_IMAGE', 'Only PNG, JPEG, and WebP base64 image uploads are accepted.');
  }
  const mime = match[1];
  const base64 = match[2];
  const spec = ALLOWED_TYPES[mime];
  if (!spec) {
    throw new HttpError(400, 'UNSUPPORTED_IMAGE_TYPE', 'Unsupported image format.');
  }
  const buf = Buffer.from(base64, 'base64');
  if (buf.length === 0 || buf.length > MAX_UPLOAD_BYTES) {
    throw new HttpError(413, 'IMAGE_TOO_LARGE', 'Image exceeds the 2 MB upload limit.');
  }
  if (!spec.magic(buf)) {
    throw new HttpError(400, 'INVALID_IMAGE_SIGNATURE', 'Uploaded file content does not match its declared image type.');
  }

  const safeShop = shopId.replace(/[^a-zA-Z0-9_-]/g, '');
  const safeCat = category.replace(/[^a-zA-Z0-9_-]/g, '');
  const fileName = `${safeShop}_${safeCat}_${crypto.randomBytes(16).toString('hex')}${spec.ext}`;

  if (isMongoEnabled()) {
    const bucket = getUploadsBucket(await getMongoDb());
    await new Promise<void>((resolve, reject) => {
      const stream = bucket.openUploadStream(fileName, {
        metadata: { contentType: mime, shopId: safeShop, category: safeCat, createdAt: new Date().toISOString() },
      });
      stream.once('error', reject);
      stream.once('finish', () => resolve());
      stream.end(buf);
    });
    return `/api/v1/uploads/${fileName}`;
  }

  const uploadsDir = getUploadsDir();
  const target = path.resolve(uploadsDir, fileName);
  if (!target.startsWith(uploadsDir + path.sep)) {
    throw new HttpError(400, 'INVALID_PATH', 'Invalid upload destination.');
  }
  fs.writeFileSync(target, buf);
  return `/api/v1/uploads/${fileName}`;
}

export function resolveSafeUploadPath(fileName: string): string {
  const base = validateUploadFileName(fileName);
  const uploadsDir = getUploadsDir();
  const resolved = path.resolve(uploadsDir, base);
  if (!resolved.startsWith(uploadsDir + path.sep)) {
    throw new HttpError(403, 'FORBIDDEN_PATH', 'Access denied.');
  }
  return resolved;
}

export async function openUploadFromGridFs(
  fileName: string
): Promise<{ stream: GridFSBucketReadStream; contentType: string }> {
  const base = validateUploadFileName(fileName);
  const db = await getMongoDb();
  const file = await db
    .collection('uploads.files')
    .findOne<{ _id: unknown; metadata?: { contentType?: string } }>({ filename: base }, { sort: { uploadDate: -1 } });
  if (!file) {
    throw new HttpError(404, 'FILE_NOT_FOUND', 'Image not found.');
  }
  const ext = path.extname(base).toLowerCase();
  const contentType =
    file.metadata?.contentType ||
    (ext === '.jpg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png');
  return { stream: getUploadsBucket(db).openDownloadStream(file._id as never), contentType };
}
