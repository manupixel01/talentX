import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';
import { AdminAnalyticsSection } from '../../components/admin/AdminAnalyticsSection';
import api from '../../lib/api';
import { useAuthStore } from '../../store/authStore';
import { DashboardData } from '../../types';

export function AdminDashboard() {
  const { user } = useAuthStore();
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
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <h2 className="text-2xl font-bold text-gray-900">{dashboardTitle}</h2>
      </div>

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
