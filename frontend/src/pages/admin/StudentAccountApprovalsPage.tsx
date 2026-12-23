import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle, Eye, RefreshCw, XCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../lib/api';
import { FilterPanel } from '../../components/ui/FilterPanel';
import { Pagination } from '../../components/ui/Pagination';
import { Modal } from '../../components/ui/Modal';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';
import { RequestStatusTabs, RequestStatus } from '../../components/admin/RequestStatusTabs';
import { DEPARTMENTS } from '../../lib/constants';
import { usePendingCounts } from '../../hooks/usePendingCounts';

type Request = {
  user_id: number; username: string; created_at: string; student_id: number; student_code: string;
  prn: string; name: string; department_code: string; department_name: string; semester: number;
  phone?: string; email?: string; gender?: string; class_course?: string; division?: string;
  admission_number?: string; chest_number?: string; decided_at?: string; rejection_reason?: string;
};
type Action = { status: 'approved' | 'rejected'; items: Request[]; reason?: string };

export function StudentAccountApprovalsPage() {
  const qc = useQueryClient();
  const { data: counts } = usePendingCounts();
  const [status, setStatus] = useState<RequestStatus>('pending');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [sort, setSort] = useState('newest');
  const [selected, setSelected] = useState<Record<number, Request>>({});
  const [preview, setPreview] = useState<Request | null>(null);
  const [rejectItems, setRejectItems] = useState<Request[] | null>(null);
  const [reason, setReason] = useState('');
  const [action, setAction] = useState<Action | null>(null);
  const reset = () => { setPage(1); setSelected({}); };
  const params = { status, page, limit: 20, search, department: filters.department, sort };
  const { data, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ['student-account-approvals', params],
    queryFn: async () => (await api.get('/auth/student-approval-requests/history', { params })).data as { data: Request[]; total: number },
  });
  const mutation = useMutation({
    mutationFn: async (a: Action) => a.items.length > 1
      ? api.post('/auth/student-approval-requests/bulk', { userIds: a.items.map(r => r.user_id) })
      : api.put(`/auth/student-approval-requests/${a.items[0].user_id}`, { status: a.status, reason: a.reason }),
    onSuccess: (response, a) => {
      if (response.data.failureCount) toast(`${response.data.successCount} approved; ${response.data.failureCount} could not be processed`);
      else toast.success(a.status === 'approved' ? 'Student account approved' : 'Student request rejected');
      setAction(null); setSelected({});
      for (const key of ['student-account-approvals', 'pending-counts', 'students']) qc.invalidateQueries({ queryKey: [key] });
    },
    onError: (e: any) => {
      toast.error(e.response?.data?.error || 'Could not process request');
      qc.invalidateQueries({ queryKey: ['student-account-approvals'] });
      qc.invalidateQueries({ queryKey: ['pending-counts'] });
      setAction(null);
    },
  });
  const ask = (s: Action['status'], items: Request[]) => {
    setPreview(null);
    if (s === 'rejected') { setReason(''); setRejectItems(items); }
    else setAction({ status: s, items });
  };
  const rows = data?.data || [];
  const toggle = (r: Request, checked: boolean) => setSelected(current => {
    const next = { ...current }; if (checked && Object.keys(next).length < 100) next[r.user_id] = r; else delete next[r.user_id]; return next;
  });
  const actions = (r: Request) => <div className="flex flex-wrap gap-2">
    <button type="button" className="btn-secondary btn-sm" onClick={() => setPreview(r)}><Eye size={14}/> Preview</button>
    {status === 'pending' && <>
      <button type="button" disabled={mutation.isPending} className="btn-primary btn-sm" onClick={() => ask('approved', [r])}><CheckCircle size={14}/> Approve</button>
      <button type="button" disabled={mutation.isPending} className="btn-danger btn-sm" onClick={() => ask('rejected', [r])}><XCircle size={14}/> Reject</button>
    </>}
  </div>;
  return <div className="space-y-5 animate-fade-in">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-2xl font-bold">Student Account Requests</h2><p className="text-sm text-gray-500">Review student self registrations and past decisions.</p></div>
      <button type="button" className="btn-secondary" disabled={isFetching} onClick={() => refetch()}><RefreshCw size={16} className={isFetching ? 'animate-spin' : ''}/> Refresh</button>
    </div>
    <RequestStatusTabs value={status} counts={counts?.studentApprovals} onChange={s => { setStatus(s); reset(); }} />
    <FilterPanel search={search} onSearchChange={v => { setSearch(v); reset(); }}
      filters={[{ key: 'department', label: 'Department', options: DEPARTMENTS.map(d => ({ label: d.name, value: d.code })) }]}
      activeFilters={filters} onFilterChange={(k, v) => { setFilters(f => ({ ...f, [k]: v })); reset(); }}
      onClearFilters={() => { setFilters({}); setSearch(''); reset(); }} totalResults={data?.total} searchPlaceholder="Search name or PRN..." />
    <label className="flex items-center gap-2 text-sm">Date order
      <select className="form-input w-auto" value={sort} onChange={e => { setSort(e.target.value); reset(); }}>
        <option value="newest">Newest first</option><option value="oldest">Oldest first</option>
      </select>
    </label>
    {status === 'pending' && Object.keys(selected).length > 0 && <div className="card flex flex-wrap items-center gap-3">
      <span>{Object.keys(selected).length} selected</span>
      <button type="button" className="btn-primary btn-sm" disabled={mutation.isPending} onClick={() => ask('approved', Object.values(selected))}>Approve selected</button>
      <button type="button" className="btn-secondary btn-sm" onClick={() => setSelected({})}>Clear selection</button>
    </div>}
    <div className="card !p-0 overflow-hidden">
      {isLoading ? <LoadingSpinner /> : isError ? <div className="p-6">Could not load requests. <button className="underline" onClick={() => refetch()}>Retry</button></div>
        : !rows.length ? <div className="p-10 text-center text-gray-500">No {status} student requests.</div> : <>
        <div className="md:hidden divide-y divide-gray-100">{rows.map(r => <article key={r.user_id} className="space-y-3 p-4">
          <div className="flex gap-2">{status === 'pending' && <input type="checkbox" aria-label={`Select ${r.name}`} checked={!!selected[r.user_id]} onChange={e => toggle(r, e.target.checked)}/>}
            <div><p className="font-semibold">{r.name}</p><p className="text-sm text-gray-500">{r.prn} · {r.department_code} · Sem {r.semester}</p></div></div>
          <p className="text-xs text-gray-500">{new Date(r.created_at).toLocaleDateString()}</p>
          {r.rejection_reason && <p className="text-sm">Remarks: {r.rejection_reason}</p>}{actions(r)}
        </article>)}</div>
        <div className="hidden md:block table-container"><table className="table w-full"><thead><tr>
          {status === 'pending' && <th>Select</th>}<th>Student</th><th>Department</th><th>Request date</th><th>Remarks</th><th>Actions</th>
        </tr></thead><tbody>{rows.map(r => <tr key={r.user_id}>
          {status === 'pending' && <td><input type="checkbox" aria-label={`Select ${r.name}`} checked={!!selected[r.user_id]} onChange={e => toggle(r, e.target.checked)}/></td>}
          <td><p className="font-semibold">{r.name}</p><p className="text-xs text-gray-500">{r.prn} · {r.student_code}</p></td>
          <td>{r.department_name || r.department_code} · Sem {r.semester}</td><td>{new Date(r.created_at).toLocaleDateString()}</td>
          <td className="whitespace-normal">{r.rejection_reason || '—'}</td><td>{actions(r)}</td>
        </tr>)}</tbody></table></div>
        <Pagination page={page} total={data?.total || 0} limit={20} onChange={setPage}/>
      </>}
    </div>
    <Modal isOpen={!!preview} onClose={() => setPreview(null)} title="Student profile" size="lg">
      {preview && <div className="space-y-4"><dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {Object.entries({ Name: preview.name, PRN: preview.prn, 'Student ID': preview.student_code, Username: preview.username,
          Department: preview.department_name || preview.department_code, Semester: preview.semester, Course: preview.class_course,
          Division: preview.division, Gender: preview.gender, 'Admission number': preview.admission_number, 'Chest number': preview.chest_number,
          Phone: preview.phone, Email: preview.email, Status: status, 'Requested': new Date(preview.created_at).toLocaleString(),
          'Decided': preview.decided_at && new Date(preview.decided_at).toLocaleString(), Remarks: preview.rejection_reason,
        }).map(([label, value]) => <div key={label}><dt className="text-xs text-gray-500">{label}</dt><dd className="break-words font-medium">{value || '—'}</dd></div>)}
      </dl>{status === 'pending' && <div className="flex gap-2">
        <button type="button" className="btn-primary" onClick={() => ask('approved', [preview])}>Approve</button>
        <button type="button" className="btn-danger" onClick={() => ask('rejected', [preview])}>Reject</button>
      </div>}</div>}
    </Modal>
    <Modal isOpen={!!rejectItems} onClose={() => setRejectItems(null)} title="Rejection remarks" size="sm">
      <label className="form-label" htmlFor="account-reason">Reason (at least 5 characters)</label>
      <textarea id="account-reason" className="form-input" rows={4} maxLength={300} value={reason} onChange={e => setReason(e.target.value)}/>
      <button type="button" className="btn-danger mt-3" disabled={reason.trim().length < 5} onClick={() => {
        setAction({ status: 'rejected', items: rejectItems || [], reason: reason.trim() }); setRejectItems(null);
      }}>Continue</button>
    </Modal>
    <ConfirmDialog isOpen={!!action} onClose={() => setAction(null)} onConfirm={() => action && mutation.mutate(action)}
      title={action?.status === 'approved' ? 'Approve student accounts' : 'Reject student request'}
      message={`${action?.status === 'approved' ? 'Approve' : 'Reject'} ${action?.items.length || 0} request(s)? ${action?.reason || ''}`}
      confirmLabel="Confirm" variant={action?.status === 'approved' ? 'warning' : 'danger'} isLoading={mutation.isPending}/>
  </div>;
}
