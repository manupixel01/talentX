import { StaggerGroup } from '../../components/motion/Transitions';
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useAuthStore } from '../../store/authStore';
import api from '../../lib/api';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';
import { StatCard } from '../../components/ui/StatCard';
import { Calendar, Edit3, CheckCircle, Trophy } from 'lucide-react';

export function JudgeDashboard() {
  const { user } = useAuthStore();
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ['judge-dashboard'], queryFn: async () => (await api.get('/dashboard')).data });

  if (isLoading) return <LoadingSpinner />;
  if (isError) return (
    <div className="card text-center py-8 space-y-3">
      <p className="text-red-600 font-medium">Failed to load judge dashboard. Please try again.</p>
      <button onClick={() => refetch()} className="btn-secondary btn-sm">Retry</button>
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="tx-hero text-white rounded-2xl p-6 sm:p-8 shadow-sm">
        <h2 className="text-2xl sm:text-3xl font-bold mb-2">Welcome, {user?.name}!</h2>
        <p className="text-blue-100">Here's your judging and match officiating overview.</p>
      </div>

      <StaggerGroup className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
        <StatCard label="Assigned Events" value={data?.totalEvents ?? data?.assignedEvents?.length ?? 0} icon={Calendar} color="blue" />
        <StatCard label="Pending Scoring" value={data?.pendingScores || 0} icon={Edit3} color="amber" />
        <StatCard label="Completed Events" value={data?.submittedCount || 0} icon={CheckCircle} color="green" />
        <StatCard label="Assigned Matches" value={data?.assignedMatches?.length || 0} icon={Trophy} color="purple" />
      </StaggerGroup>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="card space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-lg">Assigned Events</h3>
            <Link to="/judge/events" className="text-xs font-semibold text-blue-600 hover:underline">Open Scoring</Link>
          </div>
          {!data?.assignedEvents?.length ? (
            <p className="text-sm text-gray-500 py-4 text-center">No events assigned yet.</p>
          ) : (
            <div className="space-y-2.5">
              {data.assignedEvents.slice(0, 6).map((e: any) => (
                <Link key={e.id} to={`/judge/events/${e.id}`} className="block p-3 rounded-lg border border-gray-100 bg-gray-50 hover:border-blue-300 transition-colors">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-semibold text-gray-900">{e.name}</p>
                    <span className={`badge ${e.is_submitted ? 'badge-green' : 'badge-amber'}`}>
                      {e.is_submitted ? 'Submitted' : 'Pending'}
                    </span>
                  </div>
                  <p className="text-xs text-gray-500 mt-1">{e.category_name} · {e.date || 'Date TBD'} {e.time || ''} · {e.participant_count} participants</p>
                </Link>
              ))}
            </div>
          )}
        </div>

        <div className="card space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-lg">Assigned Match Schedule</h3>
            <Link to="/judge/tournaments" className="text-xs font-semibold text-blue-600 hover:underline">View Tournaments</Link>
          </div>
          {!data?.assignedMatches?.length ? (
            <p className="text-sm text-gray-500 py-4 text-center">No tournament matches assigned.</p>
          ) : (
            <div className="space-y-2.5">
              {data.assignedMatches.slice(0, 6).map((m: any) => (
                <div key={m.id} className="p-3 rounded-lg border border-gray-100 bg-gray-50 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-sm text-gray-900">{m.tournament_name} · {m.round_name}</p>
                    <p className="text-xs text-gray-600">{m.team_a_name || 'TBD'} vs {m.team_b_name || 'TBD'} · {m.match_date || 'TBD'} {m.venue ? `· ${m.venue}` : ''}</p>
                  </div>
                  <span className={`badge ${m.status === 'completed' ? 'badge-green' : 'badge-blue'}`}>{m.status}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
