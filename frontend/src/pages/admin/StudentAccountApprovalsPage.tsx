import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle, XCircle, Clock, RefreshCw } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../lib/api';

type Request = {
  user_id: number; username: string; created_at: string; student_id: number;
  student_code: string; prn: string; name: string; department_code: string;
  department_name: string; semester: number; phone?: string; email?: string;
};

export function StudentAccountApprovalsPage() {
  const qc = useQueryClient();
  const { data = [], isLoading, isError, refetch } = useQuery<Request[]>({
    queryKey: ['student-account-approvals'],
    queryFn: async () => (await api.get('/auth/student-approval-requests')).data,
  });
  const decision = useMutation({
    mutationFn: ({ userId, status }: { userId: number; status: 'approved' | 'rejected' }) =>
      api.put(`/auth/student-approval-requests/${userId}`, { status }),
    onSuccess: (_r, vars) => {
      toast.success(vars.status === 'approved' ? 'Student account approved' : 'Student request rejected');
      qc.invalidateQueries({ queryKey: ['student-account-approvals'] });
      qc.invalidateQueries({ queryKey: ['students'] });
      qc.invalidateQueries({ queryKey: ['pending-counts'] });
    },
    onError: (e: any) => toast.error(e.response?.data?.error || 'Could not update request'),
  });

  if (isLoading) return <div className="p-8 text-center">Loading student requests…</div>;
  if (isError) return <div className="card p-6 text-red-600">Could not load requests. <button onClick={() => refetch()} className="underline">Try again</button></div>;

  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-2xl font-bold">Student Account Requests</h2><p className="text-sm text-gray-500">Approve student accounts before they can sign in.</p></div>
      <button onClick={() => refetch()} className="btn-secondary flex items-center gap-2"><RefreshCw size={16}/> Refresh</button>
    </div>
    <div className="flex items-center gap-2 text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-xl p-3"><Clock size={18} className="shrink-0"/> <span>{data.length} request(s) waiting for review</span></div>
    <div className="card !p-0 overflow-hidden">
      {data.length === 0 ? <div className="p-10 text-center text-gray-500">No pending student requests.</div> :
      <>
        <div className="md:hidden divide-y divide-gray-100">
          {data.map(r => (
            <article key={r.user_id} className="p-4 space-y-2.5">
              <div>
                <p className="font-semibold text-gray-900 break-words">{r.name}</p>
                <p className="text-xs text-gray-500">{r.username} · {r.student_code}</p>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs text-gray-600">
                <span>PRN: <strong className="font-mono">{r.prn}</strong></span>
                <span>Sem: <strong>{r.semester}</strong></span>
                <span className="col-span-2">Dept: <strong>{r.department_name || r.department_code}</strong></span>
                {(r.phone || r.email) && <span className="col-span-2 break-all">{r.phone || '—'}{r.email ? ` · ${r.email}` : ''}</span>}
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1">
                <button disabled={decision.isPending} onClick={() => decision.mutate({userId:r.user_id,status:'approved'})} className="btn-sm btn-primary flex items-center justify-center gap-1"><CheckCircle size={14}/> Approve</button>
                <button disabled={decision.isPending} onClick={() => { if (window.confirm(`Reject registration for ${r.name}?`)) decision.mutate({userId:r.user_id,status:'rejected'}); }} className="btn-sm btn-danger flex items-center justify-center gap-1"><XCircle size={14}/> Reject</button>
              </div>
            </article>
          ))}
        </div>
        <div className="hidden md:block table-container border-0 rounded-none"><table className="table w-full"><thead><tr><th>Student</th><th>PRN</th><th>Department</th><th>Semester</th><th>Contact</th><th>Actions</th></tr></thead><tbody>
          {data.map(r => <tr key={r.user_id}>
            <td><div className="font-semibold">{r.name}</div><div className="text-xs text-gray-500">{r.username} · {r.student_code}</div></td>
            <td>{r.prn}</td><td>{r.department_name || r.department_code}</td><td>{r.semester}</td>
            <td className="text-sm">{r.phone || '—'}<br/>{r.email || ''}</td>
            <td><div className="flex gap-2">
              <button disabled={decision.isPending} onClick={() => decision.mutate({userId:r.user_id,status:'approved'})} className="btn-sm btn-primary flex items-center gap-1"><CheckCircle size={14}/> Approve</button>
              <button disabled={decision.isPending} onClick={() => { if (window.confirm(`Reject registration for ${r.name}?`)) decision.mutate({userId:r.user_id,status:'rejected'}); }} className="btn-sm btn-danger flex items-center gap-1"><XCircle size={14}/> Reject</button>
            </div></td>
          </tr>)}
        </tbody></table></div>
      </>}
    </div>
  </div>;
}
