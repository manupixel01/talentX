import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Trophy, Plus, Calendar, MapPin, Shuffle, Edit3, CheckCircle, Users, Award, ArrowLeft, Search, Trash2 } from 'lucide-react';
import api from '../lib/api';
import { useAuthStore } from '../store/authStore';
import { Tournament, TournamentMatch, SportsTeam, Judge } from '../types';
import { LoadingSpinner } from '../components/ui/LoadingSpinner';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { Pagination } from '../components/ui/Pagination';
import toast from 'react-hot-toast';

const formatBadge: Record<string, string> = {
  knockout: 'badge-purple',
  league: 'badge-blue',
};

const statusBadge: Record<string, string> = {
  draft: 'badge-gray',
  registration_open: 'badge-green',
  ongoing: 'badge-amber',
  completed: 'badge-indigo',
  cancelled: 'badge-red',
};

export function TournamentsPage() {
  const { user } = useAuthStore();
  const queryClient = useQueryClient();
  const isAdmin = user?.role === 'admin' || user?.role === 'superadmin' || user?.role === 'owner';
  const isJudge = user?.role === 'judge';
  const isTutor = user?.role === 'tutor';
  const isStudent = user?.role === 'student';

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [sportFilter, setSportFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detailTab, setDetailTab] = useState<'matches' | 'standings' | 'teams'>('matches');

  // Create tournament modal
  const [createOpen, setCreateOpen] = useState(false);
  const [tName, setTName] = useState('');
  const [tSport, setTSport] = useState('Football');
  const [tFormat, setTFormat] = useState<'knockout' | 'league'>('knockout');
  const [tStart, setTStart] = useState('');
  const [tEnd, setTEnd] = useState('');
  const [tVenue, setTVenue] = useState('');
  const [tMaxTeams, setTMaxTeams] = useState(16);

  // Register team modal
  const [regTeamOpen, setRegTeamOpen] = useState(false);
  const [selectedTeamId, setSelectedTeamId] = useState('');

  // Schedule match modal
  const [scheduleMatch, setScheduleMatch] = useState<TournamentMatch | null>(null);
  const [mDate, setMDate] = useState('');
  const [mTime, setMTime] = useState('');
  const [mVenue, setMVenue] = useState('');
  const [mOfficialId, setMOfficialId] = useState('');
  const [mOfficialName, setMOfficialName] = useState('');

  // Match result modal
  const [resultMatch, setResultMatch] = useState<TournamentMatch | null>(null);
  const [scoreA, setScoreA] = useState('0');
  const [scoreB, setScoreB] = useState('0');
  const [tieWinnerId, setTieWinnerId] = useState('');

  const [confirmFixtures, setConfirmFixtures] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);

  const { data: meta } = useQuery({
    queryKey: ['teams-meta'],
    queryFn: async () => (await api.get('/teams/sports')).data,
  });

  const { data: listRes, isLoading, isError, refetch } = useQuery({
    queryKey: ['tournaments-list', page, search, sportFilter, statusFilter],
    queryFn: async () => (await api.get('/tournaments', {
      params: { page, limit: 12, search: search || undefined, sport: sportFilter || undefined, status: statusFilter || undefined }
    })).data,
  });

  const { data: detail, isLoading: detailLoading, isError: detailError, refetch: refetchDetail } = useQuery({
    queryKey: ['tournament-detail', selectedId],
    queryFn: async () => (await api.get(`/tournaments/${selectedId}`)).data as Tournament,
    enabled: selectedId !== null,
  });

  const { data: eligibleTeamsRes } = useQuery({
    queryKey: ['eligible-teams', detail?.sport],
    queryFn: async () => (await api.get('/teams', { params: { sport: detail?.sport, limit: 100 } })).data,
    enabled: !!detail && regTeamOpen,
  });

  const { data: judgesList } = useQuery({
    queryKey: ['judges-for-matches'],
    queryFn: async () => (await api.get('/judges')).data as Judge[],
    enabled: isAdmin && !!scheduleMatch,
  });

  const { data: judgeMatches } = useQuery({
    queryKey: ['judge-assigned-matches'],
    queryFn: async () => (await api.get('/tournaments/matches/schedule')).data as TournamentMatch[],
    enabled: isJudge,
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['tournaments-list'] });
    queryClient.invalidateQueries({ queryKey: ['tournament-detail', selectedId] });
    queryClient.invalidateQueries({ queryKey: ['judge-assigned-matches'] });
    queryClient.invalidateQueries({ queryKey: ['notifications-bell'] });
  };

  const createMut = useMutation({
    mutationFn: () => api.post('/tournaments', {
      name: tName,
      sport: tSport,
      format: tFormat,
      start_date: tStart || undefined,
      end_date: tEnd || undefined,
      venue: tVenue || undefined,
      max_teams: tMaxTeams,
    }),
    onSuccess: (res) => {
      toast.success('Tournament created');
      setCreateOpen(false);
      setTName('');
      setTVenue('');
      setSelectedId(res.data.id);
      refresh();
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to create tournament'),
  });

  const regTeamMut = useMutation({
    mutationFn: () => api.post(`/tournaments/${detail!.id}/teams`, { team_id: Number(selectedTeamId) }),
    onSuccess: () => {
      toast.success('Team registered for tournament');
      setRegTeamOpen(false);
      setSelectedTeamId('');
      refresh();
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to register team'),
  });

  const withdrawMut = useMutation({
    mutationFn: (teamId: number) => api.delete(`/tournaments/${detail!.id}/teams/${teamId}`),
    onSuccess: () => { toast.success('Team withdrawn'); refresh(); },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Cannot withdraw team'),
  });

  const generateMut = useMutation({
    mutationFn: () => api.post(`/tournaments/${detail!.id}/generate-fixtures`),
    onSuccess: () => {
      toast.success('Fixtures generated!');
      setConfirmFixtures(false);
      setDetailTab('matches');
      refresh();
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to generate fixtures'),
  });

  const scheduleMut = useMutation({
    mutationFn: () => api.put(`/tournaments/${detail!.id}/matches/${scheduleMatch!.id}`, {
      match_date: mDate || null,
      match_time: mTime || null,
      venue: mVenue || null,
      official_id: mOfficialId ? Number(mOfficialId) : null,
      official_name: mOfficialName || null,
    }),
    onSuccess: () => {
      toast.success('Match schedule updated');
      setScheduleMatch(null);
      refresh();
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to update match'),
  });

  const resultMut = useMutation({
    mutationFn: () => api.post(`/tournaments/${resultMatch!.tournament_id}/matches/${resultMatch!.id}/result`, {
      score_a: Number(scoreA),
      score_b: Number(scoreB),
      winner_team_id: tieWinnerId ? Number(tieWinnerId) : undefined,
    }),
    onSuccess: () => {
      toast.success('Match result saved & standings updated!');
      setResultMatch(null);
      refresh();
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to submit result'),
  });

  const cancelMut = useMutation({
    mutationFn: () => api.delete(`/tournaments/${detail!.id}`),
    onSuccess: () => {
      toast.success('Tournament cancelled');
      setConfirmCancel(false);
      setSelectedId(null);
      refresh();
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to cancel tournament'),
  });

  const sportsList: string[] = meta?.sports || ['Football', 'Cricket', 'Volleyball', 'Basketball', 'Badminton'];
  const tournaments: Tournament[] = listRes?.data || [];
  const total: number = listRes?.total || 0;
  const assignedMatchIds = new Set((judgeMatches || []).map((jm: TournamentMatch) => jm.id));

  // Detail View
  if (selectedId !== null) {
    if (detailError) return (
      <div className="card text-center py-8 space-y-3">
        <p className="text-red-600 font-medium">Failed to load tournament details.</p>
        <div className="flex justify-center gap-2">
          <button onClick={() => setSelectedId(null)} className="btn-secondary btn-sm">Back</button>
          <button onClick={() => refetchDetail()} className="btn-primary btn-sm">Retry</button>
        </div>
      </div>
    );
    if (detailLoading || !detail) return <LoadingSpinner />;

    const hasFixtures = (detail.matches?.length ?? 0) > 0;
    const upcomingMatches = (detail.matches || []).filter(m => m.status === 'scheduled' || m.status === 'live');
    const completedMatches = (detail.matches || []).filter(m => m.status === 'completed');
    const registeredIds = new Set((detail.teams || []).map(t => t.team_id));
    const availableTeams: SportsTeam[] = (eligibleTeamsRes?.data || []).filter((t: SportsTeam) => !registeredIds.has(t.id));

    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button type="button" onClick={() => setSelectedId(null)} className="p-2 bg-white border rounded-lg hover:bg-gray-50">
              <ArrowLeft size={18} />
            </button>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-2xl font-bold text-gray-900">{detail.name}</h2>
                <span className={`badge ${formatBadge[detail.format]}`}>{detail.format}</span>
                <span className={`badge ${statusBadge[detail.status]}`}>{detail.status.replace(/_/g, ' ')}</span>
              </div>
              <p className="text-sm text-gray-500 mt-0.5">
                {detail.sport} {detail.venue ? `· ${detail.venue}` : ''} {detail.start_date ? `· Starts ${detail.start_date}` : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {!hasFixtures && ['draft', 'registration_open'].includes(detail.status) && (isAdmin || isTutor || isStudent) && (
              <button type="button" onClick={() => setRegTeamOpen(true)} className="btn-secondary">
                <Users size={16} /> Register Team
              </button>
            )}
            {isAdmin && !hasFixtures && (detail.teams?.length ?? 0) >= 2 && (
              <button type="button" onClick={() => setConfirmFixtures(true)} className="btn-primary">
                <Shuffle size={16} /> Generate Fixtures
              </button>
            )}
            {isAdmin && detail.status !== 'completed' && detail.status !== 'cancelled' && (
              <button type="button" onClick={() => setConfirmCancel(true)} className="btn-danger">
                <Trash2 size={16} /> Cancel
              </button>
            )}
          </div>
        </div>

        {detail.winner_team_name && (
          <div className="card bg-gradient-to-r from-amber-50 to-yellow-50 border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center">
                <Trophy size={26} />
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-amber-700">Tournament Champion</p>
                <p className="text-xl font-bold text-gray-900">
                  {detail.winner_team_name} {detail.winner_department ? `(${detail.winner_department})` : ''}
                </p>
                {detail.runner_up_team_name && (
                  <p className="text-xs text-gray-600 mt-0.5">Runner-up: <strong>{detail.runner_up_team_name}</strong></p>
                )}
              </div>
            </div>
            <span className="badge badge-amber text-sm px-3 py-1">Completed</span>
          </div>
        )}

        <div className="flex gap-2 border-b border-gray-200 overflow-x-auto pb-px">
          {[
            { id: 'matches', label: `Matches (${detail.matches?.filter(m => m.status !== 'bye').length || 0})` },
            { id: 'standings', label: 'Standings' },
            { id: 'teams', label: `Registered Teams (${detail.teams?.length || 0}/${detail.max_teams})` },
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setDetailTab(tab.id as any)}
              className={`px-4 py-2 border-b-2 font-medium text-sm whitespace-nowrap ${
                detailTab === tab.id ? 'border-indigo-600 text-indigo-600' : 'border-transparent text-gray-500 hover:text-gray-700'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {detailTab === 'matches' && (
          <div className="space-y-6">
            {!hasFixtures ? (
              <div className="card">
                <EmptyState
                  icon={Shuffle}
                  title="Fixtures not generated yet"
                  description="Register at least 2 eligible teams and click Generate Fixtures to create the schedule."
                />
              </div>
            ) : (
              <>
                <div className="space-y-3">
                  <h3 className="font-bold text-gray-900">Upcoming & Scheduled Matches ({upcomingMatches.length})</h3>
                  {upcomingMatches.length === 0 ? (
                    <p className="text-sm text-gray-500">No pending scheduled matches.</p>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {upcomingMatches.map(m => (
                        <div key={m.id} className="card space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="badge badge-indigo">{m.round_name} · Match #{m.match_number}</span>
                            <span className={`badge ${m.status === 'live' ? 'badge-red' : 'badge-amber'}`}>{m.status}</span>
                          </div>
                          <div className="flex items-center justify-between text-sm font-bold text-gray-900 bg-gray-50 p-3 rounded-lg">
                            <span>{m.team_a_name || 'TBD'} {m.team_a_dept ? `(${m.team_a_dept})` : ''}</span>
                            <span className="text-gray-400 px-2">vs</span>
                            <span>{m.team_b_name || 'TBD'} {m.team_b_dept ? `(${m.team_b_dept})` : ''}</span>
                          </div>
                          <div className="text-xs text-gray-500 flex flex-wrap gap-x-4 gap-y-1">
                            <span className="inline-flex items-center gap-1"><Calendar size={12} /> {m.match_date || 'Date TBD'} {m.match_time || ''}</span>
                            <span className="inline-flex items-center gap-1"><MapPin size={12} /> {m.venue || 'Venue TBD'}</span>
                            <span>Official: <strong>{m.resolved_official_name || 'Unassigned'}</strong></span>
                          </div>
                          {(isAdmin || (isJudge && m.team_a_id && m.team_b_id && assignedMatchIds.has(m.id))) && (
                            <div className="flex flex-wrap gap-2 pt-2 border-t border-gray-100">
                              {isAdmin && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setScheduleMatch(m);
                                    setMDate(m.match_date || '');
                                    setMTime(m.match_time || '');
                                    setMVenue(m.venue || '');
                                    setMOfficialId(m.official_id ? String(m.official_id) : '');
                                    setMOfficialName(m.resolved_official_name || '');
                                  }}
                                  className="btn-secondary btn-sm"
                                >
                                  <Edit3 size={13} /> Schedule / Official
                                </button>
                              )}
                              {m.team_a_id && m.team_b_id && (isAdmin || (isJudge && assignedMatchIds.has(m.id))) && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setResultMatch(m);
                                    setScoreA(String(m.score_a ?? 0));
                                    setScoreB(String(m.score_b ?? 0));
                                    setTieWinnerId('');
                                  }}
                                  className="btn-primary btn-sm"
                                >
                                  <CheckCircle size={13} /> Enter Result
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {completedMatches.length > 0 && (
                  <div className="space-y-3">
                    <h3 className="font-bold text-gray-900">Completed Matches ({completedMatches.length})</h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {completedMatches.map(m => (
                        <div key={m.id} className="card border-l-4 border-emerald-500 space-y-2">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-gray-500">{m.round_name} · Match #{m.match_number}</span>
                            <span className="badge badge-green">Completed</span>
                          </div>
                          <div className="flex items-center justify-between text-sm font-bold bg-emerald-50/40 p-3 rounded-lg">
                            <span className={m.winner_team_id === m.team_a_id ? 'text-emerald-700' : 'text-gray-800'}>
                              {m.team_a_name}
                            </span>
                            <span className="text-lg font-mono px-3">{m.score_a} - {m.score_b}</span>
                            <span className={m.winner_team_id === m.team_b_id ? 'text-emerald-700' : 'text-gray-800'}>
                              {m.team_b_name}
                            </span>
                          </div>
                          <p className="text-xs text-gray-600">
                            {m.is_draw ? 'Match ended in a draw' : <>Winner: <strong className="text-emerald-700">{m.winner_name}</strong></>}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {detailTab === 'standings' && (
          <div className="card !p-0">
            <div className="table-container border-0 rounded-none">
              <table className="table">
                <thead>
                  <tr>
                    <th>#</th><th>Team</th><th>Dept</th><th>P</th><th>W</th><th>D</th><th>L</th><th>GF</th><th>GA</th><th>GD</th><th className="bg-indigo-50 text-indigo-900">Pts</th>
                  </tr>
                </thead>
                <tbody>
                  {(detail.standings || []).map((row, idx) => (
                    <tr key={row.id} className={idx === 0 && row.matches_played > 0 ? 'bg-amber-50/60' : ''}>
                      <td className="font-bold">{idx + 1}</td>
                      <td className="font-semibold text-gray-900">{row.team_name}</td>
                      <td><span className="badge badge-blue">{row.department_code}</span></td>
                      <td>{row.matches_played}</td>
                      <td className="text-emerald-700 font-medium">{row.wins}</td>
                      <td>{row.draws}</td>
                      <td className="text-red-600">{row.losses}</td>
                      <td>{row.goals_for}</td>
                      <td>{row.goals_against}</td>
                      <td>{row.goal_difference}</td>
                      <td className="font-bold text-indigo-700">{row.points}</td>
                    </tr>
                  ))}
                  {!detail.standings?.length && (
                    <tr><td colSpan={11} className="text-center py-8 text-gray-500">No teams registered yet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {detailTab === 'teams' && (
          <div className="card !p-0">
            <div className="table-container border-0 rounded-none">
              <table className="table">
                <thead>
                  <tr><th>Seed</th><th>Team Name</th><th>Department</th><th>Captain</th><th>Actions</th></tr>
                </thead>
                <tbody>
                  {(detail.teams || []).map((t, idx) => (
                    <tr key={t.id}>
                      <td>#{t.seed || idx + 1}</td>
                      <td className="font-semibold">{t.team_name}</td>
                      <td><span className="badge badge-blue">{t.department_code}</span></td>
                      <td>{t.captain_name}</td>
                      <td>
                        {!hasFixtures && (isAdmin || ((isTutor || isStudent) && t.department_code === user?.departmentCode)) && (
                          <button type="button" onClick={() => withdrawMut.mutate(t.team_id)} className="text-xs text-red-600 hover:underline">
                            Withdraw
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {!detail.teams?.length && (
                    <tr><td colSpan={5} className="text-center py-8 text-gray-500">No teams registered yet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Register Eligible Team Modal */}
        <Modal isOpen={regTeamOpen} onClose={() => setRegTeamOpen(false)} title={`Register Team for ${detail.name}`}>
          <form onSubmit={e => { e.preventDefault(); regTeamMut.mutate(); }} className="space-y-4">
            <div>
              <label className="form-label">Select Eligible {detail.sport} Team</label>
              <select required value={selectedTeamId} onChange={e => setSelectedTeamId(e.target.value)} className="form-input">
                <option value="">Choose team...</option>
                {availableTeams.map(t => (
                  <option key={t.id} value={t.id}>{t.name} ({t.department_code} · Capt: {t.captain_name})</option>
                ))}
              </select>
              {availableTeams.length === 0 && (
                <p className="text-xs text-amber-600 mt-1.5">No unregistered active {detail.sport} teams found for your scope.</p>
              )}
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRegTeamOpen(false)} className="btn-secondary">Cancel</button>
              <button type="submit" disabled={regTeamMut.isPending || !selectedTeamId} className="btn-primary">Register Team</button>
            </div>
          </form>
        </Modal>

        {/* Schedule Match Modal */}
        <Modal isOpen={!!scheduleMatch} onClose={() => setScheduleMatch(null)} title={`Schedule ${scheduleMatch?.round_name || 'Match'}`}>
          <form onSubmit={e => { e.preventDefault(); scheduleMut.mutate(); }} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="form-label">Match Date</label>
                <input type="date" value={mDate} onChange={e => setMDate(e.target.value)} className="form-input" />
              </div>
              <div>
                <label className="form-label">Match Time</label>
                <input type="time" value={mTime} onChange={e => setMTime(e.target.value)} className="form-input" />
              </div>
            </div>
            <div>
              <label className="form-label">Venue</label>
              <input value={mVenue} onChange={e => setMVenue(e.target.value)} className="form-input" placeholder="e.g. Main Ground" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="form-label">Assign Judge / Official</label>
                <select value={mOfficialId} onChange={e => setMOfficialId(e.target.value)} className="form-input">
                  <option value="">None / External</option>
                  {(judgesList || []).filter(j => j.is_active).map(j => (
                    <option key={j.id} value={j.id}>{j.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="form-label">Referee / Official Name</label>
                <input value={mOfficialName} onChange={e => setMOfficialName(e.target.value)} className="form-input" placeholder="Optional custom name" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setScheduleMatch(null)} className="btn-secondary">Cancel</button>
              <button type="submit" disabled={scheduleMut.isPending} className="btn-primary">Save Schedule</button>
            </div>
          </form>
        </Modal>

        {/* Enter Match Result Modal */}
        <Modal isOpen={!!resultMatch} onClose={() => setResultMatch(null)} title={`Match Result · ${resultMatch?.round_name || ''}`}>
          <form onSubmit={e => { e.preventDefault(); resultMut.mutate(); }} className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="form-label">{resultMatch?.team_a_name || 'Team A'} Score</label>
                <input type="number" min={0} required value={scoreA} onChange={e => setScoreA(e.target.value)} className="form-input" />
              </div>
              <div>
                <label className="form-label">{resultMatch?.team_b_name || 'Team B'} Score</label>
                <input type="number" min={0} required value={scoreB} onChange={e => setScoreB(e.target.value)} className="form-input" />
              </div>
            </div>
            {detail.format === 'knockout' && scoreA === scoreB && resultMatch?.team_a_id && resultMatch?.team_b_id && (
              <div>
                <label className="form-label">Knockout Tie-Breaker / Penalty Winner</label>
                <select required value={tieWinnerId} onChange={e => setTieWinnerId(e.target.value)} className="form-input">
                  <option value="">Select advancing team...</option>
                  <option value={resultMatch.team_a_id}>{resultMatch.team_a_name}</option>
                  <option value={resultMatch.team_b_id}>{resultMatch.team_b_name}</option>
                </select>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setResultMatch(null)} className="btn-secondary">Cancel</button>
              <button type="submit" disabled={resultMut.isPending} className="btn-primary">Submit Result</button>
            </div>
          </form>
        </Modal>

        <ConfirmDialog
          isOpen={confirmFixtures}
          onClose={() => setConfirmFixtures(false)}
          onConfirm={() => generateMut.mutate()}
          title="Generate Tournament Fixtures"
          message={`Generate ${detail.format} fixtures for ${detail.teams?.length || 0} registered teams? Team registrations will lock afterward.`}
          confirmLabel="Generate Fixtures"
          variant="warning"
          isLoading={generateMut.isPending}
        />

        <ConfirmDialog
          isOpen={confirmCancel}
          onClose={() => setConfirmCancel(false)}
          onConfirm={() => cancelMut.mutate()}
          title="Cancel Tournament"
          message={`Cancel ${detail.name}?`}
          confirmLabel="Cancel Tournament"
          isLoading={cancelMut.isPending}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-gray-900">Sports Tournaments</h2>
          <p className="text-sm text-gray-500 mt-0.5">Knockout brackets, league tables, fixtures, and live standings.</p>
        </div>
        {isAdmin && (
          <button type="button" onClick={() => setCreateOpen(true)} className="btn-primary">
            <Plus size={18} /> Create Tournament
          </button>
        )}
      </div>

      {isJudge && (judgeMatches?.length ?? 0) > 0 && (
        <div className="card space-y-3">
          <h3 className="font-bold text-lg text-gray-900">My Assigned Match Officiating</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {judgeMatches!.map(m => (
              <div key={m.id} className="p-3 rounded-xl border border-gray-200 bg-gray-50 flex items-center justify-between gap-3">
                <div>
                  <p className="font-semibold text-sm text-gray-900">{m.tournament_name} · {m.round_name}</p>
                  <p className="text-xs text-gray-600">{m.team_a_name || 'TBD'} vs {m.team_b_name || 'TBD'} · {m.match_date || 'TBD'}</p>
                </div>
                {m.status === 'completed' ? (
                  <span className="badge badge-green">{m.score_a} - {m.score_b}</span>
                ) : m.team_a_id && m.team_b_id ? (
                  <button
                    type="button"
                    onClick={() => {
                      setResultMatch(m);
                      setScoreA(String(m.score_a ?? 0));
                      setScoreB(String(m.score_b ?? 0));
                      setTieWinnerId('');
                    }}
                    className="btn-primary btn-sm"
                  >
                    Score Match
                  </button>
                ) : (
                  <span className="badge badge-gray">Pending teams</span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="card !p-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label htmlFor="tournaments-search" className="block text-xs font-semibold text-gray-600 mb-1">Search Tournaments</label>
            <div className="relative">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
              <input id="tournaments-search" value={search} onChange={e => { setPage(1); setSearch(e.target.value); }} placeholder="Search tournaments..." className="form-input pl-9" />
            </div>
          </div>
          <div>
            <label htmlFor="tournaments-sport" className="block text-xs font-semibold text-gray-600 mb-1">Sport</label>
            <select id="tournaments-sport" value={sportFilter} onChange={e => { setPage(1); setSportFilter(e.target.value); }} className="form-input">
              <option value="">All Sports</option>
              {sportsList.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="tournaments-status" className="block text-xs font-semibold text-gray-600 mb-1">Status</label>
            <select id="tournaments-status" value={statusFilter} onChange={e => { setPage(1); setStatusFilter(e.target.value); }} className="form-input">
              <option value="">Active Statuses</option>
              <option value="registration_open">Registration Open</option>
              <option value="ongoing">Ongoing</option>
              <option value="completed">Completed</option>
            </select>
          </div>
        </div>
      </div>

      {isLoading ? (
        <LoadingSpinner />
      ) : isError ? (
        <div className="card text-center py-8 space-y-3">
          <p className="text-red-600 font-medium">Failed to load tournaments. Please try again.</p>
          <button onClick={() => refetch()} className="btn-secondary btn-sm">Retry</button>
        </div>
      ) : tournaments.length === 0 ? (
        <div className="card">
          <EmptyState icon={Trophy} title="No tournaments found" description="Create a sports tournament to organize knockout or league competitions." />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {tournaments.map(t => (
              <div
                key={t.id}
                role="button"
                tabIndex={0}
                onClick={() => setSelectedId(t.id)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedId(t.id); } }}
                className="card cursor-pointer hover:border-indigo-300 transition-colors flex flex-col justify-between gap-4"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="font-bold text-lg text-gray-900">{t.name}</h3>
                    <span className={`badge ${statusBadge[t.status]}`}>{t.status.replace(/_/g, ' ')}</span>
                  </div>
                  <div className="flex items-center gap-2 mt-2 flex-wrap">
                    <span className="badge badge-indigo">{t.sport}</span>
                    <span className={`badge ${formatBadge[t.format]}`}>{t.format}</span>
                  </div>
                  <p className="text-xs text-gray-500 mt-3">
                    {t.venue || 'Venue TBD'} {t.start_date ? `· ${t.start_date}` : ''}
                  </p>
                  {t.winner_team_name && (
                    <p className="text-xs text-amber-700 font-semibold mt-2 flex items-center gap-1">
                      <Award size={14} /> Winner: {t.winner_team_name}
                    </p>
                  )}
                </div>
                <div className="pt-3 border-t border-gray-100 flex items-center justify-between text-xs text-gray-600">
                  <span>{t.team_count ?? 0}/{t.max_teams} teams</span>
                  <span>{t.completed_match_count ?? 0}/{t.match_count ?? 0} matches done</span>
                </div>
              </div>
            ))}
          </div>
          <div className="card !p-0">
            <Pagination page={page} total={total} limit={12} onChange={setPage} />
          </div>
        </>
      )}

      {/* Create Tournament Modal */}
      <Modal isOpen={createOpen} onClose={() => setCreateOpen(false)} title="Create Sports Tournament">
        <form onSubmit={e => { e.preventDefault(); createMut.mutate(); }} className="space-y-4">
          <div>
            <label className="form-label">Tournament Name</label>
            <input required value={tName} onChange={e => setTName(e.target.value)} className="form-input" placeholder="e.g. Inter-Department Football Cup 2026" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="form-label">Sport</label>
              <select value={tSport} onChange={e => setTSport(e.target.value)} className="form-input">
                {sportsList.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div>
              <label className="form-label">Format</label>
              <select value={tFormat} onChange={e => setTFormat(e.target.value as 'knockout' | 'league')} className="form-input">
                <option value="knockout">Knockout</option>
                <option value="league">League (Round-Robin)</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="form-label">Start Date</label>
              <input type="date" value={tStart} onChange={e => setTStart(e.target.value)} className="form-input" />
            </div>
            <div>
              <label className="form-label">End Date</label>
              <input type="date" value={tEnd} onChange={e => setTEnd(e.target.value)} className="form-input" />
            </div>
            <div>
              <label className="form-label">Max Teams</label>
              <input type="number" min={2} max={64} value={tMaxTeams} onChange={e => setTMaxTeams(Number(e.target.value))} className="form-input" />
            </div>
          </div>
          <div>
            <label className="form-label">Venue</label>
            <input value={tVenue} onChange={e => setTVenue(e.target.value)} className="form-input" placeholder="Main Stadium" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCreateOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={createMut.isPending} className="btn-primary">Create Tournament</button>
          </div>
        </form>
      </Modal>

      {/* Judge quick score modal from list view */}
      <Modal isOpen={!!resultMatch && selectedId === null} onClose={() => setResultMatch(null)} title={`Score Match · ${resultMatch?.round_name || ''}`}>
        <form onSubmit={e => { e.preventDefault(); resultMut.mutate(); }} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="form-label">{resultMatch?.team_a_name || 'Team A'} Score</label>
              <input type="number" min={0} required value={scoreA} onChange={e => setScoreA(e.target.value)} className="form-input" />
            </div>
            <div>
              <label className="form-label">{resultMatch?.team_b_name || 'Team B'} Score</label>
              <input type="number" min={0} required value={scoreB} onChange={e => setScoreB(e.target.value)} className="form-input" />
            </div>
          </div>
          {resultMatch?.format === 'knockout' && scoreA === scoreB && resultMatch?.team_a_id && resultMatch?.team_b_id && (
            <div>
              <label className="form-label">Knockout Tie-Breaker Winner</label>
              <select required value={tieWinnerId} onChange={e => setTieWinnerId(e.target.value)} className="form-input">
                <option value="">Select advancing team...</option>
                <option value={resultMatch.team_a_id}>{resultMatch.team_a_name}</option>
                <option value={resultMatch.team_b_id}>{resultMatch.team_b_name}</option>
              </select>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setResultMatch(null)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={resultMut.isPending} className="btn-primary">Submit Result</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
