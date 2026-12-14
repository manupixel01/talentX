export const PORTAL_ROLES = ['student', 'tutor', 'judge', 'admin', 'superadmin', 'owner'] as const;
export type PortalRole = typeof PORTAL_ROLES[number];

export const PORTAL_ROLE_LABELS: Record<PortalRole, string> = {
  student: 'Student',
  tutor: 'Tutor',
  judge: 'Judge',
  admin: 'Admin',
  superadmin: 'Superadmin',
  owner: 'Owner',
};

export const PORTAL_HOME_PATHS: Record<PortalRole, string> = {
  student: '/student',
  tutor: '/tutor',
  judge: '/judge',
  admin: '/admin',
  superadmin: '/superadmin',
  owner: '/owner',
};

export const PORTAL_LOGIN_PATHS: Record<PortalRole, string> = {
  student: '/login',
  tutor: '/tutor/login',
  judge: '/judge/login',
  admin: '/admin/login',
  superadmin: '/superadmin/login',
  owner: '/login',
};

export function getPortalRoleRejection(expectedRole: PortalRole, actualRole?: string): string | null {
  if (actualRole === expectedRole) return null;
  if (expectedRole === 'student' && actualRole === 'owner') return null;

  const expectedLabel = PORTAL_ROLE_LABELS[expectedRole];
  if (actualRole === 'student') {
    return 'Student accounts can only sign in through Student Login.';
  }

  return `This is the ${expectedLabel} Login page. Use an account assigned to the ${expectedLabel} role.`;
}

export function getPortalHomePath(role: string): string {
  return Object.prototype.hasOwnProperty.call(PORTAL_HOME_PATHS, role)
    ? PORTAL_HOME_PATHS[role as PortalRole]
    : '/login';
}

export function getPortalLoginPath(role?: string): string {
  return role && Object.prototype.hasOwnProperty.call(PORTAL_LOGIN_PATHS, role)
    ? PORTAL_LOGIN_PATHS[role as PortalRole]
    : '/login';
}
