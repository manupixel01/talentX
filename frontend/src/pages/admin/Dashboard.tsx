import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';
import { AdminAnalyticsSection } from '../../components/admin/AdminAnalyticsSection';
import api from '../../lib/api';
import { useAuthStore } from '../../store/authStore';
import { DashboardData } from '../../types';
import { Link } from 'react-router-dom';
import { UserCog, UserMinus, ArrowRight } from 'lucide-react';
import { usePendingCounts } from '../../hooks/usePendingCounts';

export function AdminDashboard() {
  const { user } = useAuthStore();
  const { data: pendingCounts, isLoading: pendingCountsLoading, isError: pendingCountsError } = usePendingCounts();
  const dashboardTitle =
    user?.role === 'owner'
      ? 'Owner Dashboard'
      : user?.role === 'superadmin'
        ? 'Super Admin Dashboard'
        : 'Admin Dashboard';
  const { data, isLoading, error } = useQuery({
    queryKey: ['adminDashboard'],
    queryFn: async () => {
      const res = await api.get('/dashboard');
      return res.data as DashboardData;
    }
  });

  if (isLoading) return <LoadingSpinner />;
  if (error || !data) return <div className="text-red-500">Failed to load dashboard</div>;

  return (
    <div className="space-y-8">
      <div className="tx-hero rounded-2xl p-5 sm:p-7">
        <p className="text-xs font-semibold uppercase tracking-widest">TalentX workspace</p>
        <h2 className="mt-1 text-2xl font-bold sm:text-3xl">{dashboardTitle}</h2>
        <p className="mt-2 text-sm">Manage campus events, participation, and reports.</p>
      </div>

      <section aria-labelledby="needs-attention-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="needs-attention-heading" className="text-lg font-semibold text-gray-900">Needs your attention</h3>
          {!pendingCountsLoading && !pendingCountsError && pendingCounts?.total === 0 && <span className="badge badge-green">All caught up</span>}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Link to={`/${user?.role}/student-approvals`} className="card group flex items-center gap-4 hover:shadow-md focus-visible:ring-2 focus-visible:ring-indigo-500">
            <span className="w-11 h-11 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center"><UserCog size={22} /></span>
            <span className="flex-1"><span className="block font-semibold text-gray-900">Student Account Requests</span><span className="text-sm text-gray-500">{pendingCountsLoading ? 'Loading counts…' : pendingCountsError ? 'Counts unavailable' : `${pendingCounts?.studentApprovals.total} total · ${pendingCounts?.studentApprovals.pending} pending · ${pendingCounts?.studentApprovals.approved} approved · ${pendingCounts?.studentApprovals.rejected} rejected`}</span></span>
            <ArrowRight size={18} className="text-gray-400 transition-transform group-hover:translate-x-1" />
          </Link>
          <Link to={`/${user?.role}/withdrawals`} className="card group flex items-center gap-4 hover:shadow-md focus-visible:ring-2 focus-visible:ring-indigo-500">
            <span className="w-11 h-11 rounded-xl bg-red-50 text-red-600 flex items-center justify-center"><UserMinus size={22} /></span>
            <span className="flex-1"><span className="block font-semibold text-gray-900">Withdrawal Requests</span><span className="text-sm text-gray-500">{pendingCountsLoading ? 'Loading counts…' : pendingCountsError ? 'Counts unavailable' : `${pendingCounts?.eventWithdrawals.total} total · ${pendingCounts?.eventWithdrawals.pending} pending · ${pendingCounts?.eventWithdrawals.approved} approved · ${pendingCounts?.eventWithdrawals.rejected} rejected`}</span></span>
            <ArrowRight size={18} className="text-gray-400 transition-transform group-hover:translate-x-1" />
          </Link>
        </div>
      </section>

      <AdminAnalyticsSection />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="card">
          <h3 className="font-semibold text-lg mb-4">Top Students</h3>
          <div className="table-container">
            <table className="table">
              <thead>
                <tr><th>Rank</th><th>Name</th><th>Points</th></tr>
              </thead>
              <tbody>
                {data.topStudents?.map((s) => (
                  <tr key={s.student_id}>
                    <td><span className="badge badge-amber">#{s.rank}</span></td>
                    <td className="font-medium">{s.student_name}</td>
                    <td className="font-bold text-indigo-600">{s.total_points}</td>
                  </tr>
                ))}
                {!data.topStudents?.length && <tr><td colSpan={3} className="text-center py-4">No data</td></tr>}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <h3 className="font-semibold text-lg mb-4">Tournament Standings</h3>
          <div className="table-container">
            <table className="table">
              <thead>
                <tr><th>Tournament</th><th>Team</th><th>W-D-L</th><th>Pts</th></tr>
              </thead>
              <tbody>
                {data.tournamentStandings?.slice(0, 6).map((row: any, idx: number) => (
                  <tr key={idx}>
                    <td className="text-xs">{row.tournament_name}</td>
                    <td className="font-medium">{row.team_name}</td>
                    <td className="text-xs">{row.wins}-{row.draws}-{row.losses}</td>
                    <td className="font-bold text-indigo-600">{row.points}</td>
                  </tr>
                ))}
                {!data.tournamentStandings?.length && <tr><td colSpan={4} className="text-center py-4 text-gray-500">No active standings</td></tr>}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <h3 className="font-semibold text-lg mb-4">Recent Activity</h3>
          <div className="space-y-3">
            {data.recentActivity?.map((log) => (
              <div key={log.id} className="flex gap-3 text-sm">
                <div className="w-2 h-2 mt-1.5 rounded-full bg-indigo-500 flex-shrink-0" />
                <div className="min-w-0">
                  <p className="text-gray-900 text-xs font-medium">{log.action} · {log.details || log.entity_type}</p>
                  <p className="text-[11px] text-gray-500">{log.username || 'system'} · {new Date(log.created_at).toLocaleString()}</p>
                </div>
              </div>
            ))}
            {!data.recentActivity?.length && <p className="text-gray-500 text-sm">No recent activity.</p>}
          </div>
        </div>
      </div>
    </div>
  );
}
