import bcrypt from 'bcryptjs';

export const BCRYPT_ROUNDS = 12;
export const MAX_FAILED_LOGIN_ATTEMPTS = 5;
export const ACCOUNT_LOCKOUT_DURATION_MS = 15 * 60 * 1000;

/**
 * Validate user-supplied passwords against the shared simple password policy and bcrypt byte limits.
 */
export function validatePasswordStrength(password: string): string | null {
  if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
    return 'Password must be between 6 and 128 characters';
  }
  if (Buffer.byteLength(password, 'utf8') > 72) {
    return 'Password must not exceed 72 UTF-8 bytes';
  }
  return null;
}

export function hashPasswordSync(password: string): string {
  return bcrypt.hashSync(password, BCRYPT_ROUNDS);
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}
