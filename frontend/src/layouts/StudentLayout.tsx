import { ThemeControl } from '../theme/ThemeProvider';
import { PageTransition } from '../components/motion/Transitions';
import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { Routes, Route, NavLink, useNavigate, useLocation } from 'react-router-dom';
import { LogOut, LayoutDashboard, User, Calendar, ClipboardList, BarChart3, Award, FileText, KeyRound, MoreHorizontal, X, Users, Trophy, Bell, BookOpen, CalendarDays, Medal } from 'lucide-react';
import { useAuthStore } from '../store/authStore';
import { useQuery } from '@tanstack/react-query';
import api from '../lib/api';
import toast from 'react-hot-toast';
import { lazyNamed } from '../lib/lazyNamed';
import { LoadingSpinner } from '../components/ui/LoadingSpinner';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { NotificationBell } from '../components/NotificationBell';

const StudentDashboard = lazyNamed(() => import('../pages/student/StudentDashboard'), 'StudentDashboard');
const StudentProfile = lazyNamed(() => import('../pages/student/StudentProfile'), 'StudentProfile');
const StudentEventsPage = lazyNamed(() => import('../pages/student/StudentEventsPage'), 'StudentEventsPage');
const StudentRegistrations = lazyNamed(() => import('../pages/student/StudentRegistrations'), 'StudentRegistrations');
const StudentResults = lazyNamed(() => import('../pages/student/StudentResults'), 'StudentResults');
const StudentPoints = lazyNamed(() => import('../pages/student/StudentPoints'), 'StudentPoints');
const StudentCertificates = lazyNamed(() => import('../pages/student/StudentCertificates'), 'StudentCertificates');
const ChangePassword = lazyNamed(() => import('../pages/student/ChangePassword'), 'ChangePassword');
const InstructionsPage = lazyNamed(() => import('../pages/InstructionsPage'), 'InstructionsPage');
const SportsTeamsPage = lazyNamed(() => import('../pages/SportsTeamsPage'), 'SportsTeamsPage');
const TournamentsPage = lazyNamed(() => import('../pages/TournamentsPage'), 'TournamentsPage');
const NotificationsPage = lazyNamed(() => import('../pages/NotificationsPage'), 'NotificationsPage');
const DepartmentLeaderboardPage = lazyNamed(() => import('../pages/DepartmentLeaderboardPage'), 'DepartmentLeaderboardPage');
const EventCalendarPage = lazyNamed(() => import('../pages/EventCalendarPage'), 'EventCalendarPage');
const NotFoundPage = lazyNamed(() => import('../pages/NotFoundPage'), 'NotFoundPage');

export default function StudentLayout() {
  const [moreOpen, setMoreOpen] = useState(false);
  const closeMore = useCallback(() => setMoreOpen(false), []);
  useDialogA11y(moreOpen, closeMore);
  const { user, logout } = useAuthStore();
  const navigate = useNavigate();
  const location = useLocation();
  useEffect(() => { setMoreOpen(false); }, [location.pathname]);

  const { data: invitations } = useQuery({
    queryKey: ['my-invitations'],
    queryFn: async () => (await api.get('/group-registrations/my-invitations')).data,
    refetchInterval: 30000,
  });
  const { data: teamInvitations } = useQuery({
    queryKey: ['my-team-invitations'],
    queryFn: async () => (await api.get('/teams/my-invitations')).data,
    refetchInterval: 30000,
  });
  const pendingInviteCount: number = (invitations as any[])?.filter((i: any) => i.status === 'pending').length ?? 0;
  const pendingTeamInviteCount: number = (teamInvitations as any[])?.length ?? 0;

  const handleLogout = async () => {
    try { await api.post('/auth/logout'); } catch {}
    logout(); toast.success('Logged out'); navigate('/login');
  };

  const navItems = [
    { to: '/student', label: 'Dashboard', icon: LayoutDashboard, end: true },
    { to: '/student/instructions', label: 'Instructions', icon: BookOpen },
    { to: '/student/profile', label: 'My Profile', icon: User },
    { to: '/student/events', label: 'Events', icon: Calendar },
    { to: '/student/calendar', label: 'Calendar', icon: CalendarDays },
    { to: '/student/registrations', label: 'My Registrations', icon: ClipboardList },
    { to: '/student/teams', label: 'Sports Teams', icon: Users },
    { to: '/student/tournaments', label: 'Tournaments', icon: Trophy },
    { to: '/student/leaderboard', label: 'Dept Leaderboard', icon: Medal },
    { to: '/student/results', label: 'My Results', icon: BarChart3 },
    { to: '/student/points', label: 'My Points', icon: Award },
    { to: '/student/certificates', label: 'Certificates', icon: FileText },
    { to: '/student/notifications', label: 'Notifications', icon: Bell },
    { to: '/student/change-password', label: 'Change Password', icon: KeyRound },
  ];
  const primaryMobileItems = [navItems[0], navItems[3], navItems[5], navItems[6]];
  const moreMobileItems = navItems.filter(item => !primaryMobileItems.includes(item));
  const isMoreRoute = moreMobileItems.some(item => location.pathname === item.to || location.pathname.startsWith(item.to + '/'));

  const Sidebar = () => (
    <div className="flex flex-col h-full tx-sidebar text-white">
      <div className="p-4 border-b border-white/10">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 bg-emerald-600 rounded-lg flex items-center justify-center"><Award size={20} /></div>
          <div><p className="font-bold text-sm">TalentX</p><p className="text-xs text-emerald-300">Student Portal</p></div>
        </div>
      </div>
      <nav className="flex-1 p-3 space-y-0.5 overflow-y-auto">
        {navItems.map(item => (
          <NavLink key={item.to} to={item.to} end={item.end}
            className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}>
            <item.icon size={18} /><span>{item.label}</span>
            {item.label === 'My Registrations' && pendingInviteCount > 0 && (
              <span className="ml-auto bg-red-500 text-white text-xs font-bold px-1.5 py-0.5 rounded-full min-w-[18px] text-center">
                {pendingInviteCount}
              </span>
            )}
            {item.label === 'Sports Teams' && pendingTeamInviteCount > 0 && (
              <span className="ml-auto bg-amber-500 text-white text-xs font-bold px-1.5 py-0.5 rounded-full min-w-[18px] text-center">
                {pendingTeamInviteCount}
              </span>
            )}
          </NavLink>
        ))}
      </nav>
      <div className="p-3 border-t border-white/10">
        <div className="flex items-center gap-3 px-3 py-2">
          <div className="w-8 h-8 bg-emerald-600 rounded-full flex items-center justify-center text-xs font-bold">{user?.name?.charAt(0)}</div>
          <div className="flex-1 min-w-0"><p className="text-sm font-medium truncate">{user?.name}</p><p className="text-xs text-emerald-300">Student</p></div>
          <button onClick={handleLogout} aria-label="Log out" className="p-2 text-emerald-300 hover:text-white"><LogOut size={18} /></button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-[100dvh] bg-gray-50">
      <div className="hidden md:flex md:w-64 md:flex-shrink-0 md:sticky md:top-0 md:h-[100dvh] flex-col"><Sidebar /></div>
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="tx-topbar sticky top-0 z-20 bg-white border-b px-3 sm:px-4 py-3 flex items-center gap-3 sm:gap-4 min-h-14">
          <h1 className="font-semibold text-gray-800 flex-1 min-w-0 text-sm sm:text-base truncate">TalentX · Student Portal</h1>
          <ThemeControl />
          <NotificationBell notificationsPath="/student/notifications" />
          <span className="text-sm text-gray-500 hidden sm:block">{user?.name}</span>
        </header>
        <main className="flex-1 min-w-0 p-3 sm:p-4 md:p-6 pb-[calc(5.25rem+env(safe-area-inset-bottom))] md:pb-6">
          <Suspense fallback={<LoadingSpinner />}>
            <PageTransition><Routes location={location}>
            <Route index element={<StudentDashboard />} />
            <Route path="instructions" element={<InstructionsPage />} />
            <Route path="profile" element={<StudentProfile />} />
            <Route path="events" element={<StudentEventsPage />} />
            <Route path="calendar" element={<EventCalendarPage />} />
            <Route path="registrations" element={<StudentRegistrations />} />
            <Route path="teams" element={<SportsTeamsPage />} />
            <Route path="tournaments" element={<TournamentsPage />} />
            <Route path="leaderboard" element={<DepartmentLeaderboardPage />} />
            <Route path="results" element={<StudentResults />} />
            <Route path="points" element={<StudentPoints />} />
            <Route path="certificates" element={<StudentCertificates />} />
            <Route path="notifications" element={<NotificationsPage />} />
            <Route path="change-password" element={<ChangePassword />} />
            <Route path="*" element={<NotFoundPage embedded />} />
            </Routes></PageTransition>
          </Suspense>
        </main>

        {moreOpen && (
          <div className="md:hidden fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label="More student pages">
            <button aria-label="Close More menu" className="absolute inset-0 bg-black/40 animate-fade-in" onClick={closeMore} />
            <section className="absolute bottom-[calc(4.25rem+env(safe-area-inset-bottom))] left-3 right-3 max-h-[70dvh] mobile-modal-scroll rounded-2xl bg-white shadow-xl border border-gray-200 p-4 animate-sheet-up">
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-semibold text-gray-900">More</h2>
                <button onClick={closeMore} aria-label="Close menu" className="p-2 rounded-lg text-gray-500 hover:bg-gray-100"><X size={20} /></button>
              </div>
              <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-2">
                {moreMobileItems.map(item => (
                  <NavLink key={item.to} to={item.to} onClick={closeMore}
                    className={({ isActive }) => `flex items-center gap-2.5 rounded-xl p-3 text-sm font-medium transition-colors ${isActive ? 'bg-emerald-50 text-emerald-800' : 'bg-gray-50 text-gray-700 hover:bg-gray-100'}`}>
                    <item.icon size={19} className="shrink-0" /><span className="min-w-0 break-words leading-tight">{item.label}</span>
                  </NavLink>
                ))}
                <button onClick={handleLogout} className="flex items-center gap-2.5 rounded-xl p-3 text-sm font-medium bg-gray-50 text-gray-700 hover:bg-gray-100 transition-colors">
                  <LogOut size={19} className="shrink-0" /><span>Log out</span>
                </button>
              </div>
            </section>
          </div>
        )}

        <nav aria-label="Student navigation" className="md:hidden fixed bottom-0 left-0 right-0 bg-white/95 backdrop-blur-sm border-t border-gray-200 shadow-sm grid grid-cols-5 z-30 safe-area-bottom">
          {primaryMobileItems.map(item => {
            const badgeCount =
              item.label === 'My Registrations' ? pendingInviteCount :
              item.label === 'Sports Teams' ? pendingTeamInviteCount : 0;
            return (
              <NavLink key={item.to} to={item.to} end={item.end}
                className={({ isActive }) => `relative flex flex-col items-center justify-center min-h-14 py-1.5 text-[10px] min-[375px]:text-xs transition-colors active:bg-gray-50 ${isActive ? 'text-emerald-700 font-semibold' : 'text-gray-500'}`}>
                <div className="relative">
                  <item.icon size={20} />
                  {badgeCount > 0 && (
                    <span className="absolute -top-1.5 -right-2 bg-red-500 text-white text-[9px] font-bold px-1 rounded-full min-w-[15px] h-[15px] flex items-center justify-center leading-none">
                      {badgeCount > 9 ? '9+' : badgeCount}
                    </span>
                  )}
                </div>
                <span className="mt-0.5 truncate max-w-full px-0.5 tracking-tight">
                  {item.label === 'My Registrations' ? 'Entries' : item.label === 'Sports Teams' ? 'Teams' : item.label}
                </span>
              </NavLink>
            );
          })}
          <button type="button" onClick={() => setMoreOpen(open => !open)} aria-expanded={moreOpen}
            className={`flex flex-col items-center justify-center min-h-14 py-1.5 text-[10px] min-[375px]:text-xs transition-colors active:bg-gray-50 ${moreOpen || isMoreRoute ? 'text-emerald-700 font-semibold' : 'text-gray-500'}`}>
            <MoreHorizontal size={20} />
            <span className="mt-0.5">More</span>
          </button>
        </nav>
      </div>
    </div>
  );
}
