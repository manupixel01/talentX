import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle, RefreshCw, XCircle, AlertCircle, UserMinus, Eye } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../lib/api';
import { FilterPanel, FilterConfig } from '../../components/ui/FilterPanel';
import { Pagination } from '../../components/ui/Pagination';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { Modal } from '../../components/ui/Modal';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';
import { DEPARTMENTS, SEMESTERS } from '../../lib/constants';
import { formatChestNumber } from '../../lib/utils';
import { Event } from '../../types';
import { RequestStatusTabs, RequestStatus } from '../../components/admin/RequestStatusTabs';
import { usePendingCounts } from '../../hooks/usePendingCounts';

type WithdrawalRequest = {
  id: number;
  event_id: number;
  student_id: number;
  student_name: string;
  prn: string;
  chest_number?: string | null;
  department: string;
  semester: number;
  event_name: string;
  category_name: string;
  event_date?: string | null;
  requested_at?: string | null;
  reason?: string | null;
  status: RequestStatus;
  rejection_reason?: string | null;
  decided_at?: string | null;
};

type Decision = 'approve' | 'reject';
type PendingDecision = { decision: Decision; items: WithdrawalRequest[]; reason?: string } | null;

const requestKey = (request: WithdrawalRequest) => `${request.event_id}:${request.student_id}`;

export function WithdrawalRequestsPage() {
  const queryClient = useQueryClient();
  const { data: counts } = usePendingCounts();
  const [status, setStatus] = useState<RequestStatus>('pending');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [activeFilters, setActiveFilters] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<WithdrawalRequest | null>(null);
  const [selected, setSelected] = useState<Record<string, WithdrawalRequest>>({});
  const [pendingDecision, setPendingDecision] = useState<PendingDecision>(null);
  const [rejectTargets, setRejectTargets] = useState<WithdrawalRequest[] | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const queryParams = {
    page,
    status,
    limit: 20,
    search,
    event_id: activeFilters.event_id,
    department: activeFilters.department,
    semester: activeFilters.semester,
  };
  const { data, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ['withdrawal-requests', queryParams],
    queryFn: async () => (await api.get('/registrations/withdrawals', { params: queryParams })).data,
  });
  const { data: events = [] } = useQuery<Event[]>({
    queryKey: ['events-minimal'],
    queryFn: async () => (await api.get('/events')).data,
  });
  const filters: FilterConfig[] = useMemo(() => [
    { key: 'event_id', label: 'Event', options: events.map((event) => ({ label: event.name, value: String(event.id) })) },
    { key: 'department', label: 'Department', options: DEPARTMENTS.map((department) => ({ label: department.name, value: department.code })) },
    { key: 'semester', label: 'Semester', options: SEMESTERS.map((semester) => ({ label: `Semester ${semester}`, value: String(semester) })) },
  ], [events]);

  const invalidateRequests = () => {
    queryClient.invalidateQueries({ queryKey: ['withdrawal-requests'] });
    queryClient.invalidateQueries({ queryKey: ['pending-counts'] });
    queryClient.invalidateQueries({ queryKey: ['registrations-global'] });
    queryClient.invalidateQueries({ queryKey: ['events-minimal'] });
    queryClient.invalidateQueries({ queryKey: ['eventParticipants'] });
    queryClient.invalidateQueries({ queryKey: ['event'] });
  };

  const decisionMutation = useMutation({
    mutationFn: async (action: NonNullable<PendingDecision>) => {
      if (action.items.length === 1) {
        const request = action.items[0];
        return api.put(`/registrations/withdrawals/${request.event_id}/${request.student_id}`, {
          decision: action.decision,
          requestId: request.id,
          reason: action.reason,
        });
      }
      return api.post('/registrations/withdrawals/bulk', {
        items: action.items.map((request) => ({
          eventId: request.event_id,
          studentId: request.student_id,
          requestId: request.id,
          decision: action.decision,
          reason: action.reason,
        })),
      });
    },
    onSuccess: (response, action) => {
      const results = response.data?.results;
      const failed = Array.isArray(results) ? Number(response.data.failureCount || 0) : 0;
      if (failed) toast.success(`${response.data.successCount} processed; ${failed} could not be processed`);
      else toast.success(action.decision === 'approve' ? 'Withdrawal approved' : 'Withdrawal rejected');
      setPendingDecision(null);
      setSelected((current) => {
        const next = { ...current };
        action.items.forEach((request) => delete next[requestKey(request)]);
        return next;
      });
      invalidateRequests();
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.error || 'Could not process withdrawal request');
      setPendingDecision(null); setSelected({}); invalidateRequests();
    },
  });

  const askDecision = (decision: Decision, items: WithdrawalRequest[]) => {
    if (decision === 'reject') {
      setRejectTargets(items);
      setRejectReason('');
      return;
    }
    setPendingDecision({ decision, items });
  };

  const selectedItems = Object.values(selected);
  const visibleRequests: WithdrawalRequest[] = data?.data || [];
  const allVisibleSelected = visibleRequests.length > 0 && visibleRequests.every((request) => Boolean(selected[requestKey(request)]));
  const toggleVisibleSelection = () => {
    setSelected((current) => {
      const next = { ...current };
      if (allVisibleSelected) visibleRequests.forEach((request) => delete next[requestKey(request)]);
      else visibleRequests.forEach((request) => { if (Object.keys(next).length < 100) next[requestKey(request)] = request; });
      return next;
    });
  };
  const confirmMessage = pendingDecision?.decision === 'approve'
    ? `Approve ${pendingDecision.items.length} withdrawal request${pendingDecision.items.length === 1 ? '' : 's'}?`
    : `Reject ${pendingDecision?.items.length || 0} withdrawal request${pendingDecision?.items.length === 1 ? '' : 's'}? Reason: ${pendingDecision?.reason || ''}`;

  return (
    <div className="space-y-5 animate-fade-in">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-bold text-gray-900">Withdrawal Requests</h2>
          <p className="text-sm text-gray-500">Review student requests to withdraw from events.</p>
        </div>
        <div className="flex items-center gap-3">
          <span className="badge badge-amber">{data?.total ?? '—'} {status}</span>
          <button type="button" onClick={() => refetch()} disabled={isFetching} className="btn-secondary flex items-center gap-2">
            <RefreshCw size={16} className={isFetching ? 'animate-spin' : ''} /> Refresh
          </button>
        </div>
      </div>

      <RequestStatusTabs value={status} counts={counts?.eventWithdrawals} onChange={s => {
        setStatus(s); setPage(1); setSelected({});
      }}/>
      <FilterPanel
        search={search}
        onSearchChange={(value) => { setSearch(value); setPage(1); setSelected({}); }}
        filters={filters}
        activeFilters={activeFilters}
        onFilterChange={(key, value) => { setActiveFilters((current) => ({ ...current, [key]: value })); setPage(1); setSelected({}); }}
        onClearFilters={() => { setActiveFilters({}); setSearch(''); setPage(1); setSelected({}); }}
        totalResults={data?.total}
        searchPlaceholder="Search student, PRN, or event..."
      />

      {selectedItems.length > 0 && <div className="card flex flex-wrap items-center gap-2 !p-3">
        <span className="mr-auto text-sm font-medium">{selectedItems.length} selected</span>
        <button type="button" disabled={decisionMutation.isPending} onClick={() => askDecision('approve', selectedItems)} className="btn-primary btn-sm"><CheckCircle size={14} /> Approve selected</button>
        <button type="button" disabled={decisionMutation.isPending} onClick={() => askDecision('reject', selectedItems)} className="btn-danger btn-sm"><XCircle size={14} /> Reject selected</button>
      </div>}

      <div className="card !p-0 overflow-hidden">
        {isLoading ? <LoadingSpinner /> : isError ? <div className="p-8 text-center space-y-3">
          <AlertCircle className="mx-auto text-red-500" size={28} />
          <p className="text-sm font-medium text-gray-700">Could not load withdrawal requests.</p>
          <button type="button" onClick={() => refetch()} className="btn-secondary btn-sm">Try again</button>
        </div> : data?.total === 0 ? <div className="p-10 text-center text-gray-500">{status === 'pending' ? 'No pending withdrawal requests.' : `No ${status} withdrawal requests.`}</div> : <>
          <div className="md:hidden divide-y divide-gray-100">
            {visibleRequests.map((request) => <article key={request.id} className="p-4 space-y-3">
              <div className="flex items-start gap-3">
                {status === 'pending' && <input type="checkbox" aria-label={`Select ${request.student_name}'s request`} checked={Boolean(selected[requestKey(request)])} onChange={(event) => setSelected((current) => { const next = { ...current }; if (event.target.checked && Object.keys(next).length < 100) next[requestKey(request)] = request; else delete next[requestKey(request)]; return next; })} className="mt-1 h-4 w-4 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500" />}
                <div className="min-w-0 flex-1"><p className="font-semibold text-gray-900">{request.student_name}</p><p className="text-xs text-gray-500">{request.prn} · Chest {formatChestNumber(request.chest_number) || '—'}</p><p className="text-xs text-gray-500">{request.department} · Semester {request.semester}</p></div>
                <StatusBadge status={status === 'pending' ? 'withdrawal_pending' : status} />
              </div>
              <div className="rounded-lg bg-gray-50 p-3 text-sm"><p className="font-medium">{request.event_name}</p><p className="text-xs text-gray-500">{request.category_name}{request.event_date ? ` · ${new Date(request.event_date).toLocaleDateString()}` : ''}</p>{request.reason && <p className="mt-2 text-gray-600">Reason: {request.reason}</p>}</div>
              {status === 'pending' && <div className="grid grid-cols-2 gap-2"><button type="button" disabled={decisionMutation.isPending} onClick={() => askDecision('approve', [request])} className="btn-sm btn-primary flex items-center justify-center gap-1"><CheckCircle size={14} /> Approve</button><button type="button" disabled={decisionMutation.isPending} onClick={() => askDecision('reject', [request])} className="btn-sm btn-danger flex items-center justify-center gap-1"><XCircle size={14} /> Reject</button></div>}
              <button type="button" className="btn-secondary btn-sm" onClick={() => setPreview(request)}><Eye size={14}/> Details</button>
              {request.rejection_reason && <p className="text-sm">Remarks: {request.rejection_reason}</p>}
            </article>)}
          </div>
          <div className="hidden md:block table-container border-0 rounded-none">
            <table className="table">
              <thead><tr>{status === 'pending' && <th><input type="checkbox" aria-label="Select all visible requests" checked={allVisibleSelected} onChange={toggleVisibleSelection} className="h-4 w-4 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500" /></th>}<th>Student</th><th>Department</th><th>Event</th><th>Requested</th><th>Reason</th><th>Actions</th></tr></thead>
              <tbody>{visibleRequests.map((request) => <tr key={request.id}>
                {status === 'pending' && <td><input type="checkbox" aria-label={`Select ${request.student_name}'s request`} checked={Boolean(selected[requestKey(request)])} onChange={(event) => setSelected((current) => { const next = { ...current }; if (event.target.checked && Object.keys(next).length < 100) next[requestKey(request)] = request; else delete next[requestKey(request)]; return next; })} className="h-4 w-4 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500" /></td>}
                <td><p className="font-medium">{request.student_name}</p><p className="text-xs text-gray-500">{request.prn} · {formatChestNumber(request.chest_number) || '—'}</p></td>
                <td>{request.department} · Sem {request.semester}</td>
                <td><p className="font-medium">{request.event_name}</p><p className="text-xs text-gray-500">{request.category_name}{request.event_date ? ` · ${new Date(request.event_date).toLocaleDateString()}` : ''}</p></td>
                <td>{request.requested_at ? new Date(request.requested_at).toLocaleString() : '—'}</td>
                <td className="max-w-48 whitespace-normal">{request.reason || '—'}{request.rejection_reason && <p className="text-xs">Remarks: {request.rejection_reason}</p>}<p className="text-xs capitalize">{status}</p></td>
                <td><div className="flex flex-wrap gap-2">
                  <button type="button" className="btn-secondary btn-sm" onClick={() => setPreview(request)}><Eye size={14}/> Details</button>
                  {status === 'pending' && <><button type="button" disabled={decisionMutation.isPending} onClick={() => askDecision('approve', [request])} className="btn-sm btn-primary flex items-center gap-1"><CheckCircle size={14} /> Approve</button><button type="button" disabled={decisionMutation.isPending} onClick={() => askDecision('reject', [request])} className="btn-sm btn-danger flex items-center gap-1"><XCircle size={14} /> Reject</button></>}</div></td>
              </tr>)}</tbody>
            </table>
          </div>
          <Pagination page={page} total={data?.total || 0} limit={20} onChange={setPage} />
        </>}
      </div>

      <Modal isOpen={!!preview} onClose={() => setPreview(null)} title="Withdrawal details" size="lg">
        {preview && <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {Object.entries({ Student: preview.student_name, PRN: preview.prn, Chest: formatChestNumber(preview.chest_number),
            Department: preview.department, Semester: preview.semester, Event: preview.event_name,
            Category: preview.category_name, 'Event date': preview.event_date,
            Requested: preview.requested_at && new Date(preview.requested_at).toLocaleString(),
            Reason: preview.reason, Status: preview.status, 'Rejection remarks': preview.rejection_reason,
            Decided: preview.decided_at && new Date(preview.decided_at).toLocaleString(),
          }).map(([label, value]) => <div key={label}><dt className="text-xs text-gray-500">{label}</dt>
            <dd className="break-words font-medium">{value || '—'}</dd></div>)}
        </dl>}
      </Modal>
      <Modal isOpen={Boolean(rejectTargets)} onClose={() => { if (!decisionMutation.isPending) setRejectTargets(null); }} title="Rejection reason" size="sm">
        <div className="space-y-3"><p className="text-sm text-gray-600">Enter a reason of at least 5 characters. The student will receive it with the decision.</p>
          <label htmlFor="withdrawal-rejection-reason" className="form-label">Reason</label>
          <textarea id="withdrawal-rejection-reason" className="form-input" rows={3} maxLength={300} value={rejectReason} onChange={(event) => setRejectReason(event.target.value)} />
          <div className="flex justify-end gap-2"><button type="button" onClick={() => setRejectTargets(null)} className="btn-secondary">Cancel</button><button type="button" disabled={rejectReason.trim().length < 5} onClick={() => { const items = rejectTargets || []; setRejectTargets(null); setPendingDecision({ decision: 'reject', items, reason: rejectReason.trim() }); }} className="btn-danger">Continue</button></div>
        </div>
      </Modal>
      <ConfirmDialog
        isOpen={Boolean(pendingDecision)}
        onClose={() => { if (!decisionMutation.isPending) setPendingDecision(null); }}
        onConfirm={() => pendingDecision && decisionMutation.mutate(pendingDecision)}
        title={pendingDecision?.decision === 'approve' ? 'Approve Withdrawal' : 'Reject Withdrawal'}
        message={confirmMessage}
        confirmLabel={pendingDecision?.decision === 'approve' ? 'Approve' : 'Reject'}
        variant={pendingDecision?.decision === 'approve' ? 'warning' : 'danger'}
        isLoading={decisionMutation.isPending}
      />
      <span className="sr-only"><UserMinus aria-hidden="true" /> Withdrawal request review</span>
    </div>
  );
}
