import { ThemeControl } from '../theme/ThemeProvider';
import React, { useState } from 'react';
import { KeyRound, Loader, Eye, EyeOff } from 'lucide-react';
import { useAuthStore } from '../store/authStore';
import api from '../lib/api';
import toast from 'react-hot-toast';
import { Navigate, useNavigate } from 'react-router-dom';
import { getPortalLoginPath } from '../lib/portalAuth';

export default function ForcePasswordChange() {
  const [current, setCurrent] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const { token, updateUser, user, logout } = useAuthStore();
  const navigate = useNavigate();

  if (!token || !user) {
    return <Navigate to="/login" replace />;
  }
  if (!user.mustChangePassword) {
    const dest =
      user.role === 'owner'
        ? '/owner'
        : user.role === 'superadmin'
          ? '/superadmin'
          : user.role === 'admin'
            ? '/admin'
            : user.role === 'tutor'
              ? '/tutor'
              : user.role === 'judge'
                ? '/judge'
                : '/student';
    return <Navigate to={dest} replace />;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!current) {
      setError('Please enter your current or temporary password.');
      return;
    }
    if (newPw.length < 6 || newPw.length > 128) {
      setError('New password must be between 6 and 128 characters.');
      return;
    }
    if (new TextEncoder().encode(newPw).length > 72) {
      setError('New password must not exceed 72 UTF-8 bytes.');
      return;
    }
    if (newPw === current) {
      setError('Choose a new password different from your current password.');
      return;
    }
    if (newPw !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      await api.post('/auth/change-password', { currentPassword: current, newPassword: newPw });
      updateUser({ mustChangePassword: false });
      toast.success('Password changed successfully!');
      navigate(`/${user.role}`, { replace: true });
    } catch (err: any) {
      if (!err?.response) {
        setError('Unable to reach the server. Please try again.');
      } else {
        setError(err.response?.data?.error || 'Failed to change password');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="tx-auth-shell min-h-[100dvh] flex items-center justify-center p-4">
      <div className="tx-auth-tools"><ThemeControl /></div>
      <div className="tx-auth-card w-full max-w-md rounded-2xl p-6 sm:p-8">
        <div className="text-center mb-6">
          <div className="inline-flex items-center justify-center w-14 h-14 bg-emerald-100 rounded-2xl mb-4">
            <KeyRound size={28} className="text-emerald-600" />
          </div>
          <h1 className="text-2xl font-bold text-gray-900">Change Your Password</h1>
          <p className="text-gray-600 mt-1 text-sm">
            Set a personal password of at least 6 characters before continuing.
          </p>
        </div>
        {error && (
          <div role="alert" className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
            {error}
          </div>
        )}
        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div>
            <label htmlFor="force-pw-current" className="form-label">Current / Temporary Password</label>
            <div className="relative">
              <input
                id="force-pw-current"
                type={showCurrent ? 'text' : 'password'}
                value={current}
                onChange={e => setCurrent(e.target.value)}
                className="form-input pr-10"
                placeholder="Enter your current password"
                autoComplete="current-password"
                required
              />
              <button
                type="button"
                onClick={() => setShowCurrent(v => !v)}
                aria-label={showCurrent ? 'Hide current password' : 'Show current password'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-700 p-1"
              >
                {showCurrent ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>
          <div>
            <label htmlFor="force-pw-new" className="form-label">New Password</label>
            <div className="relative">
              <input
                id="force-pw-new"
                type={showNew ? 'text' : 'password'}
                value={newPw}
                onChange={e => setNewPw(e.target.value)}
                className="form-input pr-10"
                placeholder="Minimum 6 characters"
                autoComplete="new-password"
                minLength={6}
                required
              />
              <button
                type="button"
                onClick={() => setShowNew(v => !v)}
                aria-label={showNew ? 'Hide new password' : 'Show new password'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-700 p-1"
              >
                {showNew ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>
          <div>
            <label htmlFor="force-pw-confirm" className="form-label">Confirm New Password</label>
            <div className="relative">
              <input
                id="force-pw-confirm"
                type={showConfirm ? 'text' : 'password'}
                value={confirm}
                onChange={e => setConfirm(e.target.value)}
                className="form-input pr-10"
                placeholder="Repeat new password"
                autoComplete="new-password"
                required
              />
              <button
                type="button"
                onClick={() => setShowConfirm(v => !v)}
                aria-label={showConfirm ? 'Hide confirmation password' : 'Show confirmation password'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-700 p-1"
              >
                {showConfirm ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>
          <button type="submit" disabled={loading} className="btn-success w-full py-2.5">
            {loading ? <><Loader size={16} className="animate-spin" /> Changing...</> : 'Change Password'}
          </button>
          <button
            type="button"
            onClick={() => {
              api.post('/auth/logout').catch(() => {});
              logout();
              navigate(getPortalLoginPath(user.role), { replace: true });
            }}
            className="btn-secondary w-full"
          >
            Sign out
          </button>
        </form>
      </div>
    </div>
  );
}
