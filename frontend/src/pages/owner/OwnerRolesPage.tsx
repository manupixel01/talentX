import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Eye, EyeOff, KeyRound, Power, ShieldCheck, UserPlus, X } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../lib/api';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { formatDate } from '../../lib/utils';
import { useDialogA11y } from '../../hooks/useDialogA11y';
import { evaluateAdminPassword } from '../admin/AdminsPage';

interface PrivilegedUser {
  id: number;
  user_id: number;
  name: string;
  username: string;
  role: 'superadmin' | 'admin';
  email?: string | null;
  phone?: string | null;
  is_active: number;
  must_change_password?: number;
  created_at?: string;
}

function OneTimeTempModal({
  username,
  temporaryPassword,
  title,
  onClose,
}: {
  username: string;
  temporaryPassword: string;
  title: string;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  useDialogA11y(true, onClose);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(temporaryPassword);
      setCopied(true);
      toast.success('Temporary password copied');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Unable to copy automatically');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2.5 sm:p-4 animate-fade-in" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-md max-h-[90dvh] flex flex-col animate-modal-in overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3.5 sm:px-6 sm:py-5 border-b shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldCheck size={20} className="text-emerald-600 shrink-0" />
            <h2 className="text-base sm:text-lg font-bold break-words">{title}</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close modal" className="p-2 hover:bg-gray-100 rounded-lg shrink-0">
            <X size={20} />
          </button>
        </div>
        <div className="p-4 sm:p-6 space-y-4 mobile-modal-scroll flex-1">
          <p className="text-sm text-gray-600">
            Save this temporary password now. It will not be shown again, and the user will be required to change it on first login.
          </p>
          <div className="p-4 rounded-xl bg-gray-50 border border-gray-200 space-y-2">
            <div className="text-xs text-gray-500">
              Username: <span className="font-mono font-semibold text-gray-900">{username}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <code className="font-mono text-sm font-bold text-indigo-700 break-all">{temporaryPassword}</code>
              <button type="button" onClick={handleCopy} className="btn-secondary btn-sm shrink-0 inline-flex items-center gap-1">
                {copied ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>
        </div>
        <div className="p-6 border-t">
          <button type="button" onClick={onClose} className="btn-primary w-full">Done</button>
        </div>
      </div>
    </div>
  );
}

function PrivilegedUserModal({
  existing,
  onClose,
  onTemporaryCreated,
}: {
  existing?: PrivilegedUser;
  onClose: () => void;
  onTemporaryCreated: (info: { username: string; temporaryPassword: string; title: string }) => void;
}) {
  const queryClient = useQueryClient();
  useDialogA11y(true, onClose);
  const [passwordMode, setPasswordMode] = useState<'custom' | 'temporary'>('custom');
  const [showPw, setShowPw] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [form, setForm] = useState({
    name: existing?.name || '',
    username: existing?.username || '',
    role: existing?.role || ('admin' as 'admin' | 'superadmin'),
    email: existing?.email || '',
    phone: existing?.phone || '',
    password: '',
    confirmPassword: '',
  });
  const [formError, setFormError] = useState('');

  const mut = useMutation({
    mutationFn: async () => {
      if (existing) {
        return (
          await api.put(`/owner/privileged-users/${existing.id}`, {
            name: form.name,
            username: form.username,
            role: form.role,
            email: form.email,
            phone: form.phone,
          })
        ).data;
      }
      return (
        await api.post('/owner/privileged-users', {
          name: form.name,
          username: form.username,
          role: form.role,
          email: form.email,
          phone: form.phone,
          passwordMode,
          ...(passwordMode === 'custom'
            ? { password: form.password, confirmPassword: form.confirmPassword }
            : {}),
        })
      ).data;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['owner-privileged-users'] });
      queryClient.invalidateQueries({ queryKey: ['admins'] });
      toast.success(existing ? 'Account updated' : 'Account created');
      onClose();
      if (data?.temporary_password) {
        onTemporaryCreated({
          username: form.username.trim(),
          temporaryPassword: data.temporary_password,
          title: 'Account Created — Temporary Password',
        });
      }
    },
    onError: (err: any) => {
      const msg = err.response?.data?.error || 'Failed to save account';
      setFormError(msg);
      toast.error(msg);
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    if (!form.name.trim() || !form.username.trim()) {
      setFormError('Full name and username are required');
      return;
    }
    if (!existing && passwordMode === 'custom') {
      const evalRes = evaluateAdminPassword(form.password);
      if (!evalRes.valid) {
        setFormError(evalRes.error || 'Choose a stronger password');
        return;
      }
      if (form.password !== form.confirmPassword) {
        setFormError('Passwords do not match');
        return;
      }
    }
    mut.mutate();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2.5 sm:p-4 animate-fade-in" role="dialog" aria-modal="true" aria-label={existing ? 'Edit Privileged Account' : 'Create Superadmin / Admin'} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form onSubmit={handleSubmit} className="bg-white rounded-2xl shadow-xl w-full max-w-md flex flex-col max-h-[90dvh] animate-modal-in overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3.5 sm:px-6 sm:py-5 border-b shrink-0">
          <h2 className="text-lg sm:text-xl font-bold min-w-0 break-words">{existing ? 'Edit Privileged Account' : 'Create Superadmin / Admin'}</h2>
          <button type="button" onClick={onClose} aria-label="Close modal" className="p-2 hover:bg-gray-100 rounded-lg shrink-0">
            <X size={20} />
          </button>
        </div>
        <div className="p-4 sm:p-6 space-y-4 mobile-modal-scroll flex-1">
          {formError && (
            <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
              {formError}
            </div>
          )}
          <div>
            <label htmlFor="owner-acct-role" className="form-label">Role *</label>
            <select
              id="owner-acct-role"
              className="form-input"
              value={form.role}
              onChange={(e) => setForm({ ...form, role: e.target.value as 'admin' | 'superadmin' })}
            >
              <option value="admin">Admin</option>
              <option value="superadmin">Super Admin</option>
            </select>
          </div>
          <div>
            <label htmlFor="owner-acct-name" className="form-label">Full Name *</label>
            <input id="owner-acct-name" className="form-input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </div>
          <div>
            <label htmlFor="owner-acct-username" className="form-label">Username *</label>
            <input id="owner-acct-username" className="form-input" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required />
          </div>
          <div>
            <label htmlFor="owner-acct-email" className="form-label">Email</label>
            <input id="owner-acct-email" type="email" className="form-input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </div>
          <div>
            <label htmlFor="owner-acct-phone" className="form-label">Phone</label>
            <input id="owner-acct-phone" className="form-input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </div>

          {!existing && (
            <div className="pt-2 border-t space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setPasswordMode('custom')}
                  className={`px-3 py-2 rounded-lg text-xs font-semibold border ${passwordMode === 'custom' ? 'bg-indigo-50 border-indigo-500 text-indigo-700' : 'bg-white border-gray-200 text-gray-600'}`}
                >
                  Custom Password
                </button>
                <button
                  type="button"
                  onClick={() => setPasswordMode('temporary')}
                  className={`px-3 py-2 rounded-lg text-xs font-semibold border ${passwordMode === 'temporary' ? 'bg-indigo-50 border-indigo-500 text-indigo-700' : 'bg-white border-gray-200 text-gray-600'}`}
                >
                  Generate Temporary
                </button>
              </div>
              {passwordMode === 'custom' ? (
                <div className="space-y-3">
                  <div>
                    <label htmlFor="owner-acct-pw" className="form-label">Password *</label>
                    <div className="relative">
                      <input
                        id="owner-acct-pw"
                        type={showPw ? 'text' : 'password'}
                        className="form-input pr-10"
                        value={form.password}
                        onChange={(e) => setForm({ ...form, password: e.target.value })}
                      />
                      <button type="button" onClick={() => setShowPw((v) => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500">
                        {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label htmlFor="owner-acct-confirm" className="form-label">Confirm Password *</label>
                    <div className="relative">
                      <input
                        id="owner-acct-confirm"
                        type={showConfirm ? 'text' : 'password'}
                        className="form-input pr-10"
                        value={form.confirmPassword}
                        onChange={(e) => setForm({ ...form, confirmPassword: e.target.value })}
                      />
                      <button type="button" onClick={() => setShowConfirm((v) => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500">
                        {showConfirm ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
                  Generates a one-time temporary password requiring password change on first login.
                </div>
              )}
            </div>
          )}
        </div>
        <div className="flex gap-3 p-6 border-t">
          <button type="button" onClick={onClose} className="flex-1 btn-secondary">Cancel</button>
          <button type="submit" disabled={mut.isPending} className="flex-1 btn-primary">
            {mut.isPending ? 'Saving...' : 'Save'}
          </button>
        </div>
      </form>
    </div>
  );
}

export function OwnerRolesPage() {
  const queryClient = useQueryClient();
  const [modalState, setModalState] = useState<{ open: boolean; edit?: PrivilegedUser }>({ open: false });
  const [confirmDeactivate, setConfirmDeactivate] = useState<PrivilegedUser | null>(null);
  const [tempCredential, setTempCredential] = useState<{ username: string; temporaryPassword: string; title: string } | null>(null);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['owner-privileged-users'],
    queryFn: async () => (await api.get('/owner/privileged-users')).data as PrivilegedUser[],
  });

  const statusMut = useMutation({
    mutationFn: ({ id, is_active }: { id: number; is_active: boolean }) =>
      api.patch(`/owner/privileged-users/${id}/status`, { is_active }),
    onSuccess: (_res, vars) => {
      toast.success(vars.is_active ? 'Account activated' : 'Account deactivated');
      setConfirmDeactivate(null);
      queryClient.invalidateQueries({ queryKey: ['owner-privileged-users'] });
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to update status'),
  });

  const resetPwMut = useMutation({
    mutationFn: async (user: PrivilegedUser) =>
      (await api.post(`/owner/privileged-users/${user.id}/reset-password`, { passwordMode: 'temporary' })).data,
    onSuccess: (data, user) => {
      toast.success(`Temporary password generated for ${user.name}`);
      if (data?.temporary_password) {
        setTempCredential({
          username: user.username,
          temporaryPassword: data.temporary_password,
          title: 'Password Reset — Temporary Password',
        });
      }
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to reset password'),
  });

  if (isLoading) return <LoadingSpinner />;
  if (isError) {
    return (
      <div className="card text-center py-8 space-y-3">
        <p className="text-red-600 font-medium">Failed to load privileged accounts.</p>
        <button type="button" onClick={() => refetch()} className="btn-secondary btn-sm">Retry</button>
      </div>
    );
  }

  const users = data || [];
  const superadminCount = users.filter((u) => u.role === 'superadmin' && u.is_active).length;
  const adminCount = users.filter((u) => u.role === 'admin' && u.is_active).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold">Superadmins &amp; Admins</h2>
          <p className="text-sm text-gray-500 mt-0.5">
            Active Superadmins: <span className="font-semibold text-gray-900">{superadminCount}</span>
            {' · '}
            Active Admins: <span className="font-semibold text-gray-900">{adminCount}</span>
          </p>
        </div>
        <button type="button" onClick={() => setModalState({ open: true })} className="btn-primary flex items-center gap-2">
          <UserPlus size={16} /> Add Account
        </button>
      </div>

      <div className="card !p-0">
        <div className="table-container border-0 rounded-none">
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Username</th>
                <th>Role</th>
                <th>Status</th>
                <th>Created</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="font-medium">{u.name}</td>
                  <td className="font-mono text-xs">{u.username}</td>
                  <td>
                    <span className={`badge ${u.role === 'superadmin' ? 'badge-indigo' : 'badge-blue'}`}>
                      {u.role === 'superadmin' ? 'Super Admin' : 'Admin'}
                    </span>
                  </td>
                  <td>
                    <span className={`badge ${u.is_active ? 'badge-green' : 'badge-red'}`}>
                      {u.is_active ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td className="text-xs text-gray-500">{formatDate(u.created_at)}</td>
                  <td>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={() => setModalState({ open: true, edit: u })} className="btn-sm btn-secondary">
                        Edit / Role
                      </button>
                      <button
                        type="button"
                        onClick={() => resetPwMut.mutate(u)}
                        disabled={resetPwMut.isPending}
                        className="btn-sm btn-secondary inline-flex items-center gap-1"
                      >
                        <KeyRound size={13} /> Reset Password
                      </button>
                      {u.is_active ? (
                        <button
                          type="button"
                          onClick={() => setConfirmDeactivate(u)}
                          disabled={statusMut.isPending}
                          className="btn-sm btn-danger inline-flex items-center gap-1"
                        >
                          <Power size={13} /> Deactivate
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => statusMut.mutate({ id: u.id, is_active: true })}
                          disabled={statusMut.isPending}
                          className="btn-sm btn-primary inline-flex items-center gap-1"
                        >
                          <Power size={13} /> Activate
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {!users.length && (
                <tr>
                  <td colSpan={6} className="text-center py-8 text-gray-500">No privileged accounts found.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {modalState.open && (
        <PrivilegedUserModal
          existing={modalState.edit}
          onClose={() => setModalState({ open: false })}
          onTemporaryCreated={(info) => setTempCredential(info)}
        />
      )}

      {tempCredential && (
        <OneTimeTempModal
          username={tempCredential.username}
          temporaryPassword={tempCredential.temporaryPassword}
          title={tempCredential.title}
          onClose={() => setTempCredential(null)}
        />
      )}

      <ConfirmDialog
        isOpen={Boolean(confirmDeactivate)}
        onClose={() => setConfirmDeactivate(null)}
        onConfirm={() => {
          if (confirmDeactivate) statusMut.mutate({ id: confirmDeactivate.id, is_active: false });
        }}
        title="Deactivate Privileged Account"
        message={
          confirmDeactivate
            ? `Deactivate "${confirmDeactivate.name}" (@${confirmDeactivate.username})? Their active sessions will be revoked immediately.`
            : ''
        }
        confirmLabel="Deactivate"
        isLoading={statusMut.isPending}
      />
    </div>
  );
}
