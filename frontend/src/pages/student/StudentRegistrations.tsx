import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';
import { Modal } from '../../components/ui/Modal';
import { Registration, GroupInvitation, GroupRegistration, GroupMember } from '../../types';
import toast from 'react-hot-toast';
import { Users, CheckCircle, XCircle, Clock, Ban, AlertTriangle } from 'lucide-react';
import { formatChestNumber } from '../../lib/utils';

const ACTIVE_STATUSES = ['registered', 'confirmed', 'pending_group', 'withdrawal_pending'];
const CANCELLED_STATUSES = ['withdrawn', 'cancelled'];

const statusLabel: Record<string, string> = {
  registered:        '✅ Registered',
  confirmed:         '✅ Confirmed',
  pending_group:     '⏳ Awaiting Group',
  withdrawal_pending:'⏳ Withdrawal Pending',
  withdrawn:         '❌ Withdrawn',
  cancelled:         '🚫 Cancelled',
};

const statusClass: Record<string, string> = {
  registered:        'badge-green',
  confirmed:         'badge-green',
  pending_group:     'badge-purple',
  withdrawal_pending:'badge-amber',
  withdrawn:         'badge-red',
  cancelled:         'badge-red',
};

export function StudentRegistrations() {
  const queryClient = useQueryClient();
  const [withdrawTarget, setWithdrawTarget] = useState<Registration | null>(null);
  const [withdrawReason, setWithdrawReason] = useState('');

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['my-registrations'],
    queryFn: async () => (await api.get('/registrations/me')).data as Registration[]
  });

  const { data: invitations, isLoading: invLoading } = useQuery({
    queryKey: ['my-invitations'],
    queryFn: async () => (await api.get('/group-registrations/my-invitations')).data as GroupInvitation[]
  });

  const { data: myGroups, isLoading: myGroupsLoading } = useQuery({
    queryKey: ['my-groups'],
    queryFn: async () => (await api.get('/group-registrations/my-groups')).data as GroupRegistration[]
  });

  const withdrawMut = useMutation({
    mutationFn: (id: number) => api.delete(`/registrations/event/${id}`, { data: { reason: withdrawReason.trim() } }),
    onSuccess: () => {
      toast.success('Withdrawal request submitted');
      setWithdrawTarget(null);
      setWithdrawReason('');
      queryClient.invalidateQueries({ queryKey: ['pending-counts'] });
      queryClient.invalidateQueries({ queryKey: ['my-registrations'] });
      queryClient.invalidateQueries({ queryKey: ['student-events'] });
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to request withdrawal')
  });

  const respondMut = useMutation({
    mutationFn: ({ groupId, action }: { groupId: number; action: 'accept' | 'decline' }) =>
      api.post(`/group-registrations/${groupId}/respond`, { action }),
    onSuccess: (_, vars) => {
      toast.success(vars.action === 'accept' ? 'Invitation accepted! 🎉' : 'Invitation declined.');
      queryClient.invalidateQueries({ queryKey: ['my-invitations'] });
      queryClient.invalidateQueries({ queryKey: ['my-registrations'] });
      queryClient.invalidateQueries({ queryKey: ['my-groups'] });
      queryClient.invalidateQueries({ queryKey: ['student-events'] });
      queryClient.invalidateQueries({ queryKey: ['student-dashboard'] });
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to respond')
  });

  if (isLoading || invLoading || myGroupsLoading) return <LoadingSpinner />;
  if (isError) {
    return (
      <div className="card text-center py-12 space-y-3">
        <AlertTriangle className="mx-auto text-red-500" size={32} />
        <p className="font-semibold text-gray-900">Failed to load your registrations</p>
        <button type="button" onClick={() => refetch()} className="btn-primary btn-sm">Retry</button>
      </div>
    );
  }

  const pendingInvitations = invitations?.filter(i => i.status === 'pending') || [];
  const activeRegs = data?.filter(r => ACTIVE_STATUSES.includes(r.status)) || [];
  const cancelledRegs = data?.filter(r => CANCELLED_STATUSES.includes(r.status)) || [];

  return (
    <div className="space-y-6">
      <h2 className="text-2xl font-bold">My Registrations</h2>

      {/* ── Group Invitations ── */}
      {pendingInvitations.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <h3 className="font-bold text-lg text-violet-700">Pending Group Invitations</h3>
            <span className="bg-violet-600 text-white text-xs font-bold px-2 py-0.5 rounded-full">{pendingInvitations.length}</span>
          </div>
          {pendingInvitations.map((inv: GroupInvitation) => (
            <div key={inv.group_id} className="card border-l-4 border-violet-500 bg-violet-50/40">
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                <div className="flex-1">
                  <div className="flex items-center gap-2 mb-1 flex-wrap">
                    <Users size={16} className="text-violet-600" />
                    <span className="font-bold text-gray-900">{inv.team_name ? `${inv.team_name} (${inv.event_name})` : inv.event_name}</span>
                    <span className="text-xs bg-violet-100 text-violet-700 font-semibold px-2 py-0.5 rounded-full">Group of {inv.group_size}</span>
                    <span className="text-xs bg-gray-100 text-gray-600 px-2 py-0.5 rounded-full">{inv.category_name}</span>
                  </div>
                  <p className="text-sm text-gray-600 mb-3">
                    Invited by <strong>{inv.leader_name}</strong>
                    {inv.leader_chest && <span className="text-gray-400"> · Chest {formatChestNumber(inv.leader_chest)}</span>}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {inv.members.map((m, idx) => (
                      <div key={idx} className={`flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full font-medium border ${
                        m.status === 'accepted' ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : m.status === 'declined' ? 'bg-red-50 text-red-600 border-red-200'
                        : 'bg-gray-50 text-gray-600 border-gray-200'
                      }`}>
                        {m.status === 'accepted' ? <CheckCircle size={11} /> : m.status === 'declined' ? <XCircle size={11} /> : <Clock size={11} />}
                        {m.name}
                      </div>
                    ))}
                  </div>
                </div>
                <div className="flex gap-2 sm:flex-col sm:items-stretch">
                  <button
                    onClick={() => respondMut.mutate({ groupId: inv.group_id, action: 'accept' })}
                    disabled={respondMut.isPending}
                    className="btn-success flex-1 flex items-center justify-center gap-1.5">
                    <CheckCircle size={14} /> Accept
                  </button>
                  <button
                    onClick={() => { if (window.confirm(`Declining will cancel the entire group registration for "${inv.event_name}". Continue?`)) respondMut.mutate({ groupId: inv.group_id, action: 'decline' }); }}
                    disabled={respondMut.isPending}
                    className="btn-danger flex-1 flex items-center justify-center gap-1.5">
                    <XCircle size={14} /> Decline
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ── Groups I Manage ── */}
      {myGroups && myGroups.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <h3 className="font-bold text-lg text-emerald-700">Teams I Manage</h3>
          </div>
          {myGroups.map((group: GroupRegistration) => (
            <div key={group.id} className="card border-l-4 border-emerald-500 bg-emerald-50/20">
              <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
                <div className="min-w-0">
                  <h4 className="font-bold text-gray-900 text-lg break-words">
                    {group.team_name ? `${group.team_name} (${group.event_name})` : group.event_name}
                  </h4>
                  <div className="flex gap-2 text-xs font-medium mt-1 text-gray-600">
                    <span>{group.category_name}</span>
                    <span>•</span>
                    <span>Group of {group.group_size}</span>
                  </div>
                </div>
                <div>
                  <span className={`px-2 py-1 rounded-full text-xs font-bold ${
                    group.status === 'complete' ? 'bg-emerald-100 text-emerald-700' :
                    group.status === 'pending' ? 'bg-amber-100 text-amber-700' :
                    'bg-red-100 text-red-700'
                  }`}>
                    {group.status === 'complete' ? 'Active' : group.status === 'pending' ? 'Waiting for Members' : 'Cancelled'}
                  </span>
                </div>
              </div>

              <div>
                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-2">Members & Invitations</p>
                <div className="flex flex-wrap gap-2">
                  <div className="flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full font-medium border bg-emerald-100 text-emerald-800 border-emerald-300">
                    <CheckCircle size={11} /> You (Captain)
                  </div>
                  {group.members.map((m: GroupMember, idx: number) => (
                    <div key={idx} className={`flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full font-medium border ${
                      m.status === 'accepted' ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : m.status === 'declined' ? 'bg-red-50 text-red-600 border-red-200'
                      : 'bg-amber-50 text-amber-600 border-amber-200'
                    }`}>
                      {m.status === 'accepted' ? <CheckCircle size={11} /> : m.status === 'declined' ? <XCircle size={11} /> : <Clock size={11} />}
                      {m.name} ({m.status})
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ── Active Registrations ── */}
      <div>
        <h3 className="font-semibold text-gray-700 mb-3">My Event Registrations {activeRegs.length > 0 && <span className="ml-1 text-sm text-gray-400">({activeRegs.length})</span>}</h3>
        <div className="card !p-0">
          {/* Mobile card layout */}
          <div className="md:hidden divide-y divide-gray-100">
            {activeRegs.map((r: Registration) => (
              <article key={r.id} className="p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-bold text-gray-900">{r.team_name ? `${r.team_name} (${r.event_name})` : r.event_name}</p>
                    <p className="text-xs text-gray-500 mt-0.5">{r.category_name} · {r.registered_at ? new Date(r.registered_at).toLocaleDateString() : '-'}</p>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className={`badge ${statusClass[r.status] || 'badge-gray'}`}>{statusLabel[r.status] || r.status}</span>
                  {r.status === 'registered' && (
                    <button
                      type="button"
                      onClick={() => { setWithdrawReason(''); setWithdrawTarget(r); }}
                      disabled={withdrawMut.isPending}
                      className="btn-sm btn-danger disabled:opacity-50"
                    >
                      Request Withdrawal
                    </button>
                  )}
                </div>
                {r.status === 'withdrawal_pending' && (
                  <p className="text-xs text-amber-600 font-medium italic">Awaiting admin approval for withdrawal</p>
                )}
                {r.status === 'pending_group' && (
                  <p className="text-xs text-violet-600 font-medium italic flex items-center gap-1"><Users size={11} /> Waiting for group members</p>
                )}
              </article>
            ))}
            {!activeRegs.length && (
              <p className="text-center py-8 text-sm text-gray-400">You have no event registrations yet.</p>
            )}
          </div>

          {/* Desktop table layout */}
          <div className="hidden md:block table-container touch-scroll border-0 rounded-none">
            <table className="table">
              <thead>
                <tr><th>Event</th><th>Category</th><th>Date</th><th>Status</th><th>Actions</th></tr>
              </thead>
              <tbody>
                {activeRegs.map((r: Registration) => (
                  <tr key={r.id}>
                    <td className="font-bold">{r.team_name ? `${r.team_name} (${r.event_name})` : r.event_name}</td>
                    <td><span className="badge badge-gray">{r.category_name}</span></td>
                    <td className="text-sm text-gray-500">{r.registered_at ? new Date(r.registered_at).toLocaleDateString() : '-'}</td>
                    <td>
                      <span className={`badge ${statusClass[r.status] || 'badge-gray'}`}>{statusLabel[r.status] || r.status}</span>
                    </td>
                    <td>
                      {r.status === 'registered' && (
                        <button
                          type="button"
                          onClick={() => { setWithdrawReason(''); setWithdrawTarget(r); }}
                          disabled={withdrawMut.isPending}
                          className="btn-sm btn-danger disabled:opacity-50">
                          Request Withdrawal
                        </button>
                      )}
                      {r.status === 'withdrawal_pending' && (
                        <span className="text-xs text-amber-600 font-medium italic">Awaiting admin approval</span>
                      )}
                      {r.status === 'pending_group' && (
                        <span className="text-xs text-violet-600 font-medium italic flex items-center gap-1"><Users size={11} /> Waiting for group members</span>
                      )}
                    </td>
                  </tr>
                ))}
                {!activeRegs.length && (
                  <tr><td colSpan={5} className="text-center py-8 text-gray-400">You have no active event registrations.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <Modal isOpen={!!withdrawTarget} onClose={() => { if (!withdrawMut.isPending) setWithdrawTarget(null); }} title="Request withdrawal" size="sm">
        <div className="space-y-3">
          <p className="text-sm text-gray-600">Request withdrawal from {withdrawTarget?.event_name}. An administrator will review your request.</p>
          <label className="form-label" htmlFor="withdrawal-reason">Reason (at least 5 characters)</label>
          <textarea id="withdrawal-reason" className="form-input" rows={4} maxLength={300} value={withdrawReason} onChange={e => setWithdrawReason(e.target.value)} />
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" disabled={withdrawMut.isPending} onClick={() => setWithdrawTarget(null)}>Cancel</button>
            <button type="button" className="btn-danger" disabled={withdrawMut.isPending || withdrawReason.trim().length < 5}
              onClick={() => withdrawTarget && withdrawMut.mutate(withdrawTarget.event_id)}>Submit request</button>
          </div>
        </div>
      </Modal>
      {data?.some(r => r.withdrawal_history?.length) && <section className="card space-y-3">
        <h3 className="font-semibold text-lg">Withdrawal history</h3>
        {data.flatMap(r => (r.withdrawal_history || []).map(h => <article key={h.id} className="rounded-xl border border-gray-200 p-3 space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2"><strong>{r.event_name}</strong>
            <span className={`badge ${h.status === 'pending' ? 'badge-amber' : h.status === 'approved' ? 'badge-green' : 'badge-red'}`}>{h.status}</span></div>
          <p className="text-sm text-gray-500">Requested {new Date(h.requested_at).toLocaleString()}</p>
          {h.reason && <p className="text-sm">Reason: {h.reason}</p>}
          {h.decided_at && <p className="text-sm text-gray-500">Decided {new Date(h.decided_at).toLocaleString()}</p>}
          {h.rejection_reason && <p className="text-sm">Rejection remarks: {h.rejection_reason}</p>}
        </article>))}
      </section>}

      {/* ── Cancelled / Withdrawn History ── */}
      {cancelledRegs.length > 0 && (
        <div>
          <div className="flex items-center gap-2 mb-3">
            <Ban size={16} className="text-gray-400" />
            <h3 className="font-semibold text-gray-500">Withdrawn / Cancelled <span className="text-sm font-normal">({cancelledRegs.length})</span></h3>
          </div>
          <div className="card !p-0 opacity-75">
            <div className="table-container border-0 rounded-none">
              <table className="table">
                <thead>
                  <tr><th>Event</th><th>Category</th><th>Date</th><th>Status</th></tr>
                </thead>
                <tbody>
                  {cancelledRegs.map((r: Registration) => (
                    <tr key={r.id} className="text-gray-400 line-through-none">
                      <td className="font-medium text-gray-500">{r.event_name}</td>
                      <td><span className="badge badge-gray">{r.category_name}</span></td>
                      <td className="text-sm">{r.registered_at ? new Date(r.registered_at).toLocaleDateString() : '-'}</td>
                      <td><span className={`badge ${statusClass[r.status] || 'badge-gray'}`}>{statusLabel[r.status] || r.status}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
