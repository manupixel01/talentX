import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, UserRound, Check, X, Save } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../lib/api';
import { useAuthStore } from '../store/authStore';
import { LoadingSpinner } from '../components/ui/LoadingSpinner';
import { Modal } from '../components/ui/Modal';

type PendingStudent = { user_id: number; username: string; student_id: number; student_code: string; prn: string; name: string; department_code: string; department_name: string; semester: number; phone?: string; email?: string };

export default function TutorAccountPage({ section = 'profile' }: { section?: 'profile' | 'password' | 'approvals' }) {
  const queryClient = useQueryClient();
  const { updateUser } = useAuthStore();
  const tab = section;
  const [rejectStudent, setRejectStudent] = useState<PendingStudent | null>(null);
  const [reason, setReason] = useState('');
  const [profile, setProfile] = useState({ name: '', email: '', phone: '' });
  const [passwords, setPasswords] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const {
    data: profileData,
    isLoading: profileLoading,
    isError: profileError,
    refetch: refetchProfile,
  } = useQuery({
    queryKey: ['tutor-profile'],
    queryFn: async () => (await api.get('/tutors/my/profile')).data,
  });

  useEffect(() => {
    if (profileData) {
      setProfile({
        name: profileData.name || '',
        email: profileData.email || '',
        phone: profileData.phone || '',
      });
    }
  }, [profileData]);

  const {
    data: requests,
    isLoading: requestsLoading,
    isError: requestsError,
    refetch: refetchRequests,
  } = useQuery({
    queryKey: ['tutor-student-approvals'],
    queryFn: async () => (await api.get('/tutors/my/student-approval-requests')).data as PendingStudent[],
    enabled: tab === 'approvals',
  });
  const saveProfile = useMutation({
    mutationFn: async () => (await api.put('/tutors/my/profile', profile)).data,
    onSuccess: () => { updateUser({ name: profile.name }); toast.success('Profile updated'); queryClient.invalidateQueries({ queryKey: ['tutor-profile'] }); },
    onError: (e: any) => toast.error(e.response?.data?.error || 'Could not update profile')
  });
  const changePassword = useMutation({
    mutationFn: async () => api.post('/auth/change-password', { currentPassword: passwords.currentPassword, newPassword: passwords.newPassword }),
    onSuccess: () => { setPasswords({ currentPassword: '', newPassword: '', confirm: '' }); toast.success('Password changed successfully'); },
    onError: (e: any) => toast.error(e.response?.data?.error || 'Could not change password')
  });
  const decide = useMutation({
    mutationFn: async ({ id, status, reason }: { id: number; status: 'approved' | 'rejected'; reason?: string }) => api.put(`/tutors/my/student-approval-requests/${id}`, { status, reason }),
    onSuccess: (_data, variables) => { setRejectStudent(null); setReason(''); queryClient.invalidateQueries({ queryKey: ['pending-counts'] }); toast.success(variables.status === 'approved' ? 'Student approved' : 'Student rejected'); queryClient.invalidateQueries({ queryKey: ['tutor-student-approvals'] }); queryClient.invalidateQueries({ queryKey: ['students'] }); },
    onError: (e: any) => toast.error(e.response?.data?.error || 'Could not update request')
  });
  if (tab === 'profile' && profileLoading) return <LoadingSpinner />;
  if (tab === 'profile' && profileError) return (
    <div className="card text-center py-8 space-y-3 max-w-4xl">
      <p className="text-red-600 font-medium">Failed to load tutor profile. Please try again.</p>
      <button type="button" onClick={() => refetchProfile()} className="btn-secondary btn-sm">Retry</button>
    </div>
  );
  return <div className="space-y-5 max-w-4xl">
    <div><h2 className="text-2xl font-bold">Tutor Account</h2><p className="text-sm text-gray-500 mt-1">Manage your profile, password and department student registrations.</p></div>
    {tab === 'profile' && <form className="card space-y-4" onSubmit={e => { e.preventDefault(); saveProfile.mutate(); }}>
      <h3 className="font-semibold">My Profile</h3>
      <div><label htmlFor="tutor-profile-name" className="form-label">Full name *</label><input id="tutor-profile-name" className="form-input" required value={profile.name} onChange={e => setProfile({ ...profile, name: e.target.value })}/></div>
      <div><label htmlFor="tutor-profile-email" className="form-label">Email</label><input id="tutor-profile-email" className="form-input" type="email" value={profile.email} onChange={e => setProfile({ ...profile, email: e.target.value })}/></div>
      <div><label htmlFor="tutor-profile-phone" className="form-label">Phone</label><input id="tutor-profile-phone" className="form-input" value={profile.phone} onChange={e => setProfile({ ...profile, phone: e.target.value })}/></div>
      <button type="submit" className="btn-primary inline-flex items-center gap-2" disabled={saveProfile.isPending}><Save size={16}/> {saveProfile.isPending ? 'Saving...' : 'Save Profile'}</button>
    </form>}
    {tab === 'password' && <form className="card space-y-4 max-w-xl" onSubmit={e => {
      e.preventDefault();
      if (passwords.newPassword.length < 6 || passwords.newPassword.length > 128) return toast.error('New password must be between 6 and 128 characters');
      if (new TextEncoder().encode(passwords.newPassword).length > 72) return toast.error('New password must not exceed 72 UTF-8 bytes');
      if (passwords.newPassword === passwords.currentPassword) return toast.error('New password must differ from current password');
      if (passwords.newPassword !== passwords.confirm) return toast.error('Passwords do not match');
      changePassword.mutate();
    }}>
      <h3 className="font-semibold">Change Password</h3>
      <div><label htmlFor="tutor-current-pw" className="form-label">Current password</label><input id="tutor-current-pw" required type="password" autoComplete="current-password" className="form-input" value={passwords.currentPassword} onChange={e => setPasswords({ ...passwords, currentPassword: e.target.value })}/></div>
      <div><label htmlFor="tutor-new-pw" className="form-label">New password (minimum 6 characters)</label><input id="tutor-new-pw" required minLength={6} maxLength={128} type="password" autoComplete="new-password" className="form-input" value={passwords.newPassword} onChange={e => setPasswords({ ...passwords, newPassword: e.target.value })}/></div>
      <div><label htmlFor="tutor-confirm-pw" className="form-label">Confirm new password</label><input id="tutor-confirm-pw" required type="password" autoComplete="new-password" className="form-input" value={passwords.confirm} onChange={e => setPasswords({ ...passwords, confirm: e.target.value })}/></div>
      <button type="submit" className="btn-primary inline-flex items-center gap-2" disabled={changePassword.isPending}><KeyRound size={16}/> {changePassword.isPending ? 'Updating...' : 'Change Password'}</button>
    </form>}
    {tab === 'approvals' && <div className="card space-y-4">
      <div><h3 className="font-semibold">Pending Student Registrations</h3><p className="text-sm text-gray-500">Only requests from your assigned department are shown.</p></div>
      {requestsLoading ? <LoadingSpinner/> : requestsError ? (
        <div className="text-center py-6 space-y-2">
          <p className="text-sm text-red-600 font-medium">Failed to load pending approvals.</p>
          <button type="button" onClick={() => refetchRequests()} className="btn-secondary btn-sm">Retry</button>
        </div>
      ) : requests?.length ? requests.map(s => <div key={s.user_id} className="border rounded-xl p-4 flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
        <div><p className="font-semibold">{s.name}</p><p className="text-sm text-gray-600">PRN: {s.prn} · Semester {s.semester}</p><p className="text-xs text-gray-500">{s.student_code} · {s.email || s.phone || s.username}</p></div>
        <div className="flex gap-2"><button type="button" disabled={decide.isPending} onClick={() => decide.mutate({ id: s.user_id, status: 'approved' })} className="btn-sm btn-primary inline-flex items-center gap-1"><Check size={14}/> Approve</button><button type="button" disabled={decide.isPending} onClick={() => { setReason(''); setRejectStudent(s); }} className="btn-sm btn-danger inline-flex items-center gap-1"><X size={14}/> Reject</button></div>
      </div>) : <p className="text-sm text-gray-500 py-6 text-center">No pending registrations for your department.</p>}
    </div>}
    <Modal isOpen={!!rejectStudent} onClose={() => { if (!decide.isPending) setRejectStudent(null); }} title="Reject student request" size="sm">
      <div className="space-y-3">
        <p>Enter rejection remarks for {rejectStudent?.name}.</p>
        <label className="form-label" htmlFor="tutor-rejection-reason">Reason (at least 5 characters)</label>
        <textarea id="tutor-rejection-reason" className="form-input" rows={3} maxLength={300} value={reason} onChange={e => setReason(e.target.value)}/>
        <button type="button" className="btn-danger" disabled={decide.isPending || reason.trim().length < 5}
          onClick={() => rejectStudent && decide.mutate({ id: rejectStudent.user_id, status: 'rejected', reason: reason.trim() })}>Confirm rejection</button>
      </div>
    </Modal>
  </div>;
}
