import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';
import { Judge } from '../../types';
import { X, UserPlus, Trash2, KeyRound, Eye, EyeOff } from 'lucide-react';
import toast from 'react-hot-toast';
import { FilterPanel, FilterConfig } from '../../components/ui/FilterPanel';
import { ExportMenu } from '../../components/ui/ExportMenu';
import { useDialogA11y } from '../../hooks/useDialogA11y';
import { exportToExcel, exportToPDF } from '../../lib/exportUtils';

function validateJudgePassword(password: string, confirmPassword: string): string | null {
  if (!password) return 'Password is required';
  if (password.length < 12 || password.length > 128) return 'Password must be between 12 and 128 characters';
  if (new TextEncoder().encode(password).length > 72) return 'Password must not exceed 72 UTF-8 bytes';
  if (!/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password)) {
    return 'Password must include uppercase, lowercase, and numeric characters';
  }
  if (password !== confirmPassword) return 'Passwords do not match';
  return null;
}

function JudgeModal({ onClose, existing }: { onClose: () => void; existing?: Judge }) {
  useDialogA11y(true, onClose);
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<'new' | 'existing'>('new');
  const [form, setForm] = useState({
    name: existing?.name || '', email: existing?.email || '', phone: existing?.phone || '', username: existing?.username || '', user_id: '', password: ''
  });
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [formError, setFormError] = useState('');

  const { data: availableUsers } = useQuery({ queryKey: ['available-users'], queryFn: async () => (await api.get('/judges/available-users')).data, enabled: !existing });

  const mut = useMutation({
    mutationFn: async () => {
      if (existing) {
        return (await api.put(`/judges/${existing.id}`, {
          name: form.name,
          email: form.email,
          phone: form.phone,
          username: form.username,
        })).data;
      }
      const payload = mode === 'existing'
        ? {
            user_id: form.user_id,
            name: form.name,
            email: form.email,
            phone: form.phone,
          }
        : {
            name: form.name,
            username: form.username,
            email: form.email,
            phone: form.phone,
            password: form.password,
          };
      return (await api.post('/judges', payload)).data;
    },
    onSuccess: () => {
      toast.success(existing ? 'Judge updated!' : 'Judge created!');
      queryClient.invalidateQueries({ queryKey: ['judges'] });
      onClose();
    },
    onError: (err: any) => {
      const msg = err.response?.data?.error || 'Failed';
      setFormError(msg);
      toast.error(msg);
    }
  });

  const handleSave = () => {
    setFormError('');
    if (!existing && mode === 'new') {
      const pwError = validateJudgePassword(form.password, confirmPassword);
      if (pwError) {
        setFormError(pwError);
        return;
      }
    }
    mut.mutate();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2.5 sm:p-4 animate-fade-in" role="dialog" aria-modal="true" aria-label={existing ? 'Edit Judge' : 'Add Judge'} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-md flex flex-col max-h-[90dvh] animate-modal-in overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3.5 sm:px-6 sm:py-5 border-b shrink-0">
          <h2 className="text-lg sm:text-xl font-bold">{existing ? 'Edit Judge' : 'Add Judge'}</h2>
          <button type="button" onClick={onClose} aria-label="Close modal" className="p-2 hover:bg-gray-100 rounded-lg"><X size={20} /></button>
        </div>
        
        {!existing && (
          <div className="flex border-b">
            <button type="button" className={`flex-1 py-3 text-sm font-medium ${mode === 'new' ? 'text-blue-600 border-b-2 border-blue-600' : 'text-gray-500'}`} onClick={() => { setMode('new'); setFormError(''); setForm({ ...form, user_id: '', username: '' }); }}>Create New User</button>
            <button type="button" className={`flex-1 py-3 text-sm font-medium ${mode === 'existing' ? 'text-blue-600 border-b-2 border-blue-600' : 'text-gray-500'}`} onClick={() => { setMode('existing'); setFormError(''); }}>Select Existing User</button>
          </div>
        )}

        <div className="p-6 space-y-4 overflow-y-auto">
          {formError && (
            <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
              {formError}
            </div>
          )}

          {!existing && mode === 'existing' && (
            <div>
              <label htmlFor="judge-existing-user" className="form-label">Select User *</label>
              <select id="judge-existing-user" className="form-input" value={form.user_id} onChange={e => {
                const u = availableUsers?.find((u: any) => u.id.toString() === e.target.value);
                setForm({...form, user_id: e.target.value, name: u?.name || '', email: u?.email || '', username: u?.username || ''});
              }}>
                <option value="">-- Select a User --</option>
                {availableUsers?.map((u: any) => <option key={u.id} value={u.id}>{u.username} ({u.email || 'No email'})</option>)}
              </select>
            </div>
          )}

          <div><label htmlFor="judge-modal-name" className="form-label">Full Name *</label><input id="judge-modal-name" className="form-input" value={form.name} onChange={e => setForm({...form, name: e.target.value})} /></div>
          
          {(!existing && mode === 'existing') ? null : (
            <div><label htmlFor="judge-modal-username" className="form-label">Username *</label><input id="judge-modal-username" className="form-input" value={form.username} onChange={e => setForm({...form, username: e.target.value})} disabled={existing !== undefined} /></div>
          )}

          {!existing && mode === 'new' && (
            <>
              <div>
                <label htmlFor="judge-modal-password" className="form-label">Initial Password *</label>
                <div className="relative">
                  <input
                    id="judge-modal-password"
                    type={showPassword ? 'text' : 'password'}
                    className="form-input pr-10"
                    value={form.password}
                    onChange={e => setForm({...form, password: e.target.value})}
                    placeholder="Minimum 12 characters"
                    autoComplete="new-password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(v => !v)}
                    aria-label={showPassword ? 'Hide initial password' : 'Show initial password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-700"
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                <p className="text-xs text-gray-500 mt-1">12–128 characters (max 72 bytes), including uppercase, lowercase, and a number.</p>
              </div>
              <div>
                <label htmlFor="judge-modal-confirm-password" className="form-label">Confirm Password *</label>
                <div className="relative">
                  <input
                    id="judge-modal-confirm-password"
                    type={showConfirm ? 'text' : 'password'}
                    className="form-input pr-10"
                    value={confirmPassword}
                    onChange={e => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter initial password"
                    autoComplete="new-password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirm(v => !v)}
                    aria-label={showConfirm ? 'Hide confirm password' : 'Show confirm password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-700"
                  >
                    {showConfirm ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>
            </>
          )}
          
          <div><label htmlFor="judge-modal-email" className="form-label">Email</label><input id="judge-modal-email" type="email" className="form-input" value={form.email} onChange={e => setForm({...form, email: e.target.value})} /></div>
          <div><label htmlFor="judge-modal-phone" className="form-label">Phone</label><input id="judge-modal-phone" className="form-input" value={form.phone} onChange={e => setForm({...form, phone: e.target.value})} /></div>
        </div>
        <div className="flex gap-3 p-6 border-t">
          <button type="button" onClick={onClose} className="flex-1 btn-secondary">Cancel</button>
          <button
            type="button"
            onClick={handleSave}
            disabled={
              !form.name.trim() ||
              (!existing && mode === 'existing' ? !form.user_id : !form.username.trim()) ||
              (!existing && mode === 'new' && (!form.password || !confirmPassword)) ||
              mut.isPending
            }
            className="flex-1 btn-primary"
          >
            {mut.isPending ? 'Saving...' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}

function ResetJudgePasswordModal({ judge, onClose }: { judge: Judge; onClose: () => void }) {
  useDialogA11y(true, onClose);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [formError, setFormError] = useState('');

  const mut = useMutation({
    mutationFn: () => api.post(`/judges/${judge.id}/reset-password`, { password }),
    onSuccess: () => {
      toast.success(`Password updated for ${judge.name}`);
      onClose();
    },
    onError: (err: any) => {
      const msg = err.response?.data?.error || 'Failed to reset password';
      setFormError(msg);
      toast.error(msg);
    }
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const pwError = validateJudgePassword(password, confirmPassword);
    if (pwError) {
      setFormError(pwError);
      return;
    }
    mut.mutate();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2.5 sm:p-4 animate-fade-in" role="dialog" aria-modal="true" aria-label={`Reset password for ${judge.name}`} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form onSubmit={handleSubmit} className="bg-white rounded-2xl shadow-xl w-full max-w-md flex flex-col max-h-[90dvh] animate-modal-in overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3.5 sm:px-6 sm:py-5 border-b shrink-0">
          <div className="min-w-0">
            <h2 className="text-lg sm:text-xl font-bold">Reset Judge Password</h2>
            <p className="text-xs text-gray-500 mt-0.5 truncate">{judge.name} (@{judge.username})</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close modal" className="p-2 hover:bg-gray-100 rounded-lg shrink-0"><X size={20} /></button>
        </div>
        <div className="p-4 sm:p-6 space-y-4 mobile-modal-scroll">
          {formError && (
            <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
              {formError}
            </div>
          )}
          <div>
            <label htmlFor="reset-judge-password" className="form-label">New Password *</label>
            <div className="relative">
              <input
                id="reset-judge-password"
                type={showPassword ? 'text' : 'password'}
                className="form-input pr-10"
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="Minimum 12 characters"
                autoComplete="new-password"
              />
              <button
                type="button"
                onClick={() => setShowPassword(v => !v)}
                aria-label={showPassword ? 'Hide new password' : 'Show new password'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-700"
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
            <p className="text-xs text-gray-500 mt-1">12–128 characters (max 72 bytes), including uppercase, lowercase, and a number.</p>
          </div>
          <div>
            <label htmlFor="reset-judge-confirm-password" className="form-label">Confirm New Password *</label>
            <div className="relative">
              <input
                id="reset-judge-confirm-password"
                type={showConfirm ? 'text' : 'password'}
                className="form-input pr-10"
                value={confirmPassword}
                onChange={e => setConfirmPassword(e.target.value)}
                placeholder="Re-enter new password"
                autoComplete="new-password"
              />
              <button
                type="button"
                onClick={() => setShowConfirm(v => !v)}
                aria-label={showConfirm ? 'Hide confirm new password' : 'Show confirm new password'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-700"
              >
                {showConfirm ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>
        </div>
        <div className="flex gap-3 p-6 border-t">
          <button type="button" onClick={onClose} className="flex-1 btn-secondary">Cancel</button>
          <button type="submit" disabled={!password || !confirmPassword || mut.isPending} className="flex-1 btn-primary">
            {mut.isPending ? 'Updating...' : 'Update Password'}
          </button>
        </div>
      </form>
    </div>
  );
}

function AssignEventsModal({ judge, onClose }: { judge: Judge; onClose: () => void }) {
  useDialogA11y(true, onClose);
  const queryClient = useQueryClient();
  const { data: events, isLoading } = useQuery({ queryKey: ['events'], queryFn: async () => (await api.get('/events')).data });
  const [selectedIds, setSelectedIds] = useState<number[]>(
    judge.assigned_events?.map((e: any) => Number(e.event_id ?? e.id)).filter((n: number) => Number.isInteger(n) && n > 0) || []
  );

  const mut = useMutation({
    mutationFn: () => api.post(`/judges/${judge.id}/assignments`, { eventIds: selectedIds }),
    onSuccess: () => {
      toast.success('Assignments updated');
      queryClient.invalidateQueries({ queryKey: ['judges'] });
      onClose();
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed')
  });

  const toggle = (id: number) => {
    if (selectedIds.includes(id)) setSelectedIds(selectedIds.filter(x => x !== id));
    else setSelectedIds([...selectedIds, id]);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2.5 sm:p-4 animate-fade-in" role="dialog" aria-modal="true" aria-label="Assign Events" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg flex flex-col max-h-[90dvh] animate-modal-in overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3.5 sm:px-6 sm:py-5 border-b shrink-0">
          <h2 className="text-lg sm:text-xl font-bold min-w-0 break-words">Assign Events for {judge.name}</h2>
          <button type="button" onClick={onClose} aria-label="Close modal" className="p-2 hover:bg-gray-100 rounded-lg shrink-0"><X size={20} /></button>
        </div>
        <div className="p-4 sm:p-6 mobile-modal-scroll flex-1">
          {isLoading ? <LoadingSpinner /> : (
            <div className="space-y-2">
              {events?.filter((e: any) => e.status !== 'completed' && e.status !== 'cancelled').map((e: any) => (
                <label key={e.id} className="flex items-center gap-3 p-3 border rounded-xl hover:bg-gray-50 cursor-pointer">
                  <input type="checkbox" className="w-5 h-5 rounded border-gray-300 text-blue-600 focus:ring-blue-500" 
                    checked={selectedIds.includes(e.id)} onChange={() => toggle(e.id)} />
                  <div>
                    <p className="font-semibold">{e.name}</p>
                    <p className="text-xs text-gray-500">{e.category_name} &bull; {e.status}</p>
                  </div>
                </label>
              ))}
              {!events?.length && <p className="text-gray-500">No active events found.</p>}
            </div>
          )}
        </div>
        <div className="flex gap-3 p-6 border-t">
          <button onClick={onClose} className="flex-1 btn-secondary">Cancel</button>
          <button onClick={() => mut.mutate()} disabled={mut.isPending} className="flex-1 btn-primary">{mut.isPending ? 'Saving...' : 'Save Assignments'}</button>
        </div>
      </div>
    </div>
  );
}

export function JudgesPage() {
  const [showModal, setShowModal] = useState<{ show: boolean, edit?: Judge }>({ show: false });
  const [assignModal, setAssignModal] = useState<{ show: boolean, judge?: Judge }>({ show: false });
  const [resetPwModal, setResetPwModal] = useState<{ show: boolean, judge?: Judge }>({ show: false });
  const [search, setSearch] = useState('');
  const [activeFilters, setActiveFilters] = useState<Record<string, string>>({});
  
  const queryClient = useQueryClient();
  
  const queryParams = { search, status: activeFilters.status };
  const { data: judges, isLoading, isError, refetch } = useQuery({ queryKey: ['judges', queryParams], queryFn: async () => (await api.get('/judges', { params: queryParams })).data });

  const deactivateMut = useMutation({
    mutationFn: (id: number) => api.delete(`/judges/${id}`),
    onSuccess: () => { toast.success('Judge deactivated'); queryClient.invalidateQueries({ queryKey: ['judges'] }); },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to deactivate')
  });

  const filterConfig: FilterConfig[] = [
    { key: 'status', label: 'Status', options: [
      { label: 'Active', value: 'active' }, { label: 'Inactive', value: 'inactive' }
    ]}
  ];

  const exportColumns = [
    { header: 'ID', key: 'id' },
    { header: 'Name', key: 'name' },
    { header: 'Username', key: 'username' },
    { header: 'Email', key: 'email' },
    { header: 'Phone', key: 'phone' },
    { header: 'Active', key: 'is_active' }
  ];

  const getFilterSubtitle = () => {
    const parts = [];
    if (search) parts.push(`Search: ${search}`);
    if (activeFilters.status) parts.push(`Status: ${activeFilters.status}`);
    return parts.join(' | ') || 'All Judges';
  };

  if (isLoading) return <LoadingSpinner />;
  if (isError) return (
    <div className="card text-center py-8 space-y-3">
      <p className="text-red-600 font-medium">Failed to load judges. Please try again.</p>
      <button onClick={() => refetch()} className="btn-secondary btn-sm">Retry</button>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <h2 className="text-2xl font-bold">Judges</h2>
        <div className="flex flex-wrap gap-2">
          <ExportMenu
            onExportExcel={() => exportToExcel(judges || [], exportColumns, 'Filtered_Judges')}
            onExportPDF={() => exportToPDF(judges || [], exportColumns, 'Filtered_Judges', 'Judges Report', getFilterSubtitle())}
          />
          <button onClick={() => setShowModal({ show: true })} className="btn-primary flex items-center gap-2"><UserPlus size={16} /> Add Judge</button>
        </div>
      </div>

      <FilterPanel 
        search={search}
        onSearchChange={setSearch}
        filters={filterConfig}
        activeFilters={activeFilters}
        onFilterChange={(k, v) => setActiveFilters(prev => ({...prev, [k]: v}))}
        onClearFilters={() => { setActiveFilters({}); setSearch(''); }}
        totalResults={judges?.length}
        searchPlaceholder="Search judge name, username, email, phone..."
      />

      <div className="card !p-0">
        <div className="table-container border-0 rounded-none">
          <table className="table">
            <thead><tr><th>Name</th><th>Username</th><th>Email</th><th>Events Assigned</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {judges?.map((j: Judge) => (
                <tr key={j.id}>
                  <td className="font-medium">{j.name}</td>
                  <td>{j.username}</td>
                  <td>{j.email || '-'}</td>
                  <td>{j.assigned_events?.length || 0}</td>
                  <td><span className={`badge ${j.is_active ? 'badge-green' : 'badge-red'}`}>{j.is_active ? 'Active' : 'Inactive'}</span></td>
                  <td>
                    <div className="flex gap-2">
                      <button onClick={() => setAssignModal({ show: true, judge: j })} className="btn-sm btn-primary">Assign Events</button>
                      <button onClick={() => setShowModal({ show: true, edit: j })} className="btn-sm btn-secondary">Edit</button>
                      <button type="button" onClick={() => setResetPwModal({ show: true, judge: j })} className="btn-sm btn-secondary inline-flex items-center gap-1" aria-label={`Reset password for ${j.name}`}><KeyRound size={14}/> Password</button>
                      <button type="button" onClick={() => { if(confirm(`Deactivate judge ${j.name}?`)) deactivateMut.mutate(j.id); }} disabled={!j.is_active} aria-label={`Deactivate ${j.name}`} className="btn-sm btn-danger"><Trash2 size={14}/></button>
                    </div>
                  </td>
                </tr>
              ))}
              {!judges?.length && <tr><td colSpan={6} className="text-center py-8 text-gray-500">No judges found.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {showModal.show && <JudgeModal onClose={() => setShowModal({ show: false })} existing={showModal.edit} />}
      {assignModal.show && assignModal.judge && <AssignEventsModal onClose={() => setAssignModal({ show: false })} judge={assignModal.judge} />}
      {resetPwModal.show && resetPwModal.judge && <ResetJudgePasswordModal onClose={() => setResetPwModal({ show: false })} judge={resetPwModal.judge} />}
    </div>
  );
}
