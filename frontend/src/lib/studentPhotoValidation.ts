export const PROFILE_PHOTO_MAX_BYTES = 5 * 1024 * 1024;

export function validateProfilePhotoFile(file: File): string | null {
  if (file.size <= 0) return 'Choose a non-empty image file';
  if (file.size > PROFILE_PHOTO_MAX_BYTES) return 'Image must be 5 MB or smaller';
  const extension = file.name.trim().toLowerCase().split('.').pop();
  const supported = file.type === 'image/jpeg'
    ? extension === 'jpg' || extension === 'jpeg'
    : file.type === 'image/png' && extension === 'png'
      || file.type === 'image/webp' && extension === 'webp';
  return supported ? null : 'Choose a matching JPG, JPEG, PNG or WebP image';
}
