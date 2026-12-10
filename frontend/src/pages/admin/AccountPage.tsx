import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, EyeOff, KeyRound, Save, ShieldCheck, UserRound } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../lib/api';
import { useAuthStore } from '../../store/authStore';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';
import { evaluateAdminPassword } from './AdminsPage';

const USERNAME_REGEX = /^[A-Za-z0-9_.-]{2,64}$/;

interface AccountInfo {
  id: number;
  username: string;
  role: 'owner' | 'superadmin' | 'admin';
  name: string;
  email?: string | null;
  phone?: string | null;
  created_at?: string;
}

export function AdminAccountPage() {
  const queryClient = useQueryClient();
  const { user, login, updateUser } = useAuthStore();

  const [username, setUsername] = useState(user?.username || '');
  const [usernameError, setUsernameError] = useState('');

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [passwordError, setPasswordError] = useState('');

  const {
    data: account,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ['my-account'],
    queryFn: async () => (await api.get('/auth/account')).data as AccountInfo,
  });

  useEffect(() => {
    if (account?.username) {
      setUsername(account.username);
      updateUser({ username: account.username, name: account.name });
    }
  }, [account, updateUser]);

  const usernameMut = useMutation({
    mutationFn: async (nextUsername: string) =>
      (await api.put('/auth/account', { username: nextUsername })).data,
    onSuccess: (data) => {
      if (data?.token && data?.user) {
        login(data.token, data.user);
      } else if (data?.user?.username) {
        updateUser({ username: data.user.username });
      }
      queryClient.invalidateQueries({ queryKey: ['my-account'] });
      queryClient.invalidateQueries({ queryKey: ['admins'] });
      setUsernameError('');
      toast.success(data?.message || 'Username updated');
    },
    onError: (err: any) => {
      const msg = err.response?.data?.error || 'Could not update username';
      setUsernameError(msg);
      toast.error(msg);
    },
  });

  const passwordMut = useMutation({
    mutationFn: async () =>
      (
        await api.post('/auth/account/password', {
          currentPassword,
          newPassword,
          confirmPassword,
        })
      ).data,
    onSuccess: (data) => {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordError('');
      toast.success(data?.message || 'Password updated');
    },
    onError: (err: any) => {
      const msg = err.response?.data?.error || 'Could not update password';
      setPasswordError(msg);
      toast.error(msg);
    },
  });

  if (isLoading) return <LoadingSpinner />;
  if (isError || !account) {
    return (
      <div className="card text-center py-8 space-y-3 max-w-2xl">
        <p className="text-red-600 font-medium">Failed to load account settings.</p>
        <button type="button" onClick={() => refetch()} className="btn-secondary btn-sm">
          Retry
        </button>
      </div>
    );
  }

  const trimmedUsername = username.trim();
  const isUsernameUnchanged = trimmedUsername === account.username;
  const evalResult = evaluateAdminPassword(newPassword);
  const mismatch = Boolean(confirmPassword) && newPassword !== confirmPassword;
  const strengthColor =
    evalResult.label === 'Strong'
      ? 'bg-emerald-500'
      : evalResult.label === 'Fair'
        ? 'bg-amber-500'
        : 'bg-red-500';

  const handleUsernameSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setUsernameError('');
    if (!trimmedUsername) {
      setUsernameError('Username is required');
      return;
    }
    if (!USERNAME_REGEX.test(trimmedUsername)) {
      setUsernameError('Username must be 2–64 characters using letters, numbers, dots, underscores, or hyphens');
      return;
    }
    if (isUsernameUnchanged) {
      toast('Username is unchanged');
      return;
    }
    usernameMut.mutate(trimmedUsername);
  };

  const handlePasswordSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError('');
    if (!currentPassword) {
      setPasswordError('Current password is required');
      return;
    }
    if (!evalResult.valid) {
      setPasswordError(evalResult.error || 'Choose a stronger password');
      return;
    }
    if (newPassword === currentPassword) {
      setPasswordError('Choose a password different from your current password');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('Passwords do not match');
      return;
    }
    passwordMut.mutate();
  };

  return (
    <div className="space-y-6 max-w-2xl">
      <div>
        <h2 className="text-2xl font-bold">My Account</h2>
        <p className="text-sm text-gray-500 mt-0.5">
          View your account details and update your own username or password.
        </p>
      </div>

      <form onSubmit={handleUsernameSubmit} className="card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-gray-100">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <UserRound size={18} />
            </div>
            <div>
              <h3 className="font-semibold text-gray-900">{account.name}</h3>
              <p className="text-xs text-gray-500">
                Current username: <span className="font-mono font-medium text-gray-800">{account.username}</span>
              </p>
            </div>
          </div>
          <span className="badge badge-blue inline-flex items-center gap-1">
            <ShieldCheck size={12} />
            {account.role === 'owner' ? 'Owner' : account.role === 'superadmin' ? 'Super Admin' : 'Admin'}
          </span>
        </div>

        {usernameError && (
          <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
            {usernameError}
          </div>
        )}

        <div>
          <label htmlFor="account-username" className="form-label">
            Username *
          </label>
          <input
            id="account-username"
            type="text"
            className="form-input font-mono"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            required
          />
          <p className="text-xs text-gray-500 mt-1">
            2–64 characters using letters, numbers, dots, underscores, or hyphens.
          </p>
        </div>

        <button
          type="submit"
          disabled={usernameMut.isPending || isUsernameUnchanged || !trimmedUsername}
          className="btn-primary inline-flex items-center gap-2 disabled:opacity-50"
        >
          <Save size={16} />
          {usernameMut.isPending ? 'Saving...' : 'Update Username'}
        </button>
      </form>

      <form onSubmit={handlePasswordSubmit} className="card space-y-4">
        <div className="flex items-center gap-2.5 pb-3 border-b border-gray-100">
          <div className="w-9 h-9 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
            <KeyRound size={18} />
          </div>
          <div>
            <h3 className="font-semibold text-gray-900">Change Password</h3>
            <p className="text-xs text-gray-500">
              Updating your password keeps this session signed in and signs out other active sessions.
            </p>
          </div>
        </div>

        {passwordError && (
          <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
            {passwordError}
          </div>
        )}

        <div>
          <label htmlFor="account-current-password" className="form-label">
            Current Password *
          </label>
          <div className="relative">
            <input
              id="account-current-password"
              type={showCurrent ? 'text' : 'password'}
              className="form-input pr-10"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Enter your current password"
              autoComplete="current-password"
              required
            />
            <button
              type="button"
              onClick={() => setShowCurrent((v) => !v)}
              aria-label={showCurrent ? 'Hide current password' : 'Show current password'}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-700"
            >
              {showCurrent ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
        </div>

        <div>
          <label htmlFor="account-new-password" className="form-label">
            New Password *
          </label>
          <div className="relative">
            <input
              id="account-new-password"
              type={showNew ? 'text' : 'password'}
              className="form-input pr-10"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Minimum 12 chars with uppercase, lowercase, and number"
              autoComplete="new-password"
              required
            />
            <button
              type="button"
              onClick={() => setShowNew((v) => !v)}
              aria-label={showNew ? 'Hide new password' : 'Show new password'}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-700"
            >
              {showNew ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>

          {newPassword ? (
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
          ) : (
            <p className="text-xs text-gray-500 mt-1">
              12–128 chars (≤72 UTF-8 bytes), uppercase, lowercase, and a number.
            </p>
          )}
        </div>

        <div>
          <label htmlFor="account-confirm-password" className="form-label">
            Confirm New Password *
          </label>
          <div className="relative">
            <input
              id="account-confirm-password"
              type={showConfirm ? 'text' : 'password'}
              className="form-input pr-10"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter new password"
              autoComplete="new-password"
              required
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

        <button
          type="submit"
          disabled={passwordMut.isPending || !currentPassword || !newPassword || !confirmPassword}
          className="btn-primary inline-flex items-center gap-2 disabled:opacity-50"
        >
          <KeyRound size={16} />
          {passwordMut.isPending ? 'Updating...' : 'Change Password'}
        </button>
      </form>
    </div>
  );
}
