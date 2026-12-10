import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { Admin } from '../../types';
import { useAuthStore } from '../../store/authStore';
import { formatDate } from '../../lib/utils';
import { useDialogA11y } from '../../hooks/useDialogA11y';
import {
  X,
  UserPlus,
  KeyRound,
  Eye,
  EyeOff,
  Copy,
  Check,
  RefreshCw,
  Power,
  ShieldCheck,
} from 'lucide-react';
import toast from 'react-hot-toast';

const LEGACY_SHARED_PASSWORDS = new Set([
  '123',
  'admin@123',
  'judge@123',
  'tutor@123',
  'password',
  'password123',
  '123456789012',
]);

export function evaluateAdminPassword(password: string): {
  valid: boolean;
  error: string | null;
  label: 'Empty' | 'Weak' | 'Fair' | 'Strong';
  score: number;
  checks: {
    lengthOk: boolean;
    bytesOk: boolean;
    hasUpper: boolean;
    hasLower: boolean;
    hasDigit: boolean;
    notCommon: boolean;
  };
} {
  const byteLen = new TextEncoder().encode(password).length;
  const checks = {
    lengthOk: password.length >= 12 && password.length <= 128,
    bytesOk: byteLen <= 72,
    hasUpper: /[A-Z]/.test(password),
    hasLower: /[a-z]/.test(password),
    hasDigit: /[0-9]/.test(password),
    notCommon: !LEGACY_SHARED_PASSWORDS.has(password.trim().toLowerCase()),
  };

  let error: string | null = null;
  if (!password) error = 'Password is required';
  else if (!checks.lengthOk) error = 'Password must be between 12 and 128 characters';
  else if (!checks.bytesOk) error = 'Password must not exceed 72 UTF-8 bytes';
  else if (!checks.notCommon) error = 'Choose a stronger, unique password';
  else if (!checks.hasUpper || !checks.hasLower || !checks.hasDigit) {
    error = 'Password must include uppercase, lowercase, and numeric characters';
  }

  const passedCore = [checks.lengthOk, checks.hasUpper, checks.hasLower, checks.hasDigit, checks.notCommon].filter(Boolean).length;
  const hasSymbol = /[^A-Za-z0-9]/.test(password);
  const score = !password ? 0 : Math.min(4, Math.floor((passedCore + (hasSymbol ? 1 : 0)) / 1.5));
  const label: 'Empty' | 'Weak' | 'Fair' | 'Strong' = !password
    ? 'Empty'
    : error
      ? score >= 2
        ? 'Fair'
        : 'Weak'
      : hasSymbol || password.length >= 16
        ? 'Strong'
        : 'Fair';

  return { valid: !error, error, label, score, checks };
}

function generateStrongPassword(length = 14): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const symbols = '@#$!%*?&';
  const all = upper + lower + digits + symbols;
  const randomIndex = (max: number) => {
    const arr = new Uint32Array(1);
    window.crypto.getRandomValues(arr);
    return arr[0] % max;
  };
  const chars = [
    upper[randomIndex(upper.length)],
    lower[randomIndex(lower.length)],
    digits[randomIndex(digits.length)],
    symbols[randomIndex(symbols.length)],
  ];
  while (chars.length < length) chars.push(all[randomIndex(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

function PasswordFields({
  idPrefix,
  password,
  confirmPassword,
  onPasswordChange,
  onConfirmChange,
}: {
  idPrefix: string;
  password: string;
  confirmPassword: string;
  onPasswordChange: (val: string) => void;
  onConfirmChange: (val: string) => void;
}) {
  const [showPw, setShowPw] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [copied, setCopied] = useState(false);
  const evalResult = evaluateAdminPassword(password);
  const mismatch = confirmPassword.length > 0 && password !== confirmPassword;

  const handleGenerate = () => {
    const generated = generateStrongPassword(14);
    onPasswordChange(generated);
    onConfirmChange(generated);
    setShowPw(true);
    setShowConfirm(true);
  };

  const handleCopy = async () => {
    if (!password) return;
    try {
      await navigator.clipboard.writeText(password);
      setCopied(true);
      toast.success('Password copied to clipboard');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Unable to copy automatically');
    }
  };

  const strengthColor =
    evalResult.label === 'Strong'
      ? 'bg-emerald-500'
      : evalResult.label === 'Fair'
        ? 'bg-amber-500'
        : 'bg-red-500';

  return (
    <div className="space-y-3">
      <div>
        <div className="flex items-center justify-between gap-2 mb-1">
          <label htmlFor={`${idPrefix}-password`} className="form-label !mb-0">
            Password *
          </label>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleGenerate}
              className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-800 px-2 py-0.5 rounded bg-indigo-50 hover:bg-indigo-100"
            >
              <RefreshCw size={12} /> Generate Password
            </button>
            <button
              type="button"
              onClick={handleCopy}
              disabled={!password}
              className="inline-flex items-center gap-1 text-xs font-medium text-gray-700 hover:text-gray-900 px-2 py-0.5 rounded bg-gray-100 hover:bg-gray-200 disabled:opacity-50"
            >
              {copied ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
              {copied ? 'Copied' : 'Copy Password'}
            </button>
          </div>
        </div>
        <div className="relative">
          <input
            id={`${idPrefix}-password`}
            type={showPw ? 'text' : 'password'}
            className="form-input pr-10"
            value={password}
            onChange={(e) => onPasswordChange(e.target.value)}
            placeholder="Minimum 12 characters"
            autoComplete="new-password"
          />
          <button
            type="button"
            onClick={() => setShowPw((v) => !v)}
            aria-label={showPw ? 'Hide password' : 'Show password'}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-700"
          >
            {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        </div>

        {password && (
          <div className="mt-2 space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-gray-500">Password strength</span>
              <span
                className={`font-semibold ${
                  evalResult.label === 'Strong'
                    ? 'text-emerald-700'
                    : evalResult.label === 'Fair'
                      ? 'text-amber-700'
                      : 'text-red-700'
                }`}
              >
                {evalResult.label}
              </span>
            </div>
            <div className="h-1.5 w-full bg-gray-200 rounded-full overflow-hidden">
              <div
                className={`h-full transition-all ${strengthColor}`}
                style={{ width: `${Math.max(20, (evalResult.score / 4) * 100)}%` }}
              />
            </div>
            <p className="text-xs text-gray-500">
              12–128 chars (≤72 UTF-8 bytes), uppercase, lowercase, and a number.
            </p>
          </div>
        )}
        {!password && (
          <p className="text-xs text-gray-500 mt-1">
            12–128 chars (≤72 UTF-8 bytes), uppercase, lowercase, and a number.
          </p>
        )}
      </div>

      <div>
        <label htmlFor={`${idPrefix}-confirm-password`} className="form-label">
          Confirm Password *
        </label>
        <div className="relative">
          <input
            id={`${idPrefix}-confirm-password`}
            type={showConfirm ? 'text' : 'password'}
            className="form-input pr-10"
            value={confirmPassword}
            onChange={(e) => onConfirmChange(e.target.value)}
            placeholder="Re-enter password"
            autoComplete="new-password"
          />
          <button
            type="button"
            onClick={() => setShowConfirm((v) => !v)}
            aria-label={showConfirm ? 'Hide confirm password' : 'Show confirm password'}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-700"
          >
            {showConfirm ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        </div>
        {mismatch && <p className="text-xs text-red-600 mt-1">Passwords do not match.</p>}
      </div>
    </div>
  );
}

function TemporaryPasswordModal({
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
            Save this temporary password now. It will not be shown again, and the administrator will be required to change it on first login.
          </p>
          <div className="p-4 rounded-xl bg-gray-50 border border-gray-200 space-y-2">
            <div className="text-xs text-gray-500">
              Username: <span className="font-mono font-semibold text-gray-900">{username}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <code className="font-mono text-sm font-bold text-indigo-700 break-all">{temporaryPassword}</code>
              <button
                type="button"
                onClick={handleCopy}
                className="btn-secondary btn-sm shrink-0 inline-flex items-center gap-1"
              >
                {copied ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>
        </div>
        <div className="px-4 py-3.5 sm:px-6 sm:py-5 border-t shrink-0">
          <button type="button" onClick={onClose} className="btn-primary w-full">
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

function AdminModal({
  onClose,
  existing,
  onTemporaryCreated,
}: {
  onClose: () => void;
  existing?: Admin;
  onTemporaryCreated: (info: { username: string; temporaryPassword: string; title: string }) => void;
}) {
  const queryClient = useQueryClient();
  useDialogA11y(true, onClose);
  const [passwordMode, setPasswordMode] = useState<'custom' | 'temporary'>('custom');
  const [form, setForm] = useState({
    name: existing?.name || '',
    email: existing?.email || '',
    phone: existing?.phone || '',
    username: existing?.username || '',
    password: '',
    confirmPassword: '',
  });
  const [formError, setFormError] = useState('');

  const mut = useMutation({
    mutationFn: async () => {
      if (existing) {
        return (
          await api.put(`/admins/${existing.id}`, {
            name: form.name,
            username: form.username,
            email: form.email,
            phone: form.phone,
          })
        ).data;
      }
      return (
        await api.post('/admins', {
          name: form.name,
          username: form.username,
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
      queryClient.invalidateQueries({ queryKey: ['admins'] });
      if (existing) {
        toast.success('Admin updated!');
        onClose();
        return;
      }
      const tempPw = data?.temporary_password;
      toast.success('Admin created!');
      onClose();
      if (tempPw) {
        onTemporaryCreated({
          username: form.username.trim(),
          temporaryPassword: tempPw,
          title: 'Admin Created — Temporary Password',
        });
      }
    },
    onError: (err: any) => {
      const msg = err.response?.data?.error || 'Failed to save administrator';
      setFormError(msg);
      toast.error(msg);
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    if (!form.name.trim() || !form.username.trim()) {
      setFormError('Full name and username are required.');
      return;
    }
    if (!existing && passwordMode === 'custom') {
      const pwEval = evaluateAdminPassword(form.password);
      if (!pwEval.valid) {
        setFormError(pwEval.error || 'Invalid password');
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
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2.5 sm:p-4 animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label={existing ? 'Edit Admin' : 'Add Admin'}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <form onSubmit={handleSubmit} className="bg-white rounded-2xl shadow-xl w-full max-w-md flex flex-col max-h-[90dvh] animate-modal-in overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3.5 sm:px-6 sm:py-5 border-b shrink-0">
          <h2 className="text-lg sm:text-xl font-bold">{existing ? 'Edit Admin' : 'Add Admin'}</h2>
          <button type="button" onClick={onClose} aria-label="Close modal" className="p-2 hover:bg-gray-100 rounded-lg">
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
            <label htmlFor="admin-name" className="form-label">Full Name *</label>
            <input
              id="admin-name"
              className="form-input"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
            />
          </div>
          <div>
            <label htmlFor="admin-username" className="form-label">Username *</label>
            <input
              id="admin-username"
              className="form-input"
              value={form.username}
              onChange={(e) => setForm({ ...form, username: e.target.value })}
              required
            />
          </div>
          <div>
            <label htmlFor="admin-email" className="form-label">Email</label>
            <input
              id="admin-email"
              type="email"
              className="form-input"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          </div>
          <div>
            <label htmlFor="admin-phone" className="form-label">Phone</label>
            <input
              id="admin-phone"
              className="form-input"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
            />
          </div>

          {!existing && (
            <div className="pt-2 border-t space-y-3">
              <div>
                <span className="form-label block mb-2">Password Setup</span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPasswordMode('custom');
                      setFormError('');
                    }}
                    className={`px-3 py-2 rounded-lg text-xs font-semibold border transition-colors ${
                      passwordMode === 'custom'
                        ? 'bg-indigo-50 border-indigo-500 text-indigo-700'
                        : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'
                    }`}
                  >
                    Custom Password
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPasswordMode('temporary');
                      setFormError('');
                    }}
                    className={`px-3 py-2 rounded-lg text-xs font-semibold border transition-colors ${
                      passwordMode === 'temporary'
                        ? 'bg-indigo-50 border-indigo-500 text-indigo-700'
                        : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'
                    }`}
                  >
                    Generate Temporary
                  </button>
                </div>
              </div>

              {passwordMode === 'custom' ? (
                <PasswordFields
                  idPrefix="admin-create"
                  password={form.password}
                  confirmPassword={form.confirmPassword}
                  onPasswordChange={(val) => setForm((f) => ({ ...f, password: val }))}
                  onConfirmChange={(val) => setForm((f) => ({ ...f, confirmPassword: val }))}
                />
              ) : (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
                  A secure temporary password will be generated on the server and shown once after creation. The admin must change it on first login.
                </div>
              )}
            </div>
          )}
        </div>
        <div className="flex gap-3 p-6 border-t">
          <button type="button" onClick={onClose} className="flex-1 btn-secondary">Cancel</button>
          <button
            type="submit"
            disabled={
              !form.name.trim() ||
              !form.username.trim() ||
              (!existing && passwordMode === 'custom' && (!form.password || !form.confirmPassword)) ||
              mut.isPending
            }
            className="flex-1 btn-primary"
          >
            {mut.isPending ? 'Saving...' : 'Save'}
          </button>
        </div>
      </form>
    </div>
  );
}

function ResetAdminPasswordModal({
  admin,
  onClose,
  onTemporaryReset,
}: {
  admin: Admin;
  onClose: () => void;
  onTemporaryReset: (info: { username: string; temporaryPassword: string; title: string }) => void;
}) {
  const queryClient = useQueryClient();
  useDialogA11y(true, onClose);
  const [passwordMode, setPasswordMode] = useState<'custom' | 'temporary'>('custom');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [formError, setFormError] = useState('');

  const mut = useMutation({
    mutationFn: () =>
      api.post(`/admins/${admin.id}/reset-password`, {
        passwordMode,
        ...(passwordMode === 'custom' ? { password, confirmPassword } : {}),
      }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['admins'] });
      toast.success(`Password reset for ${admin.name}`);
      onClose();
      const tempPw = res.data?.temporary_password;
      if (tempPw) {
        onTemporaryReset({
          username: admin.username,
          temporaryPassword: tempPw,
          title: 'Admin Password Reset — Temporary Password',
        });
      }
    },
    onError: (err: any) => {
      const msg = err.response?.data?.error || 'Failed to reset password';
      setFormError(msg);
      toast.error(msg);
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    if (passwordMode === 'custom') {
      const pwEval = evaluateAdminPassword(password);
      if (!pwEval.valid) {
        setFormError(pwEval.error || 'Invalid password');
        return;
      }
      if (password !== confirmPassword) {
        setFormError('Passwords do not match');
        return;
      }
    }
    mut.mutate();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2.5 sm:p-4 animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label={`Reset password for ${admin.name}`}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <form onSubmit={handleSubmit} className="bg-white rounded-2xl shadow-xl w-full max-w-md flex flex-col max-h-[90dvh] animate-modal-in overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3.5 sm:px-6 sm:py-5 border-b shrink-0">
          <div className="min-w-0">
            <h2 className="text-lg sm:text-xl font-bold">Reset Admin Password</h2>
            <p className="text-xs text-gray-500 mt-0.5 truncate">{admin.name} (@{admin.username})</p>
          </div>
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
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setPasswordMode('custom');
                setFormError('');
              }}
              className={`px-3 py-2 rounded-lg text-xs font-semibold border transition-colors ${
                passwordMode === 'custom'
                  ? 'bg-indigo-50 border-indigo-500 text-indigo-700'
                  : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'
              }`}
            >
              Custom Password
            </button>
            <button
              type="button"
              onClick={() => {
                setPasswordMode('temporary');
                setFormError('');
              }}
              className={`px-3 py-2 rounded-lg text-xs font-semibold border transition-colors ${
                passwordMode === 'temporary'
                  ? 'bg-indigo-50 border-indigo-500 text-indigo-700'
                  : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'
              }`}
            >
              Generate Temporary
            </button>
          </div>

          {passwordMode === 'custom' ? (
            <PasswordFields
              idPrefix="admin-reset"
              password={password}
              confirmPassword={confirmPassword}
              onPasswordChange={setPassword}
              onConfirmChange={setConfirmPassword}
            />
          ) : (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
              Generates a new temporary password, invalidates existing sessions, and forces a password change on next sign-in.
            </div>
          )}
        </div>
        <div className="flex gap-3 p-6 border-t">
          <button type="button" onClick={onClose} className="flex-1 btn-secondary">Cancel</button>
          <button
            type="submit"
            disabled={(passwordMode === 'custom' && (!password || !confirmPassword)) || mut.isPending}
            className="flex-1 btn-primary"
          >
            {mut.isPending ? 'Updating...' : 'Reset Password'}
          </button>
        </div>
      </form>
    </div>
  );
}

export function AdminsPage() {
  const [showModal, setShowModal] = useState<{ show: boolean; edit?: Admin }>({ show: false });
  const [resetTarget, setResetTarget] = useState<Admin | null>(null);
  const [confirmDeactivate, setConfirmDeactivate] = useState<Admin | null>(null);
  const [tempCredential, setTempCredential] = useState<{
    username: string;
    temporaryPassword: string;
    title: string;
  } | null>(null);

  const queryClient = useQueryClient();
  const { user: currentUser } = useAuthStore();
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['admins'],
    queryFn: async () => (await api.get('/admins')).data as Admin[],
  });

  const statusMut = useMutation({
    mutationFn: ({ id, is_active }: { id: number; is_active: boolean }) =>
      api.patch(`/admins/${id}/status`, { is_active }),
    onSuccess: (_res, vars) => {
      toast.success(vars.is_active ? 'Admin activated' : 'Admin deactivated');
      setConfirmDeactivate(null);
      queryClient.invalidateQueries({ queryKey: ['admins'] });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.error || 'Failed to update admin status');
    },
  });

  if (isLoading) return <LoadingSpinner />;
  if (isError) {
    return (
      <div className="card text-center py-8 space-y-3">
        <p className="text-red-600 font-medium">Failed to load administrators.</p>
        <button type="button" onClick={() => refetch()} className="btn-secondary btn-sm">
          Retry
        </button>
      </div>
    );
  }

  const admins = data || [];
  const activeCount = admins.filter((a) => Boolean(a.is_active)).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold">Administrators</h2>
          <p className="text-sm text-gray-500 mt-0.5">
            Active Admins: <span className="font-semibold text-gray-900">{activeCount}</span>
            {' · '}
            <span>{admins.length} total</span>
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowModal({ show: true })}
          title="Add new administrator"
          className="btn-primary flex items-center gap-2"
        >
          <UserPlus size={16} /> Add Admin
        </button>
      </div>

      <div className="card !p-0">
        <div className="table-container border-0 rounded-none">
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Username</th>
                <th>Email</th>
                <th>Status</th>
                <th>Created</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {admins.map((a) => {
                const isSelf = currentUser?.id === a.user_id;
                return (
                  <tr key={a.id}>
                    <td className="font-medium">{a.name}</td>
                    <td className="font-mono text-xs">{a.username}</td>
                    <td>{a.email || '-'}</td>
                    <td>
                      <span className={`badge ${a.is_active ? 'badge-green' : 'badge-red'}`}>
                        {a.is_active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="text-xs text-gray-500">{formatDate(a.created_at)}</td>
                    <td>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => setShowModal({ show: true, edit: a })}
                          className="btn-sm btn-secondary"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setResetTarget(a)}
                          className="btn-sm btn-secondary inline-flex items-center gap-1"
                        >
                          <KeyRound size={13} /> Reset Password
                        </button>
                        {a.is_active ? (
                          <button
                            type="button"
                            onClick={() => setConfirmDeactivate(a)}
                            disabled={isSelf || statusMut.isPending}
                            title={isSelf ? 'You cannot deactivate your own account' : `Deactivate ${a.name}`}
                            aria-label={`Deactivate ${a.name}`}
                            className="btn-sm btn-danger inline-flex items-center gap-1 disabled:opacity-50"
                          >
                            <Power size={13} /> Deactivate
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => statusMut.mutate({ id: a.id, is_active: true })}
                            disabled={statusMut.isPending}
                            title={`Activate ${a.name}`}
                            aria-label={`Activate ${a.name}`}
                            className="btn-sm btn-primary inline-flex items-center gap-1 disabled:opacity-50"
                          >
                            <Power size={13} /> Activate
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!admins.length && (
                <tr>
                  <td colSpan={6} className="text-center py-8 text-gray-500">
                    No administrators found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {showModal.show && (
        <AdminModal
          onClose={() => setShowModal({ show: false })}
          existing={showModal.edit}
          onTemporaryCreated={(info) => setTempCredential(info)}
        />
      )}

      {resetTarget && (
        <ResetAdminPasswordModal
          admin={resetTarget}
          onClose={() => setResetTarget(null)}
          onTemporaryReset={(info) => setTempCredential(info)}
        />
      )}

      {tempCredential && (
        <TemporaryPasswordModal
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
        title="Deactivate Administrator"
        message={
          confirmDeactivate
            ? `Deactivate administrator "${confirmDeactivate.name}" (@${confirmDeactivate.username})? Their active sessions will be revoked immediately.`
            : ''
        }
        confirmLabel="Deactivate"
        isLoading={statusMut.isPending}
      />
    </div>
  );
}
