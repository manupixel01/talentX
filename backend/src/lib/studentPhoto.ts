import { randomUUID } from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { del, get, put } from '@vercel/blob';

export const STUDENT_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
export const STUDENT_PHOTO_REFERENCE_PREFIX = 'vercel-blob:';

const IMAGE_TYPES: Record<string, { extension: string; signature: (data: Buffer) => boolean }> = {
  'image/jpeg': {
    extension: 'jpeg',
    signature: (data) => data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff,
  },
  'image/png': {
    extension: 'png',
    signature: (data) => data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  },
  'image/webp': {
    extension: 'webp',
    signature: (data) => data.length >= 12 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP',
  },
};

export type StudentPhotoMime = keyof typeof IMAGE_TYPES;

export function validateStudentPhoto(data: Buffer, mimeType: string, fileName: string): string | null {
  if (!Buffer.isBuffer(data) || data.length === 0) return 'Choose a non-empty image file';
  if (data.length > STUDENT_PHOTO_MAX_BYTES) return 'Image must be 5 MB or smaller';

  const type = IMAGE_TYPES[mimeType as StudentPhotoMime];
  if (!type) return 'Upload a JPG, JPEG, PNG or WebP image';

  const extension = fileName.trim().toLowerCase().split('.').pop();
  const extensionMatches = mimeType === 'image/jpeg'
    ? extension === 'jpg' || extension === 'jpeg'
    : extension === type.extension;
  if (!extensionMatches) return 'File extension does not match its image type';
  if (!type.signature(data)) return 'File contents do not match the selected image type';
  return null;
}

export function studentPhotoPath(reference: string | null | undefined): string | null {
  if (!reference?.startsWith(STUDENT_PHOTO_REFERENCE_PREFIX)) return null;
  const pathname = reference.slice(STUDENT_PHOTO_REFERENCE_PREFIX.length);
  return /^student-photos\/\d+\/[a-z0-9_-]+\.(?:jpg|jpeg|png|webp)$/i.test(pathname) ? pathname : null;
}

// Self-hosted servers keep photos in this directory instead of Vercel Blob.
// References keep the same format, so the database does not depend on the store.
function localPhotoFile(pathname: string): string | null {
  const root = process.env.STUDENT_PHOTO_DIR?.trim();
  return root ? path.join(path.resolve(root), pathname) : null;
}

function assertPhotoStoreConfigured(): void {
  // On Vercel, the Blob SDK uses project-scoped OIDC when BLOB_STORE_ID is set.
  // Local development and non-Vercel hosts can use the standard read-write token.
  if (!process.env.BLOB_STORE_ID && !process.env.BLOB_READ_WRITE_TOKEN) {
    throw new Error('Student photo storage is not configured');
  }
}

export async function storeStudentPhoto(studentId: number, data: Buffer, mimeType: StudentPhotoMime): Promise<string> {
  const extension = IMAGE_TYPES[mimeType].extension;
  const pathname = `student-photos/${studentId}/${randomUUID()}.${extension}`;
  const localFile = localPhotoFile(pathname);
  if (localFile) {
    await fs.mkdir(path.dirname(localFile), { recursive: true });
    await fs.writeFile(localFile, data, { flag: 'wx', mode: 0o600 });
    return `${STUDENT_PHOTO_REFERENCE_PREFIX}${pathname}`;
  }
  assertPhotoStoreConfigured();
  const blob = await put(pathname, data, {
    access: 'private',
    addRandomSuffix: true,
    contentType: mimeType,
  });
  return `${STUDENT_PHOTO_REFERENCE_PREFIX}${blob.pathname}`;
}

export async function loadStudentPhoto(reference: string) {
  const pathname = studentPhotoPath(reference);
  if (!pathname) return null;
  const localFile = localPhotoFile(pathname);
  if (localFile) {
    let data: Buffer;
    try {
      data = await fs.readFile(localFile);
    } catch (error: any) {
      if (error?.code === 'ENOENT') return null;
      throw error;
    }
    const extension = path.extname(pathname).slice(1).toLowerCase();
    const contentType = extension === 'jpg' ? 'image/jpeg' : `image/${extension}`;
    return { statusCode: 200 as const, blob: { contentType, size: data.length }, stream: new Blob([new Uint8Array(data)]).stream() };
  }
  assertPhotoStoreConfigured();
  return get(pathname, { access: 'private' });
}

export async function deleteStudentPhoto(reference: string): Promise<void> {
  const pathname = studentPhotoPath(reference);
  if (!pathname) return;
  const localFile = localPhotoFile(pathname);
  if (localFile) {
    await fs.rm(localFile, { force: true });
    return;
  }
  assertPhotoStoreConfigured();
  await del(pathname);
}

export function isManagedStudentPhoto(reference: string | null | undefined): boolean {
  return studentPhotoPath(reference) !== null;
}
