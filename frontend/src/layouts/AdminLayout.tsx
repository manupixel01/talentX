import { ThemeControl } from '../theme/ThemeProvider';
import { PageTransition } from '../components/motion/Transitions';
import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { Routes, Route, NavLink, useNavigate, useLocation } from 'react-router-dom';
import { LogOut, LayoutDashboard, Users, UserCog, UserRound, UserMinus, Gavel, BookOpen, Calendar, ClipboardList, Star, BarChart3, Award, FileText, Settings, Shield, ShieldCheck, MoreHorizontal, X, Trophy, Bell, CalendarDays, Medal } from 'lucide-react';
import { useAuthStore } from '../store/authStore';
import { getPortalLoginPath } from '../lib/portalAuth';
import toast from 'react-hot-toast';
import api from '../lib/api';
import { lazyNamed } from '../lib/lazyNamed';
import { LoadingSpinner } from '../components/ui/LoadingSpinner';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { NotificationBell } from '../components/NotificationBell';
import { usePendingCounts } from '../hooks/usePendingCounts';
import { getPendingBadge } from '../lib/pendingBadge';

const AdminDashboard = lazyNamed(() => import('../pages/admin/Dashboard'), 'AdminDashboard');
const StudentsPage = lazyNamed(() => import('../pages/admin/StudentsPage'), 'StudentsPage');
const StudentDetail = lazyNamed(() => import('../pages/admin/StudentDetail'), 'StudentDetail');
const AdminsPage = lazyNamed(() => import('../pages/admin/AdminsPage'), 'AdminsPage');
const TutorsPage = lazyNamed(() => import('../pages/admin/TutorsPage'), 'TutorsPage');
const JudgesPage = lazyNamed(() => import('../pages/admin/JudgesPage'), 'JudgesPage');
const CategoriesPage = lazyNamed(() => import('../pages/admin/CategoriesPage'), 'CategoriesPage');
const EventsPage = lazyNamed(() => import('../pages/admin/EventsPage'), 'EventsPage');
const EventDetail = lazyNamed(() => import('../pages/admin/EventDetail'), 'EventDetail');
const RegistrationsPage = lazyNamed(() => import('../pages/admin/RegistrationsPage'), 'RegistrationsPage');
const ScoresPage = lazyNamed(() => import('../pages/admin/ScoresPage'), 'ScoresPage');
const ResultsPage = lazyNamed(() => import('../pages/admin/ResultsPage'), 'ResultsPage');
const PointsTablePage = lazyNamed(() => import('../pages/admin/PointsTablePage'), 'PointsTablePage');
const CertificatesPage = lazyNamed(() => import('../pages/admin/CertificatesPage'), 'CertificatesPage');
const ReportsPage = lazyNamed(() => import('../pages/admin/ReportsPage'), 'ReportsPage');
const AuditLogPage = lazyNamed(() => import('../pages/admin/AuditLogPage'), 'AuditLogPage');
const ChestRangesPage = lazyNamed(() => import('../pages/admin/ChestRangesPage'), 'ChestRangesPage');
const SettingsPage = lazyNamed(() => import('../pages/admin/SettingsPage'), 'SettingsPage');
const AdminAccountPage = lazyNamed(() => import('../pages/admin/AccountPage'), 'AdminAccountPage');
const OwnerRolesPage = lazyNamed(() => import('../pages/owner/OwnerRolesPage'), 'OwnerRolesPage');
const InstructionsPage = lazyNamed(() => import('../pages/InstructionsPage'), 'InstructionsPage');
const StudentAccountApprovalsPage = lazyNamed(() => import('../pages/admin/StudentAccountApprovalsPage'), 'StudentAccountApprovalsPage');
const WithdrawalRequestsPage = lazyNamed(() => import('../pages/admin/WithdrawalRequestsPage'), 'WithdrawalRequestsPage');
const SportsTeamsPage = lazyNamed(() => import('../pages/SportsTeamsPage'), 'SportsTeamsPage');
const TournamentsPage = lazyNamed(() => import('../pages/TournamentsPage'), 'TournamentsPage');
const NotificationsPage = lazyNamed(() => import('../pages/NotificationsPage'), 'NotificationsPage');
const DepartmentLeaderboardPage = lazyNamed(() => import('../pages/DepartmentLeaderboardPage'), 'DepartmentLeaderboardPage');
const EventCalendarPage = lazyNamed(() => import('../pages/EventCalendarPage'), 'EventCalendarPage');
const NotFoundPage = lazyNamed(() => import('../pages/NotFoundPage'), 'NotFoundPage');

export default function AdminLayout({ role }: { role: 'owner' | 'superadmin' | 'admin' }) {
  const [moreOpen, setMoreOpen] = useState(false);
  const closeMore = useCallback(() => setMoreOpen(false), []);
  useDialogA11y(moreOpen, closeMore);
  const { user, logout } = useAuthStore();
  const navigate = useNavigate();
  const location = useLocation();
  const { data: pendingCounts } = usePendingCounts();
  useEffect(() => { setMoreOpen(false); }, [location.pathname]);
  const base = `/${role}`;
  const isOwner = role === 'owner';
  const isSuperAdmin = role === 'superadmin' || role === 'owner';

  const handleLogout = async () => {
    try { await api.post('/auth/logout'); } catch {}
    logout();
    toast.success('Logged out successfully');
    navigate(getPortalLoginPath(role));
  };

  const navItems = [
    { to: `${base}`, label: 'Dashboard', icon: LayoutDashboard, end: true },
    { to: `${base}/students`, label: 'Students', icon: Users },
    { to: `${base}/chest-ranges`, label: 'Chest Ranges', icon: Settings },
    { to: `${base}/student-approvals`, label: 'Student Account Requests', icon: UserCog },
    { to: `${base}/withdrawals`, label: 'Withdrawal Requests', icon: UserMinus },
    { to: `${base}/instructions`, label: 'Instructions', icon: BookOpen },
    ...(isOwner ? [{ to: `${base}/owner-roles`, label: 'Superadmins & Admins', icon: ShieldCheck }] : []),
    ...(isSuperAdmin ? [{ to: `${base}/admins`, label: 'Admins', icon: UserCog }] : []),
    { to: `${base}/tutors`, label: 'Department Tutors', icon: UserCog },
    { to: `${base}/judges`, label: 'Judges', icon: Gavel },
    { to: `${base}/categories`, label: 'Categories', icon: BookOpen },
    { to: `${base}/events`, label: 'Events', icon: Calendar },
    { to: `${base}/calendar`, label: 'Event Calendar', icon: CalendarDays },
    { to: `${base}/registrations`, label: 'Registrations', icon: ClipboardList },
    { to: `${base}/teams`, label: 'Sports Teams', icon: Users },
    { to: `${base}/tournaments`, label: 'Tournaments', icon: Trophy },
    { to: `${base}/scores`, label: 'Scores', icon: Star },
    { to: `${base}/results`, label: 'Results', icon: BarChart3 },
    { to: `${base}/points`, label: 'Points Table', icon: Award },
    { to: `${base}/dept-leaderboard`, label: 'Dept Leaderboard', icon: Medal },
    { to: `${base}/certificates`, label: 'Certificates', icon: FileText },
    { to: `${base}/reports`, label: 'Reports', icon: ClipboardList },
    { to: `${base}/notifications`, label: 'Notifications', icon: Bell },
    { to: `${base}/audit`, label: 'Audit Log', icon: Shield },
    ...(isSuperAdmin ? [
      { to: `${base}/settings`, label: 'Settings', icon: Settings },
    ] : []),
    { to: `${base}/account`, label: 'My Account', icon: UserRound },
  ];
  const primaryMobileItems = [navItems[0], navItems[1], navItems.find(item => item.label === 'Events')!, navItems.find(item => item.label === 'Registrations')!];
  const moreMobileItems = navItems.filter(item => !primaryMobileItems.includes(item));
  const isMoreRoute = moreMobileItems.some(item => location.pathname === item.to || location.pathname.startsWith(item.to + '/'));
  const getPendingCount = (label: string) => label === 'Student Account Requests'
    ? pendingCounts?.studentAccountRequests || 0
    : label === 'Withdrawal Requests' ? pendingCounts?.withdrawalRequests || 0 : 0;
  const PendingBadge = ({ label }: { label: string }) => {
    const badge = getPendingBadge(getPendingCount(label));
    if (!badge) return null;
    return <span aria-label={badge.ariaLabel} className="ml-auto shrink-0 rounded-full bg-red-600 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">{badge.text}</span>;
  };

  const Sidebar = () => (
    <div className="flex flex-col h-full tx-sidebar text-white">
      <div className="p-4 border-b border-white/10">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 bg-indigo-600 rounded-lg flex items-center justify-center">
            <Award size={20} className="text-white" />
          </div>
          <div>
            <p className="font-bold text-sm leading-tight">TalentX</p>
            <p className="text-xs text-gray-400">{isOwner ? 'Owner' : isSuperAdmin ? 'Super Admin' : 'Admin'}</p>
          </div>
        </div>
      </div>
      <nav className="flex-1 p-3 space-y-0.5 overflow-y-auto">
        {navItems.map(item => (
          <NavLink key={item.to} to={item.to} end={item.end}
            className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}
            >
            <item.icon size={18} />
            <span>{item.label}</span>
            <PendingBadge label={item.label} />
          </NavLink>
        ))}
      </nav>
      <div className="p-3 border-t border-white/10">
        <div className="flex items-center gap-3 px-3 py-2">
          <div className="w-8 h-8 bg-indigo-600 rounded-full flex items-center justify-center text-xs font-bold">
            {user?.name?.charAt(0)}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium truncate">{user?.name}</p>
            <p className="text-xs text-gray-400">{user?.username}</p>
          </div>
          <button onClick={handleLogout} aria-label="Log out" className="p-1.5 rounded-lg text-gray-400 hover:text-white">
            <LogOut size={16} />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-[100dvh] bg-gray-50">
      <div className="hidden md:flex md:w-64 md:flex-shrink-0 md:sticky md:top-0 md:h-[100dvh] flex-col">
        <Sidebar />
      </div>
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="tx-topbar sticky top-0 z-20 bg-white border-b border-gray-200 px-3 sm:px-4 py-3 flex items-center gap-3 sm:gap-4 min-h-14">
          <h1 className="font-semibold text-gray-800 flex-1 min-w-0 text-sm sm:text-base truncate">TalentX</h1>
          <ThemeControl />
          <NotificationBell notificationsPath={`${base}/notifications`} />
          <span className="text-sm text-gray-500 hidden sm:block">{user?.name}</span>
        </header>
        <main className="flex-1 min-w-0 p-3 sm:p-4 md:p-6 pb-[calc(5.25rem+env(safe-area-inset-bottom))] md:pb-6">
          <Suspense fallback={<LoadingSpinner />}>
            <PageTransition><Routes location={location}>
            <Route index element={<AdminDashboard />} />
            <Route path="instructions" element={<InstructionsPage />} />
            <Route path="students" element={<StudentsPage />} />
            <Route path="student-approvals" element={<StudentAccountApprovalsPage />} />
            <Route path="withdrawals" element={<WithdrawalRequestsPage />} />
            <Route path="students/:id" element={<StudentDetail />} />
            {isSuperAdmin && <Route path="admins" element={<AdminsPage />} />}
            <Route path="tutors" element={<TutorsPage />} />
            <Route path="judges" element={<JudgesPage />} />
            <Route path="categories" element={<CategoriesPage />} />
            <Route path="events" element={<EventsPage />} />
            <Route path="events/:id" element={<EventDetail />} />
            <Route path="calendar" element={<EventCalendarPage />} />
            <Route path="registrations" element={<RegistrationsPage />} />
            <Route path="teams" element={<SportsTeamsPage />} />
            <Route path="tournaments" element={<TournamentsPage />} />
            <Route path="scores" element={<ScoresPage />} />
            <Route path="results" element={<ResultsPage />} />
            <Route path="points" element={<PointsTablePage />} />
            <Route path="dept-leaderboard" element={<DepartmentLeaderboardPage />} />
            <Route path="certificates" element={<CertificatesPage />} />
            <Route path="reports" element={<ReportsPage />} />
            <Route path="notifications" element={<NotificationsPage />} />
            <Route path="audit" element={<AuditLogPage />} />
            {isOwner && <Route path="owner-roles" element={<OwnerRolesPage />} />}
            <Route path="chest-ranges" element={<ChestRangesPage />} />
            {isSuperAdmin && <Route path="settings" element={<SettingsPage />} />}
            <Route path="account" element={<AdminAccountPage />} />
            <Route path="*" element={<NotFoundPage embedded />} />
            </Routes></PageTransition>
          </Suspense>
        </main>
        {moreOpen && (
          <div className="md:hidden fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label="More admin pages">
            <button aria-label="Close More menu" className="absolute inset-0 bg-black/40 animate-fade-in" onClick={closeMore} />
            <section className="absolute bottom-[calc(4.25rem+env(safe-area-inset-bottom))] left-3 right-3 max-h-[70dvh] mobile-modal-scroll rounded-2xl bg-white shadow-xl border border-gray-200 p-4 animate-sheet-up">
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-semibold text-gray-900">More</h2>
                <button onClick={closeMore} aria-label="Close menu" className="p-2 rounded-lg text-gray-500 hover:bg-gray-100"><X size={20} /></button>
              </div>
              <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-2">
                {moreMobileItems.map(item => (
                  <NavLink key={item.to} to={item.to} onClick={closeMore}
                    className={({ isActive }) => `flex items-center gap-2.5 rounded-xl p-3 text-sm font-medium transition-colors ${isActive ? 'bg-indigo-50 text-indigo-800' : 'bg-gray-50 text-gray-700 hover:bg-gray-100'}`}>
                    <item.icon size={19} className="shrink-0" /><span className="min-w-0 break-words leading-tight">{item.label}</span><PendingBadge label={item.label} />
                  </NavLink>
                ))}
                <button onClick={handleLogout} className="flex items-center gap-2.5 rounded-xl p-3 text-sm font-medium bg-gray-50 text-gray-700 hover:bg-gray-100 transition-colors">
                  <LogOut size={19} className="shrink-0" /><span>Log out</span>
                </button>
              </div>
            </section>
          </div>
        )}
        <nav aria-label="Admin navigation" className="md:hidden fixed bottom-0 left-0 right-0 bg-white/95 backdrop-blur-sm border-t border-gray-200 shadow-sm grid grid-cols-5 z-30 safe-area-bottom">
          {primaryMobileItems.map(item => (
            <NavLink key={item.to} to={item.to} end={item.end}
              className={({ isActive }) => `flex flex-col items-center justify-center min-h-14 py-1.5 text-[10px] min-[375px]:text-xs transition-colors active:bg-gray-50 ${isActive ? 'text-indigo-700 font-semibold' : 'text-gray-500'}`}>
              <item.icon size={20} />
              <span className="mt-0.5 truncate max-w-full px-0.5">{item.label}</span>
            </NavLink>
          ))}
          <button type="button" onClick={() => setMoreOpen(open => !open)} aria-expanded={moreOpen}
            className={`flex flex-col items-center justify-center min-h-14 py-1.5 text-[10px] min-[375px]:text-xs transition-colors active:bg-gray-50 ${moreOpen || isMoreRoute ? 'text-indigo-700 font-semibold' : 'text-gray-500'}`}>
            <MoreHorizontal size={20} />
            <span className="mt-0.5">More</span>
          </button>
        </nav>
      </div>
    </div>
  );
}
