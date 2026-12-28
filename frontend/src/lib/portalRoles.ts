import { BookOpenCheck, Gavel, Settings2, ShieldCheck, type LucideIcon } from 'lucide-react';
import type { PortalRole } from './portalAuth';

export type StaffPortalRole = Exclude<PortalRole, 'student'>;

export interface StaffPortalConfig {
  role: StaffPortalRole;
  title: string;
  description: string;
  icon: LucideIcon;
  color: 'emerald' | 'blue' | 'violet' | 'indigo';
}

export const STAFF_PORTALS: StaffPortalConfig[] = [
  { role: 'owner', title: 'Owner Login', description: 'Manage privileged accounts and system access.', icon: ShieldCheck, color: 'indigo' },
  { role: 'tutor', title: 'Tutor Login', description: 'Manage students and department teams.', icon: BookOpenCheck, color: 'emerald' },
  { role: 'judge', title: 'Judge Login', description: 'Score assigned events and review results.', icon: Gavel, color: 'blue' },
  { role: 'admin', title: 'Admin Login', description: 'Manage events, registrations and campus activities.', icon: Settings2, color: 'violet' },
  { role: 'superadmin', title: 'Superadmin Login', description: 'Oversee administrators and system-wide operations.', icon: ShieldCheck, color: 'indigo' },
];
