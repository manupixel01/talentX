import { Prisma } from '@prisma/client';
import { generateTemporaryPassword, validatePasswordStrength } from './security';

export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const PHONE_REGEX = /^[+\d][\d\s().-]{5,19}$/;
export const USERNAME_REGEX = /^[A-Za-z0-9_.-]{2,64}$/;

export function parseOptionalEmail(raw: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: null };
  if (typeof raw !== 'string') return { ok: false, error: 'Email must be text' };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  if (trimmed.length > 254 || !EMAIL_REGEX.test(trimmed)) {
    return { ok: false, error: 'Enter a valid email address' };
  }
  return { ok: true, value: trimmed };
}

export function parseOptionalPhone(raw: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: null };
  if (typeof raw !== 'string') return { ok: false, error: 'Phone must be text' };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  if (!PHONE_REGEX.test(trimmed)) {
    return { ok: false, error: 'Enter a valid phone number' };
  }
  return { ok: true, value: trimmed };
}

export function parseRequiredName(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) return { ok: false, error: 'Full name is required' };
  if (trimmed.length > 120) return { ok: false, error: 'Full name must be 120 characters or fewer' };
  return { ok: true, value: trimmed };
}

export function parseRequiredUsername(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) return { ok: false, error: 'Username is required' };
  if (!USERNAME_REGEX.test(trimmed)) {
    return {
      ok: false,
      error: 'Username must be 2–64 characters using letters, numbers, dots, underscores, or hyphens',
    };
  }
  return { ok: true, value: trimmed };
}

export function resolvePasswordPayload(
  body: any
):
  | { ok: true; isTemporary: boolean; plainPassword: string }
  | { ok: false; error: string } {
  const rawMode = body?.passwordMode ?? body?.mode;
  if (rawMode !== undefined && rawMode !== 'custom' && rawMode !== 'temporary') {
    return { ok: false, error: 'Invalid password mode' };
  }

  const rawPassword = typeof body?.password === 'string' ? body.password : '';
  const hasConfirm = body?.confirmPassword !== undefined || body?.confirm_password !== undefined;
  const rawConfirm =
    body?.confirmPassword !== undefined
      ? body.confirmPassword
      : body?.confirm_password !== undefined
        ? body.confirm_password
        : undefined;

  const isCustom = rawMode === 'custom' || (rawMode === undefined && rawPassword.length > 0);
  if (!isCustom) {
    return { ok: true, isTemporary: true, plainPassword: generateTemporaryPassword() };
  }

  if (!rawPassword) {
    return { ok: false, error: 'Password is required' };
  }
  if (hasConfirm && rawConfirm !== rawPassword) {
    return { ok: false, error: 'Passwords do not match' };
  }
  const strengthError = validatePasswordStrength(rawPassword);
  if (strengthError) {
    return { ok: false, error: strengthError };
  }
  return { ok: true, isTemporary: false, plainPassword: rawPassword };
}

export async function ensureUniqueUsername(
  tx: Prisma.TransactionClient,
  username: string,
  excludeUserId?: number
): Promise<boolean> {
  const existing =
    typeof tx.user.findFirst === 'function'
      ? await tx.user.findFirst({
          where: {
            username: { equals: username, mode: 'insensitive' },
            ...(excludeUserId !== undefined ? { NOT: { id: excludeUserId } } : {}),
          },
          select: { id: true },
        })
      : await tx.user.findUnique({ where: { username }, select: { id: true } });
  return !existing || (excludeUserId !== undefined && existing.id === excludeUserId);
}

export async function ensureUniqueEmail(
  tx: Prisma.TransactionClient,
  email: string | null,
  excludeUserId?: number
): Promise<boolean> {
  if (!email || typeof tx.user.findFirst !== 'function') return true;
  const existing = await tx.user.findFirst({
    where: {
      email: { equals: email, mode: 'insensitive' },
      ...(excludeUserId !== undefined ? { NOT: { id: excludeUserId } } : {}),
    },
    select: { id: true },
  });
  return !existing;
}
