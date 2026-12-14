const APP_NAME = 'TalentX';

const EXACT_TITLES: Record<string, string> = {
  '/': 'Login',
  '/login': 'Login',
  '/staff': 'Staff Portal',
  '/tutor/login': 'Tutor Login',
  '/judge/login': 'Judge Login',
  '/admin/login': 'Admin Login',
  '/superadmin/login': 'Superadmin Login',
  '/change-password': 'Change Password',
  '/verify-certificate': 'Verify Certificate',
};

const ROLE_LABELS: Record<string, string> = {
  owner: 'Owner',
  superadmin: 'Super Admin',
  admin: 'Admin',
  judge: 'Judge',
  tutor: 'Tutor',
  student: 'Student',
};

const SECTION_LABELS: Record<string, string> = {
  '': 'Dashboard',
  students: 'Students',
  'student-approvals': 'Student Account Requests',
  admins: 'Administrators',
  'owner-roles': 'Superadmins & Admins',
  tutors: 'Department Tutors',
  judges: 'Judges',
  categories: 'Categories',
  events: 'Events',
  calendar: 'Event Calendar',
  registrations: 'Registrations',
  teams: 'Sports Teams',
  tournaments: 'Tournaments',
  scores: 'Scores',
  results: 'Results',
  points: 'Points Table',
  'dept-leaderboard': 'Department Leaderboard',
  leaderboard: 'Department Leaderboard',
  certificates: 'Certificates',
  reports: 'Reports',
  notifications: 'Notifications',
  audit: 'Audit Log',
  settings: 'System Settings',
  account: 'My Account',
  instructions: 'Instructions',
  profile: 'My Profile',
  'change-password': 'Change Password',
};

export function getPageTitle(pathname: string): string {
  const clean = pathname.replace(/\/+$/, '') || '/';

  if (EXACT_TITLES[clean]) {
    return `${EXACT_TITLES[clean]} | ${APP_NAME}`;
  }
  if (clean.startsWith('/verify-certificate/')) {
    return `Verify Certificate | ${APP_NAME}`;
  }

  const segments = clean.split('/').filter(Boolean);
  const roleKey = segments[0];
  if (roleKey && ROLE_LABELS[roleKey]) {
    const roleLabel = ROLE_LABELS[roleKey];
    if (segments.length === 1) {
      return `${roleLabel} Dashboard | ${APP_NAME}`;
    }
    const sectionKey = segments[1];
    if (sectionKey === 'students' && segments[2]) {
      return `Student Profile - ${roleLabel} | ${APP_NAME}`;
    }
    if (sectionKey === 'events' && segments[2]) {
      return `Event Details - ${roleLabel} | ${APP_NAME}`;
    }
    const sectionLabel = SECTION_LABELS[sectionKey];
    if (sectionLabel && segments.length <= 2) {
      return `${sectionLabel} - ${roleLabel} | ${APP_NAME}`;
    }
    return `404 - Page Not Found | ${APP_NAME}`;
  }

  return `404 - Page Not Found | ${APP_NAME}`;
}
