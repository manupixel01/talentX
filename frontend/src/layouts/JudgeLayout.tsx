import { ThemeControl } from '../theme/ThemeProvider';
import { PageTransition } from '../components/motion/Transitions';
import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LoadingSpinner } from '../components/ui/LoadingSpinner';
import { Routes, Route, NavLink, useNavigate, useLocation } from 'react-router-dom';
import { LogOut, LayoutDashboard, Calendar, CheckCircle, Award, BookOpen, MoreHorizontal, X, UserRound, Trophy, Bell, CalendarDays, Medal } from 'lucide-react';
import { useAuthStore } from '../store/authStore';
import toast from 'react-hot-toast';
import api from '../lib/api';
import { lazyNamed } from '../lib/lazyNamed';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { NotificationBell } from '../components/NotificationBell';

const JudgeDashboard = lazyNamed(() => import('../pages/judge/JudgeDashboard'), 'JudgeDashboard');
const JudgeEventsPage = lazyNamed(() => import('../pages/judge/JudgeEventsPage'), 'JudgeEventsPage');
const JudgeEventDetail = lazyNamed(() => import('../pages/judge/JudgeEventDetail'), 'JudgeEventDetail');
const JudgeResultsPage = lazyNamed(() => import('../pages/judge/JudgeResultsPage'), 'JudgeResultsPage');
const InstructionsPage = lazyNamed(() => import('../pages/InstructionsPage'), 'InstructionsPage');
const JudgeProfilePage = lazyNamed(() => import('../pages/judge/JudgeProfilePage'), 'JudgeProfilePage');
const TournamentsPage = lazyNamed(() => import('../pages/TournamentsPage'), 'TournamentsPage');
const NotificationsPage = lazyNamed(() => import('../pages/NotificationsPage'), 'NotificationsPage');
const DepartmentLeaderboardPage = lazyNamed(() => import('../pages/DepartmentLeaderboardPage'), 'DepartmentLeaderboardPage');
const EventCalendarPage = lazyNamed(() => import('../pages/EventCalendarPage'), 'EventCalendarPage');
const NotFoundPage = lazyNamed(() => import('../pages/NotFoundPage'), 'NotFoundPage');

export default function JudgeLayout() {
  const { user, logout } = useAuthStore();
  const navigate = useNavigate();
  const location = useLocation();
  const [moreOpen, setMoreOpen] = useState(false);
  const closeMore = useCallback(() => setMoreOpen(false), []);
  useDialogA11y(moreOpen, closeMore);
  useEffect(() => { setMoreOpen(false); }, [location.pathname]);
  const { data: judgeProfile, isLoading: profileLoading, isError: profileError } = useQuery({
    queryKey: ['judge-my-profile'],
    queryFn: async () => (await api.get('/judges/my/profile')).data,
    retry: 1
  });
  const profileComplete = !!judgeProfile && [judgeProfile.name, judgeProfile.email, judgeProfile.phone].every(value => typeof value === 'string' && value.trim().length > 0);

  const handleLogout = async () => {
    try { await api.post('/auth/logout'); } catch {}
    logout(); toast.success('Logged out'); navigate('/judge/login');
  };

  const navItems = [
    { to: '/judge', label: 'Dashboard', icon: LayoutDashboard, end: true },
    { to: '/judge/instructions', label: 'Instructions', icon: BookOpen },
    { to: '/judge/events', label: 'My Events', icon: Calendar },
    { to: '/judge/tournaments', label: 'Matches', icon: Trophy },
    { to: '/judge/calendar', label: 'Calendar', icon: CalendarDays },
    { to: '/judge/leaderboard', label: 'Leaderboard', icon: Medal },
    { to: '/judge/results', label: 'Results', icon: CheckCircle },
    { to: '/judge/notifications', label: 'Notifications', icon: Bell },
    { to: '/judge/profile', label: 'My Profile', icon: UserRound },
  ];

  const Sidebar = () => (
    <div className="flex flex-col h-full tx-sidebar text-white">
      <div className="p-4 border-b border-white/10">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 bg-blue-600 rounded-lg flex items-center justify-center"><Award size={20} /></div>
          <div><p className="font-bold text-sm">TalentX</p><p className="text-xs text-slate-400">Judge Portal</p></div>
        </div>
      </div>
      <nav className="flex-1 p-3 space-y-0.5 overflow-y-auto">
        {navItems.map(item => (
          <NavLink key={item.to} to={item.to} end={item.end}
            className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}>
            <item.icon size={18} /><span>{item.label}</span>
          </NavLink>
        ))}
      </nav>
      <div className="p-3 border-t border-white/10">
        <div className="flex items-center gap-3 px-3 py-2">
          <div className="w-8 h-8 bg-blue-600 rounded-full flex items-center justify-center text-xs font-bold">{user?.name?.charAt(0)}</div>
          <div className="flex-1 min-w-0"><p className="text-sm font-medium truncate">{user?.name}</p><p className="text-xs text-slate-400">Judge</p></div>
          <button onClick={handleLogout} aria-label="Log out" className="p-2 text-slate-400 hover:text-white"><LogOut size={18} /></button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-[100dvh] bg-gray-50">
      <div className="hidden md:flex md:w-64 md:flex-shrink-0 md:sticky md:top-0 md:h-[100dvh] flex-col"><Sidebar /></div>
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="tx-topbar sticky top-0 z-20 bg-white border-b border-gray-200 px-3 sm:px-4 py-3 flex items-center gap-3 sm:gap-4 min-h-14">
          <h1 className="font-semibold text-gray-800 flex-1 min-w-0 text-sm sm:text-base truncate">TalentX · Judge Portal</h1>
          <ThemeControl />
          <NotificationBell notificationsPath="/judge/notifications" />
          <span className="text-sm text-gray-500 hidden sm:block truncate max-w-40">{user?.name}</span>
        </header>
        <main className="flex-1 min-w-0 p-3 sm:p-4 md:p-6 pb-[calc(5.25rem+env(safe-area-inset-bottom))] md:pb-6">
          <Suspense fallback={<LoadingSpinner />}>
            {profileLoading ? <LoadingSpinner /> : profileError ? <div className="card text-center text-red-600">Unable to verify your judge profile. Please refresh or contact the administrator.</div> : !profileComplete ? <JudgeProfilePage onboarding /> : <PageTransition><Routes location={location}>
              <Route index element={<JudgeDashboard />} />
              <Route path="instructions" element={<InstructionsPage />} />
              <Route path="events" element={<JudgeEventsPage />} />
              <Route path="events/:id" element={<JudgeEventDetail />} />
              <Route path="tournaments" element={<TournamentsPage />} />
              <Route path="calendar" element={<EventCalendarPage />} />
              <Route path="leaderboard" element={<DepartmentLeaderboardPage />} />
              <Route path="results" element={<JudgeResultsPage />} />
              <Route path="notifications" element={<NotificationsPage />} />
              <Route path="profile" element={<JudgeProfilePage />} />
              <Route path="*" element={<NotFoundPage embedded />} />
            </Routes></PageTransition>}
          </Suspense>
        </main>
        {profileComplete && moreOpen && (
          <div className="md:hidden fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label="Judge menu">
            <button aria-label="Close menu" className="absolute inset-0 bg-black/40 animate-fade-in" onClick={closeMore} />
            <section className="absolute bottom-[calc(4.25rem+env(safe-area-inset-bottom))] left-3 right-3 max-h-[70dvh] mobile-modal-scroll rounded-2xl bg-white shadow-xl border border-gray-200 p-4 animate-sheet-up">
              <div className="flex items-center justify-between mb-3">
                <div><h2 className="font-semibold text-gray-900">Account</h2><p className="text-sm text-gray-500">{user?.name} · Judge</p></div>
                <button onClick={closeMore} aria-label="Close menu" className="p-2 rounded-lg text-gray-500 hover:bg-gray-100"><X size={20}/></button>
              </div>
              <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-2">
                {navItems.slice(4).map(item => (
                  <NavLink key={item.to} to={item.to} onClick={closeMore}
                    className={({ isActive }) => `flex items-center gap-2.5 rounded-xl p-3 text-sm font-medium transition-colors ${isActive ? 'bg-blue-50 text-blue-800' : 'bg-gray-50 text-gray-700 hover:bg-gray-100'}`}>
                    <item.icon size={19} className="shrink-0"/><span className="min-w-0 break-words leading-tight">{item.label}</span>
                  </NavLink>
                ))}
                <button onClick={handleLogout} className="flex items-center gap-2.5 rounded-xl p-3 text-sm font-medium bg-gray-50 text-gray-700 hover:bg-gray-100 transition-colors"><LogOut size={19} className="shrink-0"/><span>Log out</span></button>
              </div>
            </section>
          </div>
        )}
        {profileComplete && <nav aria-label="Judge navigation" className="md:hidden fixed bottom-0 left-0 right-0 bg-white/95 backdrop-blur-sm border-t border-gray-200 shadow-sm grid grid-cols-5 z-30 safe-area-bottom">
          {navItems.slice(0, 4).map(item => (
            <NavLink key={item.to} to={item.to} end={item.end}
              className={({ isActive }) => `flex flex-col items-center justify-center min-h-14 py-1.5 text-[10px] min-[375px]:text-xs transition-colors active:bg-gray-50 ${isActive ? 'text-blue-700 font-semibold' : 'text-gray-500'}`}>
              <item.icon size={20}/><span className="mt-0.5 truncate max-w-full px-0.5">{item.label}</span>
            </NavLink>
          ))}
          <button type="button" onClick={() => setMoreOpen(open => !open)} aria-expanded={moreOpen}
            className={`flex flex-col items-center justify-center min-h-14 py-1.5 text-[10px] min-[375px]:text-xs transition-colors active:bg-gray-50 ${moreOpen || navItems.slice(4).some(i => location.pathname.startsWith(i.to)) ? 'text-blue-700 font-semibold' : 'text-gray-500'}`}>
            <MoreHorizontal size={20}/><span className="mt-0.5">More</span>
          </button>
        </nav>}
      </div>
    </div>
  );
}
