import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { prisma } from '../db/database';
import { JWT_SECRET } from '../config';

export { JWT_SECRET };

export interface AuthRequest extends Request {
  user: {
    id: number;
    username: string;
    role: string;
    name: string;
    mustChangePassword: boolean;
    departmentCode?: string;
    departmentName?: string;
  };
}

export async function authenticateToken(req: any, res: Response, next: NextFunction) {
  const authHeader = req.headers['authorization'];
  const token = typeof authHeader === 'string' ? /^Bearer ([^\s]+)$/i.exec(authHeader)?.[1] : undefined;
  if (!token) return res.status(401).json({ error: 'No token provided' });
  let decoded: any;
  try {
    decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
    if (!decoded || !Number.isInteger(decoded.id) || typeof decoded.jti !== 'string') {
      return res.status(401).json({ error: 'Invalid token' });
    }
  } catch {
    return res.status(401).json({ error: 'Invalid token' });
  }
  try {
    const [session, user, tutor, judge] = await Promise.all([
      prisma.session.findFirst({
        where: { id: String(decoded.jti), expires_at: { gt: BigInt(Date.now()) } },
        select: { user_id: true },
      }),
      prisma.user.findUnique({
        where: { id: Number(decoded.id) },
        select: { id: true, username: true, role: true, is_active: true, approval_status: true, must_change_password: true },
      }),
      prisma.tutor.findUnique({
        where: { user_id: Number(decoded.id) },
        select: { department_code: true, department_name: true, name: true },
      }),
      prisma.judge.findUnique({
        where: { user_id: Number(decoded.id) },
        select: { is_active: true },
      }),
    ]);

    if (
      !session ||
      session.user_id !== decoded.id ||
      !user?.is_active ||
      (user.role === 'student' && user.approval_status !== 'approved') ||
      (user.role === 'judge' && (!judge || !judge.is_active)) ||
      (user.role === 'tutor' && !tutor)
    ) {
      return res.status(401).json({ error: 'Session expired or account disabled' });
    }

    req.user = {
      ...decoded,
      ...user,
      is_active: user.is_active ? 1 : 0,
      // Older tutor accounts were stored as admins before migration 0010.
      role: user.role === 'admin' && tutor ? 'tutor' : user.role,
      departmentCode: tutor?.department_code,
      departmentName: tutor?.department_name,
      mustChangePassword: Boolean(user.must_change_password),
    };

    if (
      user.must_change_password &&
      !(req.baseUrl === '/api/auth' && ['/change-password', '/logout', '/me'].includes(req.path))
    ) {
      return res.status(403).json({
        error: 'Change your password before continuing',
        code: 'MUST_CHANGE_PASSWORD',
      });
    }
    next();
  } catch (error) {
    return next(error);
  }
}

export function requireRole(...roles: string[]) {
  return (req: any, res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    next();
  };
}

export function isAdminEquivalentRole(role?: string | null): boolean {
  return role === 'admin' || role === 'superadmin' || role === 'owner';
}

export function isSuperAdminOrOwner(role?: string | null): boolean {
  return role === 'superadmin' || role === 'owner';
}

export const requireOwner = requireRole('owner');
export const requireSuperAdmin = requireRole('superadmin', 'owner');
export const requireAdmin = requireRole('admin', 'superadmin', 'owner');

export const requireJudge = async (req: any, res: Response, next: NextFunction) => {
  if (!req.user || req.user.role !== 'judge') return res.status(403).json({ error: 'Forbidden' });
  try {
    const profile = await prisma.judge.findUnique({
      where: { user_id: Number(req.user.id) },
      select: { name: true, email: true, phone: true, is_active: true },
    });
    if (!profile || !profile.is_active) {
      return res.status(401).json({ error: 'Session expired or account disabled' });
    }
    // The judge must complete their contact details before using judge features.
    // Keep the self-profile endpoint accessible so they can finish setup.
    if (req.path === '/my/profile') return next();
    if (!String(profile.name || '').trim() || !String(profile.email || '').trim() || !String(profile.phone || '').trim()) {
      return res.status(403).json({
        error: 'Complete your judge profile (name, email and phone number) before continuing.',
        code: 'JUDGE_PROFILE_INCOMPLETE',
      });
    }
    next();
  } catch (err) {
    next(err);
  }
};

export const requireStudent = requireRole('student');
export const requireStudentManager = requireRole('admin', 'superadmin', 'owner', 'tutor');
