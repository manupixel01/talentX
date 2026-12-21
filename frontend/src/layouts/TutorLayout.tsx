import { StaggerGroup } from '../components/motion/Transitions';
import { ThemeControl } from '../theme/ThemeProvider';
import { PageTransition } from '../components/motion/Transitions';
import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { Routes, Route, NavLink, useNavigate, useLocation } from 'react-router-dom';
import { LayoutDashboard, Users, LogOut, Award, UserRound, KeyRound, UserCheck, MoreHorizontal, X, Trophy, ClipboardList, Bell, Shield, CalendarDays, Medal } from 'lucide-react';
import { useAuthStore } from '../store/authStore';
import api from '../lib/api';
import toast from 'react-hot-toast';
import { lazyNamed } from '../lib/lazyNamed';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { NotificationBell } from '../components/NotificationBell';
import { StatCard } from '../components/ui/StatCard';
import { useQuery } from '@tanstack/react-query';
import { LoadingSpinner } from '../components/ui/LoadingSpinner';

const StudentsPage = lazyNamed(() => import('../pages/admin/StudentsPage'), 'StudentsPage');
const TutorAccountPage = lazy(() => import('../pages/TutorAccountPage'));
const StudentDetail = lazyNamed(() => import('../pages/admin/StudentDetail'), 'StudentDetail');
const SportsTeamsPage = lazyNamed(() => import('../pages/SportsTeamsPage'), 'SportsTeamsPage');
const TournamentsPage = lazyNamed(() => import('../pages/TournamentsPage'), 'TournamentsPage');
const ReportsPage = lazyNamed(() => import('../pages/admin/ReportsPage'), 'ReportsPage');
const NotificationsPage = lazyNamed(() => import('../pages/NotificationsPage'), 'NotificationsPage');
const DepartmentLeaderboardPage = lazyNamed(() => import('../pages/DepartmentLeaderboardPage'), 'DepartmentLeaderboardPage');
const EventCalendarPage = lazyNamed(() => import('../pages/EventCalendarPage'), 'EventCalendarPage');
const NotFoundPage = lazyNamed(() => import('../pages/NotFoundPage'), 'NotFoundPage');

function TutorHome() {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['tutor-dashboard'],
    queryFn: async () => (await api.get('/dashboard')).data
  });
  if (isLoading) return <LoadingSpinner />;
  if (isError) return (
    <div className="card text-center py-8 space-y-3">
      <p className="text-red-600 font-medium">Failed to load tutor dashboard. Please try again.</p>
      <button type="button" onClick={() => refetch()} className="btn-secondary btn-sm">Retry</button>
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="tx-hero rounded-2xl p-5 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest">Tutor workspace</p>
          <h2 className="mt-1 text-2xl font-bold sm:text-3xl">Department Overview</h2>
          <p className="mt-1">{data?.departmentName || data?.departmentCode} — Student participation, sports teams, and tournaments.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <NavLink to="/tutor/students" className="btn-secondary"><Users size={16} /> Students</NavLink>
          <NavLink to="/tutor/teams" className="btn-primary"><Shield size={16} /> Sports Teams</NavLink>
        </div>
      </div>

      <StaggerGroup className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard label="Department Students" value={data?.totalStudents ?? 0} icon={Users} color="indigo" sub={`${data?.pendingStudentApprovals ?? 0} pending approvals`} />
        <StatCard label="Approved Participation" value={data?.departmentRegistrations ?? 0} icon={Award} color="green" sub={`${data?.departmentPoints ?? 0} total points`} />
        <StatCard label="Sports Teams" value={data?.departmentTeams?.length ?? 0} icon={Shield} color="blue" />
      </StaggerGroup>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="card space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-lg">Department Sports Teams</h3>
            <NavLink to="/tutor/teams" className="text-xs font-semibold text-indigo-600 hover:underline">Manage Teams</NavLink>
          </div>
          {!data?.departmentTeams?.length ? (
            <p className="text-sm text-gray-500 py-4 text-center">No active sports teams in your department yet.</p>
          ) : (
            <div className="space-y-2.5">
              {data.departmentTeams.map((t: any) => (
                <div key={t.id} className="p-3 rounded-lg border border-gray-100 bg-gray-50 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-gray-900">{t.name} <span className="badge badge-indigo ml-1">{t.sport}</span></p>
                    <p className="text-xs text-gray-500">Captain: {t.captain_name} · {t.member_count}/{t.max_members} members · {t.pending_count} pending</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-lg">Top Participating Students</h3>
            <NavLink to="/tutor/reports" className="text-xs font-semibold text-indigo-600 hover:underline">Department Reports</NavLink>
          </div>
          <div className="table-container">
            <table className="table">
              <thead><tr><th>Student</th><th>PRN</th><th>Events</th><th>Points</th></tr></thead>
              <tbody>
                {data?.participatingStudents?.map((s: any) => (
                  <tr key={s.id}>
                    <td className="font-medium">{s.name}</td>
                    <td>{s.prn}</td>
                    <td>{s.events_count}</td>
                    <td className="font-bold text-indigo-600">{s.total_points}</td>
                  </tr>
                ))}
                {!data?.participatingStudents?.length && <tr><td colSpan={4} className="text-center py-4 text-gray-500">No students yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {(data?.departmentTournaments?.length ?? 0) > 0 && (
        <div className="card space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-lg">Department Tournament Progress</h3>
            <NavLink to="/tutor/tournaments" className="text-xs font-semibold text-indigo-600 hover:underline">All Tournaments</NavLink>
          </div>
          <div className="table-container">
            <table className="table">
              <thead><tr><th>Tournament</th><th>Sport</th><th>Team</th><th>P</th><th>W-D-L</th><th>Pts</th></tr></thead>
              <tbody>
                {data.departmentTournaments.map((row: any, i: number) => (
                  <tr key={i}>
                    <td className="font-medium">{row.name}</td>
                    <td>{row.sport}</td>
                    <td>{row.team_name}</td>
                    <td>{row.matches_played}</td>
                    <td>{row.wins}-{row.draws}-{row.losses}</td>
                    <td className="font-bold text-indigo-600">{row.points}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

export default function TutorLayout() {
  const [moreOpen, setMoreOpen] = useState(false);
  const closeMore = useCallback(() => setMoreOpen(false), []);
  useDialogA11y(moreOpen, closeMore);
  const { user, logout } = useAuthStore();
  const navigate = useNavigate();
  const location = useLocation();
  useEffect(() => { setMoreOpen(false); }, [location.pathname]);
  const handleLogout = async () => {
    try { await api.post('/auth/logout'); } catch {}
    logout(); toast.success('Logged out successfully'); navigate('/tutor/login');
  };

  const navItems = [
    { to: '/tutor', label: 'Overview', icon: LayoutDashboard, end: true },
    { to: '/tutor/student-approvals', label: 'Approve / Reject', icon: UserCheck },
    { to: '/tutor/students', label: 'Students', icon: Users },
    { to: '/tutor/teams', label: 'Sports Teams', icon: Shield },
    { to: '/tutor/tournaments', label: 'Tournaments', icon: Trophy },
    { to: '/tutor/calendar', label: 'Event Calendar', icon: CalendarDays },
    { to: '/tutor/leaderboard', label: 'Dept Leaderboard', icon: Medal },
    { to: '/tutor/reports', label: 'Reports', icon: ClipboardList },
    { to: '/tutor/notifications', label: 'Notifications', icon: Bell },
    { to: '/tutor/profile', label: 'My Profile', icon: UserRound },
    { to: '/tutor/change-password', label: 'Change Password', icon: KeyRound },
  ];

  const primaryMobileItems = navItems.slice(0, 4);
  const moreMobileItems = navItems.slice(4);
  const isMoreRoute = moreMobileItems.some(item => location.pathname === item.to || location.pathname.startsWith(item.to + '/'));

  const Sidebar = () => (
    <aside className="flex flex-col h-full tx-sidebar text-white">
      <div className="p-5 border-b border-white/10 flex items-center gap-3">
        <div className="w-9 h-9 rounded-lg bg-indigo-600 flex items-center justify-center"><Award size={20}/></div>
        <div><p className="font-bold">TalentX</p><p className="text-xs text-gray-400">Department Tutor</p></div>
      </div>
      <div className="px-5 py-4 border-b border-white/10"><p className="font-semibold text-sm">{user?.name}</p><p className="text-xs text-indigo-300 mt-1">{user?.departmentName || user?.departmentCode}</p></div>
      <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
        {navItems.map(item => <NavLink key={item.to} end={item.end} to={item.to} className={({isActive}) => `sidebar-link ${isActive ? 'active' : ''}`}><item.icon size={18}/><span>{item.label}</span></NavLink>)}
      </nav>
      <button onClick={handleLogout} className="m-3 p-3 flex items-center gap-3 text-gray-300 hover:text-white hover:bg-white/10 rounded-lg"><LogOut size={18}/> Sign out</button>
    </aside>
  );

  return <div className="flex min-h-[100dvh] bg-gray-50">
    <div className="hidden md:flex md:w-64 md:flex-shrink-0 md:sticky md:top-0 md:h-[100dvh]"><Sidebar /></div>
    <div className="flex-1 min-w-0 flex flex-col">
      <header className="tx-topbar sticky top-0 z-20 bg-white border-b border-gray-200 px-3 sm:px-6 py-3 sm:py-4 flex items-center gap-3 min-h-14">
        <h1 className="font-semibold text-gray-800 text-sm sm:text-base truncate flex-1">TalentX · Department Tutor Portal</h1>
        <ThemeControl />
          <NotificationBell notificationsPath="/tutor/notifications" />
        <span className="hidden sm:block text-sm text-gray-500 truncate max-w-48">{user?.name}</span>
      </header>
      <main className="flex-1 min-w-0 p-3 sm:p-4 md:p-6 pb-[calc(5.25rem+env(safe-area-inset-bottom))] md:pb-6">
        <Suspense fallback={<LoadingSpinner />}>
          <PageTransition><Routes location={location}>
          <Route index element={<TutorHome/>}/>
          <Route path="students" element={<StudentsPage/>}/>
          <Route path="students/:id" element={<StudentDetail/>}/>
          <Route path="teams" element={<SportsTeamsPage/>}/>
          <Route path="tournaments" element={<TournamentsPage/>}/>
          <Route path="calendar" element={<EventCalendarPage/>}/>
          <Route path="leaderboard" element={<DepartmentLeaderboardPage/>}/>
          <Route path="reports" element={<ReportsPage/>}/>
          <Route path="notifications" element={<NotificationsPage/>}/>
          <Route path="profile" element={<TutorAccountPage section="profile"/>}/>
          <Route path="change-password" element={<TutorAccountPage section="password"/>}/>
          <Route path="student-approvals" element={<TutorAccountPage section="approvals"/>}/>
          <Route path="*" element={<NotFoundPage embedded />}/>
          </Routes></PageTransition>
        </Suspense>
      </main>
      {moreOpen && (
        <div className="md:hidden fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label="More tutor pages">
          <button aria-label="Close More menu" className="absolute inset-0 bg-black/40 animate-fade-in" onClick={closeMore} />
          <section className="absolute bottom-[calc(4.25rem+env(safe-area-inset-bottom))] left-3 right-3 max-h-[70dvh] mobile-modal-scroll rounded-2xl bg-white shadow-xl border border-gray-200 p-4 animate-sheet-up">
            <div className="flex items-center justify-between mb-3">
              <div><h2 className="font-semibold text-gray-900">More</h2><p className="text-sm text-gray-500">{user?.name} · Tutor</p></div>
              <button onClick={closeMore} aria-label="Close menu" className="p-2 rounded-lg text-gray-500 hover:bg-gray-100"><X size={20}/></button>
            </div>
            <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-2">
              {moreMobileItems.map(item => (
                <NavLink key={item.to} to={item.to} onClick={closeMore}
                  className={({ isActive }) => `flex items-center gap-2.5 rounded-xl p-3 text-sm font-medium transition-colors ${isActive ? 'bg-indigo-50 text-indigo-800' : 'bg-gray-50 text-gray-700 hover:bg-gray-100'}`}>
                  <item.icon size={19} className="shrink-0"/><span className="min-w-0 break-words leading-tight">{item.label}</span>
                </NavLink>
              ))}
              <button onClick={handleLogout} className="flex items-center gap-2.5 rounded-xl p-3 text-sm font-medium bg-gray-50 text-gray-700 hover:bg-gray-100 transition-colors">
                <LogOut size={19} className="shrink-0"/><span>Log out</span>
              </button>
            </div>
          </section>
        </div>
      )}
      <nav aria-label="Tutor navigation" className="md:hidden fixed bottom-0 left-0 right-0 bg-white/95 backdrop-blur-sm border-t border-gray-200 shadow-sm grid grid-cols-5 z-30 safe-area-bottom">
        {primaryMobileItems.map(item => (
          <NavLink key={item.to} to={item.to} end={item.end}
            className={({ isActive }) => `flex flex-col items-center justify-center min-h-14 py-1.5 text-[10px] min-[375px]:text-xs transition-colors active:bg-gray-50 ${isActive ? 'text-indigo-700 font-semibold' : 'text-gray-500'}`}>
            <item.icon size={20}/>
            <span className="mt-0.5 truncate max-w-full px-0.5 tracking-tight">
              {item.label === 'Approve / Reject' ? 'Approvals' : item.label === 'Sports Teams' ? 'Teams' : item.label}
            </span>
          </NavLink>
        ))}
        <button type="button" onClick={() => setMoreOpen(open => !open)} aria-expanded={moreOpen}
          className={`flex flex-col items-center justify-center min-h-14 py-1.5 text-[10px] min-[375px]:text-xs transition-colors active:bg-gray-50 ${moreOpen || isMoreRoute ? 'text-indigo-700 font-semibold' : 'text-gray-500'}`}>
          <MoreHorizontal size={20}/><span className="mt-0.5">More</span>
        </button>
      </nav>
    </div>
  </div>;
}
