import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import api from '../../lib/api';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';
import { Registration, Event } from '../../types';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { FilterPanel, FilterConfig } from '../../components/ui/FilterPanel';
import { ExportMenu } from '../../components/ui/ExportMenu';
import { Pagination } from '../../components/ui/Pagination';
import { exportToExcel, exportToPDF } from '../../lib/exportUtils';
import { fetchAllRegistrations } from '../../lib/eventExport';
import { CheckCircle, XCircle, AlertCircle } from 'lucide-react';
import { DEPARTMENTS, SEMESTERS } from '../../lib/constants';
import { formatChestNumber } from '../../lib/utils';
import { Modal } from '../../components/ui/Modal';

type PendingAction =
  | { kind: 'approve_withdraw' | 'reject_withdraw'; reg: any; reason?: string }
  | null;

export function RegistrationsPage() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [activeFilters, setActiveFilters] = useState<Record<string, string>>({});
  const [pendingAction, setPendingAction] = useState<PendingAction>(null);
  const [rejectTarget, setRejectTarget] = useState<any>(null);
  const [rejectReason, setRejectReason] = useState('');
  const queryClient = useQueryClient();

  const { data: events } = useQuery({ queryKey: ['events-minimal'], queryFn: async () => (await api.get('/events')).data });

  const filterConfig: FilterConfig[] = [
    { key: 'event_id', label: 'Event', options: events?.map((e: Event) => ({ label: e.name, value: e.id.toString() })) || [] },
    { key: 'department', label: 'Department', options: DEPARTMENTS.map(d => ({ label: d.name, value: d.code })) },
    { key: 'semester', label: 'Semester', options: SEMESTERS.map(s => ({ label: `Semester ${s}`, value: s.toString() })) },
    { key: 'status', label: 'Status', options: [
      { label: 'Registered', value: 'registered' }, { label: 'Confirmed', value: 'confirmed' },
      { label: 'Pending Group', value: 'pending_group' }, { label: 'Withdrawn', value: 'withdrawn' },
      { label: 'Withdrawal Pending', value: 'withdrawal_pending' }
    ]}
  ];

  const queryParams = { 
    page, limit: 20, search, 
    event_id: activeFilters.event_id,
    department: activeFilters.department,
    semester: activeFilters.semester,
    status: activeFilters.status
  };

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['registrations-global', queryParams],
    queryFn: async () => (await api.get('/registrations', { params: queryParams })).data
  });

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['withdrawal-requests'] });
    queryClient.invalidateQueries({ queryKey: ['registrations-global'] });
    queryClient.invalidateQueries({ queryKey: ['events-minimal'] });
    queryClient.invalidateQueries({ queryKey: ['events'] });
    queryClient.invalidateQueries({ queryKey: ['eventParticipants'] });
    queryClient.invalidateQueries({ queryKey: ['event'] });
    queryClient.invalidateQueries({ queryKey: ['pending-counts'] });
  };

  const approveWithdrawMut = useMutation({
    mutationFn: (r: Registration) => api.put(`/registrations/withdrawals/${r.event_id}/${r.student_id}`, { decision: 'approve', requestId: r.withdrawal_request_id ?? undefined }),
    onSuccess: () => { toast.success('Withdrawal approved'); setPendingAction(null); invalidateAll(); },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to approve withdrawal'),
  });

  const rejectWithdrawMut = useMutation({
    mutationFn: ({ r, reason }: { r: Registration; reason: string }) => api.put(`/registrations/withdrawals/${r.event_id}/${r.student_id}`, { decision: 'reject', reason, requestId: r.withdrawal_request_id ?? undefined }),
    onSuccess: () => { toast.success('Withdrawal rejected'); setPendingAction(null); invalidateAll(); },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to reject withdrawal'),
  });

  const isMutating = approveWithdrawMut.isPending || rejectWithdrawMut.isPending;

  const confirmDialogConfig = (() => {
    if (!pendingAction) return null;
    const { kind, reg } = pendingAction;
    if (kind === 'approve_withdraw') return { title: 'Approve Withdrawal', message: `Approve ${reg.student_name}'s withdrawal from "${reg.event_name}"?`, confirmLabel: 'Approve Withdrawal', variant: 'warning' as const, onConfirm: () => approveWithdrawMut.mutate(reg) };
    return { title: 'Reject Withdrawal', message: `Reject ${reg.student_name}'s withdrawal request from "${reg.event_name}"? Reason: ${pendingAction.reason}`, confirmLabel: 'Reject Withdrawal', variant: 'danger' as const, onConfirm: () => rejectWithdrawMut.mutate({ r: reg, reason: pendingAction.reason || '' }) };
  })();

  const fetchAllFiltered = async () => {
    const { page: _p, limit: _l, ...rest } = queryParams;
    return fetchAllRegistrations(rest);
  };

  const exportColumns = [
    { header: 'Student Name', key: 'student_name' },
    { header: 'PRN', key: 'prn' },
    { header: 'Chest #', key: 'chest_number' },
    { header: 'Department', key: 'department' },
    { header: 'Sem', key: 'semester' },
    { header: 'Event', key: 'event_name' },
    { header: 'Status', key: 'status' }
  ];

  const getFilterSubtitle = () => {
    const parts = [];
    if (search) parts.push(`Search: ${search}`);
    if (activeFilters.event_id) {
      const evt = events?.find((e: Event) => e.id.toString() === activeFilters.event_id);
      if (evt) parts.push(`Event: ${evt.name}`);
    }
    if (activeFilters.department) parts.push(`Dept: ${activeFilters.department}`);
    if (activeFilters.semester) parts.push(`Sem: ${activeFilters.semester}`);
    if (activeFilters.status) parts.push(`Status: ${activeFilters.status}`);
    return parts.join(' | ') || 'All Registrations';
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <h2 className="text-2xl font-bold">Registrations</h2>
        <div className="flex gap-2">
          <ExportMenu
            onExportExcel={async () => { try { await exportToExcel(await fetchAllFiltered(), exportColumns, 'Filtered_Registrations'); } catch (err: any) { toast.error(err?.response?.data?.error || 'Failed to export Excel'); } }}
            onExportPDF={async () => { try { await exportToPDF(await fetchAllFiltered(), exportColumns, 'Filtered_Registrations', 'Registrations Report', getFilterSubtitle()); } catch (err: any) { toast.error(err?.response?.data?.error || 'Failed to export PDF'); } }}
          />
        </div>
      </div>

      <FilterPanel 
        search={search}
        onSearchChange={v => { setSearch(v); setPage(1); }}
        filters={filterConfig}
        activeFilters={activeFilters}
        onFilterChange={(k, v) => { setActiveFilters(prev => ({...prev, [k]: v})); setPage(1); }}
        onClearFilters={() => { setActiveFilters({}); setSearch(''); setPage(1); }}
        totalResults={data?.total}
        searchPlaceholder="Search student name, PRN, event name..."
      />

      <div className="card !p-0">
        {isLoading ? <LoadingSpinner /> : isError ? (
          <div className="p-8 text-center space-y-3">
            <AlertCircle className="mx-auto text-red-500" size={28} />
            <p className="text-sm text-gray-700 font-medium">Failed to load registrations.</p>
            <button type="button" onClick={() => refetch()} className="btn-secondary btn-sm">Retry</button>
          </div>
        ) : (
          <>
            <div className="md:hidden divide-y divide-gray-100">
              {data?.data?.map((r: any) => (
                <article key={r.id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-gray-900">{r.student_name}</p>
                      <p className="text-xs text-gray-500 font-mono">Chest: {formatChestNumber(r.chest_number) || '-'} · {r.prn}</p>
                      <p className="text-xs text-gray-500">{r.department} (Sem {r.semester})</p>
                    </div>
                    <StatusBadge status={r.status} />
                  </div>
                  <div className="text-xs bg-gray-50 rounded-lg p-2.5 flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <p className="font-medium text-gray-900">{r.event_name}</p>
                      <p className="text-gray-500">{r.category_name}</p>
                    </div>
                  </div>
                  {r.status === 'withdrawal_pending' && (
                    <div className="grid grid-cols-2 gap-2">
                      <button type="button" disabled={isMutating} onClick={() => setPendingAction({ kind: 'approve_withdraw', reg: r })} className="btn-sm btn-primary flex items-center justify-center gap-1 disabled:opacity-50"><CheckCircle size={14}/> Approve Withdraw</button>
                      <button type="button" disabled={isMutating} onClick={() => { setRejectTarget(r); setRejectReason(''); }} className="btn-sm btn-secondary flex items-center justify-center gap-1 disabled:opacity-50"><XCircle size={14}/> Reject Withdraw</button>
                    </div>
                  )}
                </article>
              ))}
              {!data?.data?.length && <p className="text-center py-8 text-sm text-gray-500">No registrations found</p>}
            </div>

            <div className="hidden md:block table-container border-0 rounded-none">
              <table className="table">
                <thead><tr><th>Student</th><th>PRN / Dept</th><th>Event</th><th>Status</th><th>Date</th><th>Actions</th></tr></thead>
                <tbody>
                  {data?.data?.map((r: any) => (
                    <tr key={r.id}>
                      <td>
                        <div className="font-medium">{r.student_name}</div>
                        <div className="text-xs text-gray-500 font-mono">Chest: {formatChestNumber(r.chest_number) || '-'}</div>
                      </td>
                      <td>
                        <div className="font-mono text-xs">{r.prn}</div>
                        <div className="text-xs text-gray-500">{r.department} (Sem {r.semester})</div>
                      </td>
                      <td>
                        <div className="font-medium">{r.event_name}</div>
                        <div className="text-xs text-gray-500">{r.category_name}</div>
                      </td>
                      <td>
                        <StatusBadge status={r.status} />
                      </td>
                      <td>{new Date(r.registered_at).toLocaleDateString()}</td>
                      <td>
                        {r.status === 'withdrawal_pending' && (
                          <div className="flex gap-2">
                            <button type="button" disabled={isMutating} onClick={() => setPendingAction({ kind: 'approve_withdraw', reg: r })} className="btn-sm btn-primary flex items-center gap-1 disabled:opacity-50"><CheckCircle size={14}/> Approve</button>
                            <button type="button" disabled={isMutating} onClick={() => { setRejectTarget(r); setRejectReason(''); }} className="btn-sm btn-secondary flex items-center gap-1 disabled:opacity-50"><XCircle size={14}/> Reject</button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                  {!data?.data?.length && <tr><td colSpan={6} className="text-center py-8 text-gray-500">No registrations found</td></tr>}
                </tbody>
              </table>
            </div>
            <Pagination page={page} total={data?.total || 0} limit={20} onChange={setPage} />
          </>
        )}
      </div>

      <Modal isOpen={Boolean(rejectTarget)} onClose={() => { if (!isMutating) setRejectTarget(null); }} title="Withdrawal rejection reason" size="sm">
        <div className="space-y-3">
          <label htmlFor="registration-withdrawal-reason" className="form-label">Reason (at least 5 characters)</label>
          <textarea id="registration-withdrawal-reason" className="form-input" rows={3} maxLength={300} value={rejectReason} onChange={(event) => setRejectReason(event.target.value)} />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setRejectTarget(null)} className="btn-secondary">Cancel</button>
            <button type="button" disabled={rejectReason.trim().length < 5} onClick={() => { setPendingAction({ kind: 'reject_withdraw', reg: rejectTarget, reason: rejectReason.trim() }); setRejectTarget(null); }} className="btn-danger">Continue</button>
          </div>
        </div>
      </Modal>

      {confirmDialogConfig && (
        <ConfirmDialog
          isOpen={!!confirmDialogConfig}
          onClose={() => { if (!isMutating) setPendingAction(null); }}
          onConfirm={confirmDialogConfig.onConfirm}
          title={confirmDialogConfig.title}
          message={confirmDialogConfig.message}
          confirmLabel={confirmDialogConfig.confirmLabel}
          variant={confirmDialogConfig.variant}
          isLoading={isMutating}
        />
      )}
    </div>
  );
}
