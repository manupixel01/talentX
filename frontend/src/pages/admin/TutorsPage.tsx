import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UserPlus, UserX, Pencil, X, UserCheck } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../lib/api';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';

type Department = { code: string; name: string };
type Tutor = { id: number; name: string; username: string; email?: string; phone?: string; department_code: string; department_name: string; is_active: number };

export function TutorsPage() {
  const queryClient = useQueryClient();
  const [showForm, setShowForm] = useState(false);
  const [editingTutor, setEditingTutor] = useState<Tutor | null>(null);
  const [form, setForm] = useState({ name: '', username: '', email: '', phone: '', department_code: '', password: '' });
  const { data: tutors, isLoading, isError, refetch } = useQuery({ queryKey: ['tutors'], queryFn: async () => (await api.get('/tutors')).data as Tutor[] });
  const { data: departments } = useQuery({ queryKey: ['tutor-departments'], queryFn: async () => (await api.get('/tutors/departments')).data as Department[] });
  const create = useMutation({
    mutationFn: async () => (await api.post('/tutors', form)).data,
    onSuccess: (result) => {
      toast.success(`Tutor created. Username: ${result.username}`);
      setForm({ name: '', username: '', email: '', phone: '', department_code: '', password: '' });
      setShowForm(false);
      queryClient.invalidateQueries({ queryKey: ['tutors'] });
    },
    onError: (error: any) => toast.error(error.response?.data?.error || 'Could not create tutor')
  });
  const update = useMutation({
    mutationFn: async () => (await api.put(`/tutors/${editingTutor!.id}`, {
      name: form.name, email: form.email, phone: form.phone, department_code: form.department_code
    })).data,
    onSuccess: () => {
      toast.success('Tutor details updated');
      setEditingTutor(null);
      setForm({ name: '', username: '', email: '', phone: '', department_code: '', password: '' });
      queryClient.invalidateQueries({ queryKey: ['tutors'] });
    },
    onError: (error: any) => toast.error(error.response?.data?.error || 'Could not update tutor')
  });
  const startEdit = (tutor: Tutor) => {
    setEditingTutor(tutor);
    setShowForm(false);
    setForm({ name: tutor.name || '', username: tutor.username || '', email: tutor.email || '', phone: tutor.phone || '', department_code: tutor.department_code || '', password: '' });
  };
  const reactivate = useMutation({
    mutationFn: (id: number) => api.put(`/tutors/${id}`, { is_active: true }),
    onSuccess: () => { toast.success('Tutor reactivated'); queryClient.invalidateQueries({ queryKey: ['tutors'] }); },
    onError: (error: any) => toast.error(error.response?.data?.error || 'Could not reactivate tutor')
  });
  const deactivate = useMutation({
    mutationFn: (id: number) => api.delete(`/tutors/${id}`),
    onSuccess: () => { toast.success('Tutor deactivated'); queryClient.invalidateQueries({ queryKey: ['tutors'] }); },
    onError: (error: any) => toast.error(error.response?.data?.error || 'Could not deactivate tutor')
  });
  if (isLoading) return <LoadingSpinner />;
  if (isError) return (
    <div className="card text-center py-8 space-y-3">
      <p className="text-red-600 font-medium">Failed to load tutors. Please try again.</p>
      <button onClick={() => refetch()} className="btn-secondary btn-sm">Retry</button>
    </div>
  );
  return <div className="space-y-6">
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
      <div><h2 className="text-2xl font-bold">Department Tutors</h2><p className="text-sm text-gray-500 mt-1">Create tutors and assign each account to a department.</p></div>
      <button onClick={() => { setEditingTutor(null); setShowForm(v => !v); setForm({ name: '', username: '', email: '', phone: '', department_code: '', password: '' }); }} className="btn-primary inline-flex items-center gap-2"><UserPlus size={16}/> Add Tutor</button>
    </div>
    {(showForm || editingTutor) && <form className="card grid grid-cols-1 sm:grid-cols-2 gap-4" onSubmit={e => { e.preventDefault(); editingTutor ? update.mutate() : create.mutate(); }}>
      <div className="sm:col-span-2 flex items-center justify-between"><h3 className="font-semibold">{editingTutor ? 'Edit Department Tutor' : 'Add Department Tutor'}</h3><button type="button" aria-label="Close form" onClick={() => { setShowForm(false); setEditingTutor(null); }} className="p-2 rounded-lg hover:bg-gray-100"><X size={18}/></button></div>
      <div><label htmlFor="tutor-name" className="form-label">Full name *</label><input id="tutor-name" className="form-input" required value={form.name} onChange={e => setForm({...form, name:e.target.value})}/></div>
      <div><label htmlFor="tutor-username" className="form-label">Username *</label><input id="tutor-username" className="form-input" required value={form.username} onChange={e => setForm({...form, username:e.target.value})} disabled={!!editingTutor}/>{editingTutor && <p className="text-xs text-gray-500 mt-1">Username cannot be changed here.</p>}</div>
      <div><label htmlFor="tutor-dept" className="form-label">Department *</label><select id="tutor-dept" className="form-input bg-white" required value={form.department_code} onChange={e => setForm({...form, department_code:e.target.value})}><option value="">Select department</option>{departments?.map(d => <option key={d.code} value={d.code}>{d.name} ({d.code})</option>)}</select></div>
      {!editingTutor && <div><label htmlFor="tutor-password" className="form-label">Password *</label><input id="tutor-password" className="form-input" type="password" autoComplete="new-password" minLength={6} required value={form.password} onChange={e => setForm({...form, password:e.target.value})}/></div>}
      <div><label htmlFor="tutor-email" className="form-label">Email</label><input id="tutor-email" className="form-input" type="email" value={form.email} onChange={e => setForm({...form, email:e.target.value})}/></div>
      <div><label htmlFor="tutor-phone" className="form-label">Phone</label><input id="tutor-phone" className="form-input" value={form.phone} onChange={e => setForm({...form, phone:e.target.value})}/></div>
      <div className="sm:col-span-2 flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={() => { setShowForm(false); setEditingTutor(null); }}>Cancel</button><button type="submit" className="btn-primary" disabled={create.isPending || update.isPending || !form.name.trim() || !form.username.trim() || !form.department_code}>{update.isPending ? 'Saving...' : create.isPending ? 'Creating...' : editingTutor ? 'Save Changes' : 'Create Tutor'}</button></div>
    </form>}
    <div className="card !p-0 overflow-hidden"><div className="table-container border-0 rounded-none"><table className="table"><thead><tr><th>Tutor</th><th>Username</th><th>Department</th><th>Contact</th><th>Status</th><th>Action</th></tr></thead><tbody>
      {tutors?.map(t => <tr key={t.id}><td className="font-medium">{t.name}</td><td>{t.username}</td><td>{t.department_name} ({t.department_code})</td><td>{t.email || t.phone || '-'}</td><td><span className={`badge ${t.is_active ? 'badge-green' : 'badge-red'}`}>{t.is_active ? 'Active' : 'Inactive'}</span></td><td><div className="flex flex-wrap gap-2"><button onClick={() => startEdit(t)} className="btn-sm btn-secondary inline-flex items-center gap-1"><Pencil size={14}/> Edit</button>{t.is_active ? <button disabled={deactivate.isPending} onClick={() => { if (confirm(`Deactivate tutor ${t.name}?`)) deactivate.mutate(t.id); }} className="btn-sm btn-danger inline-flex items-center gap-1"><UserX size={14}/> Deactivate</button> : <button disabled={reactivate.isPending} onClick={() => { if (confirm(`Reactivate tutor ${t.name}?`)) reactivate.mutate(t.id); }} className="btn-sm btn-primary inline-flex items-center gap-1"><UserCheck size={14}/> Reactivate</button>}</div></td></tr>)}
      {!tutors?.length && <tr><td colSpan={6} className="text-center py-8 text-gray-500">No tutors created yet.</td></tr>}
    </tbody></table></div></div>
  </div>;
}
