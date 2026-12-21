import { StaggerGroup } from '../../components/motion/Transitions';
import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import api from '../../lib/api';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';
import { StatCard } from '../../components/ui/StatCard';
import { Calendar, Award, FileText, Users, Trophy, Clock, CheckCircle, XCircle, Sparkles } from 'lucide-react';
import { formatChestNumber, getMedalEmoji, formatDateTime } from '../../lib/utils';
import { Result } from '../../types';
import toast from 'react-hot-toast';

const timelineBadge: Record<string, { color: string; icon: any }> = {
  registration: { color: 'bg-blue-100 text-blue-700', icon: Calendar },
  team_invitation: { color: 'bg-violet-100 text-violet-700', icon: Users },
  team_accepted: { color: 'bg-emerald-100 text-emerald-700', icon: Users },
  team_rejected: { color: 'bg-red-100 text-red-700', icon: XCircle },
  result: { color: 'bg-amber-100 text-amber-700', icon: Sparkles },
  certificate: { color: 'bg-purple-100 text-purple-700', icon: FileText },
};

export function StudentDashboard() {
  const queryClient = useQueryClient();
  const [timelineLimit, setTimelineLimit] = useState(8);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['student-dashboard'],
    queryFn: async () => (await api.get('/dashboard')).data,
  });

  const { data: timelineRes, isFetching: timelineFetching } = useQuery({
    queryKey: ['student-timeline', timelineLimit],
    queryFn: async () => (await api.get('/dashboard/student-timeline', { params: { page: 1, limit: timelineLimit } })).data,
  });

  const respondTeamMut = useMutation({
    mutationFn: ({ teamId, action }: { teamId: number; action: 'accept' | 'reject' }) =>
      api.post(`/teams/${teamId}/respond`, { action }),
    onSuccess: (_, vars) => {
      toast.success(vars.action === 'accept' ? 'Joined sports team!' : 'Invitation declined');
      queryClient.invalidateQueries({ queryKey: ['student-dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['student-timeline'] });
      queryClient.invalidateQueries({ queryKey: ['my-team-invitations'] });
      queryClient.invalidateQueries({ queryKey: ['my-sports-teams'] });
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Action failed'),
  });

  if (isLoading) return <LoadingSpinner />;
  if (isError) return (
    <div className="card text-center py-8 space-y-3">
      <p className="text-red-600 font-medium">Failed to load dashboard. Please try again.</p>
      <button onClick={() => refetch()} className="btn-secondary btn-sm">Retry</button>
    </div>
  );

  const summary = data?.registrationsSummary || { approved: 0, pending: 0, rejected: 0, total: 0 };
  const timelineItems: any[] = timelineRes?.data || [];
  const hasMoreTimeline = Boolean(timelineRes?.hasMore);

  return (
    <div className="space-y-6">
      <div className="tx-hero text-white rounded-2xl p-5 sm:p-8 shadow-sm flex flex-col sm:flex-row sm:justify-between sm:items-center gap-4">
        <div>
          <h2 className="text-2xl sm:text-3xl font-bold mb-2 break-words">Welcome, {data?.profile?.name}!</h2>
          <p className="text-emerald-100">
            {data?.profile?.department_code || 'Department'} · PRN {data?.profile?.prn} · Semester {data?.profile?.semester || 1}
          </p>
        </div>
        <div className="text-center bg-white/20 px-6 py-3 sm:py-4 rounded-xl self-start sm:self-auto">
          <p className="text-emerald-100 text-xs sm:text-sm font-medium">Chest Number</p>
          <p className="text-2xl sm:text-4xl font-bold font-mono">{formatChestNumber(data?.profile?.chest_number) || '-'}</p>
        </div>
      </div>

      <StaggerGroup className="grid grid-cols-2 md:grid-cols-4 gap-4 md:gap-6">
        <StatCard label="Registered Events" value={data?.registeredEventsCount || 0} icon={Calendar} color="blue" sub={`${summary.approved} approved · ${summary.pending} pending`} />
        <StatCard label="My Sports Teams" value={data?.myTeams?.length || 0} icon={Users} color="indigo" sub={`${data?.pendingTeamInvitations?.length || 0} pending invites`} />
        <StatCard label="Total Points" value={data?.totalPoints || 0} icon={Award} color="amber" sub={`Rank #${data?.rank || '-'}`} />
        <StatCard label="Certificates" value={data?.certificatesCount || 0} icon={FileText} color="purple" sub={`${data?.results?.length || 0} finalized results`} />
      </StaggerGroup>

      {/* Pending Team Invitations */}
      {(data?.pendingTeamInvitations?.length ?? 0) > 0 && (
        <div className="card border-l-4 border-violet-500 bg-violet-50/40 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-lg text-violet-800">Pending Sports Team Invitations</h3>
            <Link to="/student/teams" className="text-xs font-semibold text-violet-700 hover:underline">Manage Teams</Link>
          </div>
          <div className="space-y-2">
            {data.pendingTeamInvitations.map((inv: any) => (
              <div key={inv.id} className="p-3 rounded-lg bg-white border border-violet-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <p className="font-semibold text-gray-900">{inv.team_name} <span className="badge badge-indigo ml-1">{inv.sport}</span></p>
                  <p className="text-xs text-gray-500">Captain: {inv.captain_name} · Dept: {inv.department_code}</p>
                </div>
                <div className="flex gap-2">
                  <button type="button" onClick={() => respondTeamMut.mutate({ teamId: inv.team_id, action: 'accept' })} className="btn-success btn-sm">Accept</button>
                  <button type="button" onClick={() => respondTeamMut.mutate({ teamId: inv.team_id, action: 'reject' })} className="btn-danger btn-sm">Reject</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="card space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-lg">Upcoming Events & Matches</h3>
            <Link to="/student/calendar" className="text-xs font-semibold text-emerald-700 hover:underline">Event Calendar</Link>
          </div>
          {!data?.upcomingEvents?.length && !data?.upcomingMatches?.length ? (
            <p className="text-sm text-gray-500 py-4 text-center">No upcoming events or matches scheduled.</p>
          ) : (
            <div className="space-y-2.5">
              {data?.upcomingEvents?.slice(0, 4).map((e: any) => (
                <div key={`ev-${e.id}`} className="p-3 rounded-lg border border-gray-100 bg-gray-50 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-gray-900 truncate">{e.name}</p>
                    <p className="text-xs text-gray-500">{e.category_name} · {e.date || 'Date TBD'} {e.venue ? `· ${e.venue}` : ''}</p>
                  </div>
                  <span className={`badge shrink-0 ${e.registration_status === 'pending_group' ? 'badge-purple' : e.registration_status === 'withdrawal_pending' ? 'badge-amber' : 'badge-green'}`}>
                    {e.registration_status === 'pending_group'
                      ? 'Awaiting Group'
                      : e.registration_status === 'withdrawal_pending'
                      ? 'Withdrawal Pending'
                      : 'Registered'}
                  </span>
                </div>
              ))}
              {data?.upcomingMatches?.slice(0, 4).map((m: any) => (
                <div key={`m-${m.id}`} className="p-3 rounded-lg border border-indigo-100 bg-indigo-50/40 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-gray-900 truncate flex items-center gap-1.5">
                      <Trophy size={14} className="text-amber-600" /> {m.tournament_name} · {m.round_name}
                    </p>
                    <p className="text-xs text-gray-600">{m.team_a_name || 'TBD'} vs {m.team_b_name || 'TBD'} · {m.match_date || 'TBD'}</p>
                  </div>
                  <span className="badge badge-indigo">{m.sport}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-lg">My Sports Teams</h3>
            <Link to="/student/teams" className="text-xs font-semibold text-emerald-700 hover:underline">View All</Link>
          </div>
          {!data?.myTeams?.length ? (
            <p className="text-sm text-gray-500 py-4 text-center">Not a member of any sports team yet.</p>
          ) : (
            <div className="space-y-2.5">
              {data.myTeams.map((t: any) => (
                <div key={t.id} className="p-3 rounded-lg border border-gray-100 bg-gray-50 flex items-center justify-between">
                  <div>
                    <p className="font-semibold text-gray-900">{t.name} <span className="badge badge-indigo ml-1">{t.sport}</span></p>
                    <p className="text-xs text-gray-500">Captain: {t.captain_name} · {t.member_count} players</p>
                  </div>
                  <span className={`badge ${t.my_role === 'captain' ? 'badge-amber' : 'badge-green'}`}>{t.my_role}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="card">
          <h3 className="font-bold text-lg mb-4">Recent Results & Achievements</h3>
          <div className="space-y-3">
            {data?.results?.slice(0, 5).map((r: Result) => (
              <div key={r.id} className="flex justify-between items-start gap-3 p-3 border rounded-lg border-gray-100 bg-gray-50/50">
                <div className="min-w-0 flex-1">
                  <p className="font-bold text-gray-900 break-words">{r.event_name}</p>
                  <p className="text-xs text-gray-500">{r.category_name}</p>
                </div>
                <div className="text-right">
                  <p className="font-bold text-lg">{r.position} {getMedalEmoji(r.position)}</p>
                  <p className="text-xs font-bold text-emerald-600">+{r.points_awarded} pts</p>
                </div>
              </div>
            ))}
            {!data?.results?.length && <p className="text-sm text-gray-500 text-center py-4">No results yet.</p>}
          </div>
        </div>

        {/* Paginated Activity Timeline */}
        <div className="card space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-lg flex items-center gap-2"><Clock size={18} /> Activity Timeline</h3>
            <span className="text-xs text-gray-500">{timelineRes?.total ?? 0} total</span>
          </div>
          {timelineItems.length === 0 ? (
            <p className="text-sm text-gray-500 text-center py-6">No activity recorded yet.</p>
          ) : (
            <div className="space-y-3">
              {timelineItems.map((item: any) => {
                const cfg = timelineBadge[item.kind] || { color: 'bg-gray-100 text-gray-700', icon: Clock };
                const Icon = cfg.icon;
                return (
                  <div key={item.id} className="flex items-start gap-3 pb-3 border-b border-gray-100 last:border-b-0 last:pb-0">
                    <div className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 ${cfg.color}`}>
                      <Icon size={15} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-gray-900">{item.title}</p>
                      <p className="text-xs text-gray-600 mt-0.5">{item.description}</p>
                      <p className="text-[11px] text-gray-400 mt-1">{formatDateTime(item.timestamp)}</p>
                    </div>
                  </div>
                );
              })}
              {hasMoreTimeline && (
                <button
                  type="button"
                  onClick={() => setTimelineLimit(l => l + 10)}
                  disabled={timelineFetching}
                  className="btn-secondary btn-sm w-full"
                >
                  {timelineFetching ? 'Loading...' : 'Load More Activity'}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
