import React, { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Users, Plus, UserPlus, CheckCircle, XCircle, LogOut, Trash2, Shield, Settings2, Search } from 'lucide-react';
import api from '../lib/api';
import { useAuthStore } from '../store/authStore';
import { SportsTeam, TeamInvitation } from '../types';
import { LoadingSpinner } from '../components/ui/LoadingSpinner';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { Pagination } from '../components/ui/Pagination';
import toast from 'react-hot-toast';

export function SportsTeamsPage() {
  const { user } = useAuthStore();
  const queryClient = useQueryClient();
  const isStudent = user?.role === 'student';
  const isAdmin = user?.role === 'admin' || user?.role === 'superadmin' || user?.role === 'owner';
  const isTutor = user?.role === 'tutor';

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [sportFilter, setSportFilter] = useState('');
  const [deptFilter, setDeptFilter] = useState('');

  // Create team modal
  const [createOpen, setCreateOpen] = useState(false);
  const [teamName, setTeamName] = useState('');
  const [sport, setSport] = useState('Football');
  const [customSport, setCustomSport] = useState('');
  const [deptCode, setDeptCode] = useState(user?.departmentCode || 'CHE');
  const [captainPrn, setCaptainPrn] = useState('');
  const [allowLeave, setAllowLeave] = useState(true);
  const [teamLimitDraft, setTeamLimitDraft] = useState<Record<string, number>>({});

  // Invite modal
  const [inviteTeam, setInviteTeam] = useState<SportsTeam | null>(null);
  const [invitePrn, setInvitePrn] = useState('');
  const [prnPreview, setPrnPreview] = useState<any>(null);
  const [prnError, setPrnError] = useState('');

  // Edit team modal
  const [editTeam, setEditTeam] = useState<SportsTeam | null>(null);
  const [editName, setEditName] = useState('');
  const [editAllowLeave, setEditAllowLeave] = useState(true);
  const [editCaptainPrn, setEditCaptainPrn] = useState('');

  // Confirmations
  const [confirmRemove, setConfirmRemove] = useState<{ teamId: number; studentId: number; name: string } | null>(null);
  const [confirmLeave, setConfirmLeave] = useState<SportsTeam | null>(null);
  const [confirmDeactivate, setConfirmDeactivate] = useState<SportsTeam | null>(null);

  const { data: meta } = useQuery({
    queryKey: ['teams-meta'],
    queryFn: async () => (await api.get('/teams/sports')).data,
  });

  useEffect(() => {
    if (meta?.maxMembersBySport) setTeamLimitDraft(meta.maxMembersBySport);
  }, [meta?.maxMembersBySport]);

  const selectedSport = sport === '__other__' ? customSport.trim() : sport;
  const getSportLimit = (sportName: string) => meta?.maxMembersBySport?.[sportName.trim().toLowerCase()] ?? meta?.defaultMaxMembers ?? 0;
  const selectedSportLimit = getSportLimit(selectedSport);
  const selectedDepartment = isStudent ? user?.departmentCode : isTutor ? user?.departmentCode : deptCode;
  const { data: departmentTeams } = useQuery({
    queryKey: ['teams-department-sport-check', selectedDepartment],
    queryFn: async () => (await api.get('/teams', { params: { department: selectedDepartment, status: 'active', limit: 100 } })).data.data as SportsTeam[],
    enabled: createOpen && Boolean(selectedDepartment),
  });
  const duplicateDepartmentSport = Boolean(departmentTeams?.some(
    (team) => team.status === 'active' && team.department_code === selectedDepartment && team.sport.toLowerCase() === selectedSport.toLowerCase()
  ));

  const { data: teamsRes, isLoading, isError, refetch } = useQuery({
    queryKey: ['teams-list', page, search, sportFilter, deptFilter],
    queryFn: async () => (await api.get('/teams', {
      params: {
        page,
        limit: 12,
        search: search || undefined,
        sport: sportFilter || undefined,
        department: deptFilter || undefined,
      }
    })).data,
  });

  const { data: myTeams } = useQuery({
    queryKey: ['my-sports-teams'],
    queryFn: async () => (await api.get('/teams/my')).data as SportsTeam[],
    enabled: isStudent,
  });

  const { data: myInvitations } = useQuery({
    queryKey: ['my-team-invitations'],
    queryFn: async () => (await api.get('/teams/my-invitations')).data as TeamInvitation[],
    enabled: isStudent,
  });

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: ['teams-list'] });
    queryClient.invalidateQueries({ queryKey: ['my-sports-teams'] });
    queryClient.invalidateQueries({ queryKey: ['my-team-invitations'] });
    queryClient.invalidateQueries({ queryKey: ['notifications-bell'] });
    queryClient.invalidateQueries({ queryKey: ['student-dashboard'] });
  };

  const createMut = useMutation({
    mutationFn: async () => api.post('/teams', {
      name: teamName,
      sport: sport === '__other__' ? customSport : sport,
      department_code: isTutor ? user?.departmentCode : deptCode,
      captain_prn: isStudent ? undefined : captainPrn,
      allow_member_leave: allowLeave,
    }),
    onSuccess: () => {
      toast.success('Sports team created!');
      setCreateOpen(false);
      setTeamName('');
      setCaptainPrn('');
      setCustomSport('');
      refreshAll();
      queryClient.invalidateQueries({ queryKey: ['teams-department-sport-check'] });
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to create team'),
  });

  const respondMut = useMutation({
    mutationFn: ({ teamId, action }: { teamId: number; action: 'accept' | 'reject' }) =>
      api.post(`/teams/${teamId}/respond`, { action }),
    onSuccess: (_, vars) => {
      toast.success(vars.action === 'accept' ? 'Joined team!' : 'Invitation declined');
      refreshAll();
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to respond'),
  });

  const inviteMut = useMutation({
    mutationFn: async () => api.post(`/teams/${inviteTeam!.id}/invite`, { prn: invitePrn }),
    onSuccess: (res) => {
      toast.success(res.data.message || 'Invitation sent');
      setInvitePrn('');
      setPrnPreview(null);
      setPrnError('');
      setInviteTeam(null);
      refreshAll();
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to send invitation'),
  });

  const editMut = useMutation({
    mutationFn: async () => api.put(`/teams/${editTeam!.id}`, {
      name: editName,
      allow_member_leave: editAllowLeave,
      captain_prn: !isStudent && editCaptainPrn.trim() ? editCaptainPrn.trim() : undefined,
    }),
    onSuccess: () => {
      toast.success('Team updated');
      setEditTeam(null);
      refreshAll();
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to update team'),
  });

  const teamLimitsMut = useMutation({
    mutationFn: async () => api.put('/settings/team-limits', { maxMembersBySport: teamLimitDraft }),
    onSuccess: (res) => {
      toast.success('Sport team limits updated');
      setTeamLimitDraft(res.data.maxMembersBySport);
      queryClient.invalidateQueries({ queryKey: ['teams-meta'] });
      refreshAll();
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to update team limits'),
  });

  const removeMemberMut = useMutation({
    mutationFn: ({ teamId, studentId }: { teamId: number; studentId: number }) =>
      api.delete(`/teams/${teamId}/members/${studentId}`),
    onSuccess: () => {
      toast.success('Member removed');
      setConfirmRemove(null);
      refreshAll();
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to remove member'),
  });

  const leaveMut = useMutation({
    mutationFn: (teamId: number) => api.post(`/teams/${teamId}/leave`),
    onSuccess: () => {
      toast.success('You left the team');
      setConfirmLeave(null);
      refreshAll();
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Unable to leave team'),
  });

  const deactivateMut = useMutation({
    mutationFn: (teamId: number) => api.delete(`/teams/${teamId}`),
    onSuccess: () => {
      toast.success('Team deactivated');
      setConfirmDeactivate(null);
      refreshAll();
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Cannot deactivate team'),
  });

  const lookupPrn = async () => {
    setPrnError('');
    setPrnPreview(null);
    if (!invitePrn.trim()) return;
    try {
      const res = await api.get(`/teams/lookup-prn/${encodeURIComponent(invitePrn.trim())}`);
      setPrnPreview(res.data);
    } catch (err: any) {
      setPrnError(err.response?.data?.error || 'Student not found');
    }
  };

  const sportsList: string[] = meta?.sports || ['Football', 'Cricket', 'Volleyball', 'Basketball', 'Badminton'];
  const departments: { code: string; name: string }[] = meta?.departments || [];
  const teams: SportsTeam[] = teamsRes?.data || [];
  const total: number = teamsRes?.total || 0;

  const canEditOrManage = (t: SportsTeam) => isAdmin || (isTutor && t.department_code === user?.departmentCode) || (isStudent && t.my_role === 'captain') || (isStudent && myTeams?.some(mt => mt.id === t.id && mt.my_role === 'captain'));

  const renderTeamCard = (team: SportsTeam, highlightRole = false) => {
    const isCaptain = team.my_role === 'captain' || myTeams?.some(mt => mt.id === team.id && mt.my_role === 'captain');
    const isMember = isStudent && myTeams?.some(mt => mt.id === team.id);
    const manageable = canEditOrManage(team);

    return (
      <div key={team.id} className={`card flex flex-col justify-between gap-4 ${highlightRole ? 'border-l-4 border-emerald-500' : ''}`}>
        <div>
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-bold text-lg text-gray-900">{team.name}</h3>
                <span className="badge badge-indigo">{team.sport}</span>
                <span className="badge badge-blue">{team.department_code}</span>
              </div>
              <p className="text-xs text-gray-500 mt-1">{team.department_name}</p>
            </div>
            <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-gray-100 text-gray-700">
              {team.member_count}/{team.max_members} players{team.pending_count ? ` · ${team.pending_count} invited` : ''}
            </span>
          </div>

          <div className="mt-3 p-2.5 rounded-lg bg-gray-50 border border-gray-100 flex items-center justify-between text-xs">
            <span className="text-gray-600 flex items-center gap-1.5">
              <Shield size={14} className="text-amber-600" />
              Captain: <strong className="text-gray-900">{team.captain_name}</strong> ({team.captain_prn})
            </span>
            {isCaptain && <span className="badge badge-amber">You are Captain</span>}
          </div>

          <div className="mt-3">
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1.5">Roster & Pending Invites</p>
            <div className="space-y-1.5">
              {team.members.map(m => (
                <div key={m.id} className="flex items-center justify-between gap-2 text-xs px-2.5 py-1.5 rounded-lg bg-white border border-gray-100">
                  <div className="min-w-0">
                    <span className="font-medium text-gray-900">{m.student_name}</span>
                    <span className="text-gray-400 ml-1.5">({m.prn})</span>
                  </div>
                  <div className="flex items-center gap-1.5 flex-shrink-0">
                    {m.role === 'captain' && <span className="badge badge-amber">Captain</span>}
                    <span className={`badge ${m.status === 'accepted' ? 'badge-green' : 'badge-purple'}`}>
                      {m.status}
                    </span>
                    {manageable && m.role !== 'captain' && (
                      <button
                        type="button"
                        onClick={() => setConfirmRemove({ teamId: team.id, studentId: m.student_id, name: m.student_name })}
                        className="p-1 text-red-500 hover:bg-red-50 rounded"
                        title="Remove member"
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 pt-3 border-t border-gray-100">
          {manageable && (
            <>
              <button
                type="button"
                onClick={() => { setInviteTeam(team); setInvitePrn(''); setPrnPreview(null); setPrnError(''); }}
                className="btn-primary btn-sm"
                disabled={team.member_count + team.pending_count >= team.max_members}
              >
                <UserPlus size={14} /> Invite by PRN
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditTeam(team);
                  setEditName(team.name);
                  setEditAllowLeave(team.allow_member_leave);
                  setEditCaptainPrn(team.captain_prn);
                }}
                className="btn-secondary btn-sm"
              >
                <Settings2 size={14} /> Manage
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeactivate(team)}
                className="btn-danger btn-sm ml-auto"
              >
                <Trash2 size={14} /> Deactivate
              </button>
            </>
          )}
          {isMember && !isCaptain && team.allow_member_leave && meta?.allowTeamLeave !== false && (
            <button type="button" onClick={() => setConfirmLeave(team)} className="btn-secondary btn-sm text-red-600 ml-auto">
              <LogOut size={14} /> Leave Team
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-gray-900">Department Sports Teams</h2>
          <p className="text-sm text-gray-500 mt-0.5">
            {isStudent ? `Manage your ${user?.departmentCode || ''} department teams and PRN invitations.`
              : isTutor ? `Manage sports teams for ${user?.departmentName || user?.departmentCode}.`
              : 'Create, inspect, and manage department-wise sports teams.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setAllowLeave(meta?.allowTeamLeave ?? true);
            setCreateOpen(true);
          }}
          className="btn-primary"
        >
          <Plus size={18} /> Create Team
        </button>
      </div>

      {isAdmin && (
        <section className="card space-y-4" aria-labelledby="sport-team-limits-heading">
          <div>
            <h3 id="sport-team-limits-heading" className="font-bold text-lg text-gray-900">Sport Team Size Limits</h3>
            <p className="text-sm text-gray-500 mt-1">Set the maximum roster size for each sport. Existing teams and members are preserved when a limit changes.</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {sportsList.map((sportName) => {
              const key = sportName.trim().toLowerCase();
              const currentLimit = meta?.maxMembersBySport?.[key] ?? meta?.defaultMaxMembers ?? 0;
              return (
                <label key={key} className="block">
                  <span className="form-label">{sportName}</span>
                  <input
                    type="number"
                    min={2}
                    max={50}
                    value={teamLimitDraft[key] ?? currentLimit}
                    onChange={(e) => setTeamLimitDraft((draft) => ({ ...draft, [key]: Number(e.target.value) }))}
                    className="form-input"
                    aria-label={`${sportName} maximum team size`}
                    disabled={!meta}
                  />
                  <span className="text-xs text-gray-500">Current maximum: {currentLimit} members</span>
                </label>
              );
            })}
          </div>
          <div className="flex justify-end">
            <button type="button" onClick={() => teamLimitsMut.mutate()} disabled={teamLimitsMut.isPending || !meta} className="btn-primary">
              {teamLimitsMut.isPending ? 'Saving limits...' : 'Save Team Limits'}
            </button>
          </div>
        </section>
      )}

      {/* Pending Invitations (Student) */}
      {isStudent && (myInvitations?.length ?? 0) > 0 && (
        <div className="space-y-3">
          <h3 className="font-bold text-lg text-violet-700 flex items-center gap-2">
            Pending Team Invitations
            <span className="bg-violet-600 text-white text-xs px-2 py-0.5 rounded-full">{myInvitations!.length}</span>
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {myInvitations!.map(inv => (
              <div key={inv.member_id} className="card border-l-4 border-violet-500 bg-violet-50/40 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="font-bold text-gray-900">{inv.team_name}</p>
                    <span className="badge badge-indigo">{inv.sport}</span>
                    <span className="badge badge-blue">{inv.department_code}</span>
                  </div>
                  <p className="text-sm text-gray-600 mt-1">
                    Captain: <strong>{inv.captain_name}</strong> ({inv.captain_prn}) · {inv.member_count}/{inv.max_members} members
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => respondMut.mutate({ teamId: inv.team_id, action: 'accept' })}
                    disabled={respondMut.isPending}
                    className="btn-success btn-sm"
                  >
                    <CheckCircle size={14} /> Accept
                  </button>
                  <button
                    type="button"
                    onClick={() => respondMut.mutate({ teamId: inv.team_id, action: 'reject' })}
                    disabled={respondMut.isPending}
                    className="btn-danger btn-sm"
                  >
                    <XCircle size={14} /> Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Student's Own Teams */}
      {isStudent && (
        <div className="space-y-3">
          <h3 className="font-bold text-lg text-gray-900">My Teams</h3>
          {!myTeams?.length ? (
            <div className="card text-sm text-gray-500">You have not joined any sports team yet. Create one or accept a captain's PRN invitation!</div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {myTeams.map(t => renderTeamCard(t, true))}
            </div>
          )}
        </div>
      )}

      {/* Filter bar */}
      <div className="card !p-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label htmlFor="teams-search" className="block text-xs font-semibold text-gray-600 mb-1">Search Teams</label>
            <div className="relative">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
              <input
                id="teams-search"
                value={search}
                onChange={e => { setPage(1); setSearch(e.target.value); }}
                placeholder="Search team, sport, or captain PRN..."
                className="form-input pl-9"
              />
            </div>
          </div>
          <div>
            <label htmlFor="teams-sport" className="block text-xs font-semibold text-gray-600 mb-1">Sport</label>
            <select id="teams-sport" value={sportFilter} onChange={e => { setPage(1); setSportFilter(e.target.value); }} className="form-input">
              <option value="">All Sports</option>
              {sportsList.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          {isAdmin && (
            <div>
              <label htmlFor="teams-dept" className="block text-xs font-semibold text-gray-600 mb-1">Department</label>
              <select id="teams-dept" value={deptFilter} onChange={e => { setPage(1); setDeptFilter(e.target.value); }} className="form-input">
                <option value="">All Departments</option>
                {departments.map(d => <option key={d.code} value={d.code}>{d.code} - {d.name}</option>)}
              </select>
            </div>
          )}
        </div>
      </div>

      {/* All Department / System Teams */}
      <div className="space-y-3">
        <h3 className="font-bold text-lg text-gray-900">
          {isStudent ? `${user?.departmentCode || ''} Department Teams` : 'Registered Teams'}
        </h3>
        {isLoading ? (
          <LoadingSpinner />
        ) : isError ? (
          <div className="card text-center py-8 space-y-3">
            <p className="text-red-600 font-medium">Failed to load sports teams. Please try again.</p>
            <button onClick={() => refetch()} className="btn-secondary btn-sm">Retry</button>
          </div>
        ) : teams.length === 0 ? (
          <div className="card">
            <EmptyState icon={Users} title="No sports teams found" description="Create a department team to get started with tournament registrations." />
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {teams.map(t => renderTeamCard(t))}
            </div>
            <div className="card !p-0">
              <Pagination page={page} total={total} limit={12} onChange={setPage} />
            </div>
          </>
        )}
      </div>

      {/* Create Team Modal */}
      <Modal isOpen={createOpen} onClose={() => setCreateOpen(false)} title="Create Sports Team">
        <form onSubmit={e => { e.preventDefault(); createMut.mutate(); }} className="space-y-4">
          <div>
            <label className="form-label">Team Name</label>
            <input required value={teamName} onChange={e => setTeamName(e.target.value)} className="form-input" placeholder="e.g. CHE Strikers" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="form-label">Sport</label>
              <select value={sport} onChange={e => {
                setSport(e.target.value);
              }} className="form-input">
                {sportsList.map(s => <option key={s} value={s}>{s}</option>)}
                <option value="__other__">Other Sport...</option>
              </select>
            </div>
            {sport === '__other__' && (
              <div>
                <label className="form-label">Custom Sport Name</label>
                <input required value={customSport} onChange={e => setCustomSport(e.target.value)} className="form-input" placeholder="e.g. Hockey" />
              </div>
            )}
            <div>
              <label className="form-label">Max Team Size</label>
              <input type="number" value={selectedSportLimit} className="form-input bg-gray-50" readOnly aria-readonly="true" />
              <p className="text-xs text-gray-500 mt-1">Current configured maximum for {selectedSport || 'this sport'}.</p>
            </div>
          </div>

          {duplicateDepartmentSport && (
            <p className="sm:col-span-2 rounded-lg bg-amber-50 border border-amber-200 p-3 text-sm text-amber-800">
              {selectedDepartment} already has an active {selectedSport} team. Only one team per department and sport is allowed.
            </p>
          )}

          {!isStudent && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="form-label">Department</label>
                <select
                  value={isTutor ? user?.departmentCode : deptCode}
                  onChange={e => setDeptCode(e.target.value)}
                  disabled={isTutor}
                  className="form-input"
                >
                  {departments.map(d => <option key={d.code} value={d.code}>{d.code} - {d.name}</option>)}
                </select>
              </div>
              <div>
                <label className="form-label">Captain PRN</label>
                <input required value={captainPrn} onChange={e => setCaptainPrn(e.target.value)} className="form-input" placeholder="Enter student PRN" />
              </div>
            </div>
          )}

          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input type="checkbox" checked={allowLeave} onChange={e => setAllowLeave(e.target.checked)} className="rounded" />
            Allow non-captain members to leave this team
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCreateOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={createMut.isPending || duplicateDepartmentSport} className="btn-primary">
              {createMut.isPending ? 'Creating...' : 'Create Team'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Invite by PRN Modal */}
      <Modal isOpen={!!inviteTeam} onClose={() => setInviteTeam(null)} title={`Invite Player to ${inviteTeam?.name || ''}`}>
        <form onSubmit={e => { e.preventDefault(); inviteMut.mutate(); }} className="space-y-4">
          <p className="text-sm text-gray-600">
            Only approved students from <strong>{inviteTeam?.department_code}</strong> not already in another <strong>{inviteTeam?.sport}</strong> team can accept.
          </p>
          <div>
            <label className="form-label">Student PRN</label>
            <div className="flex gap-2">
              <input
                required
                value={invitePrn}
                onChange={e => { setInvitePrn(e.target.value); setPrnPreview(null); setPrnError(''); }}
                className="form-input"
                placeholder="Enter exact student PRN"
              />
              <button type="button" onClick={lookupPrn} className="btn-secondary whitespace-nowrap">Verify PRN</button>
            </div>
            {prnPreview && (
              <div className="mt-2 p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                Verified: <strong>{prnPreview.name}</strong> ({prnPreview.department_code} · Sem {prnPreview.semester})
              </div>
            )}
            {prnError && <p className="mt-2 text-xs text-red-600">{prnError}</p>}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setInviteTeam(null)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={inviteMut.isPending || !invitePrn.trim()} className="btn-primary">
              {inviteMut.isPending ? 'Sending...' : 'Send Invitation'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Manage / Edit Team Modal */}
      <Modal isOpen={!!editTeam} onClose={() => setEditTeam(null)} title={`Manage ${editTeam?.name || ''}`}>
        <form onSubmit={e => { e.preventDefault(); editMut.mutate(); }} className="space-y-4">
          <div>
            <label className="form-label">Team Name</label>
            <input required value={editName} onChange={e => setEditName(e.target.value)} className="form-input" />
          </div>
          <div>
            <label className="form-label">Max Team Size</label>
            <input type="number" value={editTeam ? getSportLimit(editTeam.sport) : ''} className="form-input bg-gray-50" readOnly aria-readonly="true" />
            <p className="text-xs text-gray-500 mt-1">Sport limits are managed in the team size settings above.</p>
          </div>
          {!isStudent && (
            <div>
              <label className="form-label">Reassign Captain (Accepted Member PRN)</label>
              <input value={editCaptainPrn} onChange={e => setEditCaptainPrn(e.target.value)} className="form-input" />
            </div>
          )}
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input type="checkbox" checked={editAllowLeave} onChange={e => setEditAllowLeave(e.target.checked)} className="rounded" />
            Allow non-captain members to leave this team
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setEditTeam(null)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={editMut.isPending} className="btn-primary">Save Changes</button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        isOpen={!!confirmRemove}
        onClose={() => setConfirmRemove(null)}
        onConfirm={() => confirmRemove && removeMemberMut.mutate({ teamId: confirmRemove.teamId, studentId: confirmRemove.studentId })}
        title="Remove Team Member"
        message={`Remove ${confirmRemove?.name} from the team?`}
        confirmLabel="Remove"
        isLoading={removeMemberMut.isPending}
      />

      <ConfirmDialog
        isOpen={!!confirmLeave}
        onClose={() => setConfirmLeave(null)}
        onConfirm={() => confirmLeave && leaveMut.mutate(confirmLeave.id)}
        title="Leave Team"
        message={`Are you sure you want to leave ${confirmLeave?.name}?`}
        confirmLabel="Leave Team"
        variant="warning"
        isLoading={leaveMut.isPending}
      />

      <ConfirmDialog
        isOpen={!!confirmDeactivate}
        onClose={() => setConfirmDeactivate(null)}
        onConfirm={() => confirmDeactivate && deactivateMut.mutate(confirmDeactivate.id)}
        title="Deactivate Team"
        message={`Deactivate ${confirmDeactivate?.name}? Active tournament teams must be withdrawn first.`}
        confirmLabel="Deactivate"
        isLoading={deactivateMut.isPending}
      />
    </div>
  );
}
