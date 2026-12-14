import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Loader } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../lib/api';
import { getPortalHomePath, getPortalRoleRejection, type PortalRole } from '../../lib/portalAuth';
import { useAuthStore } from '../../store/authStore';

export function PortalLoginForm({
  role,
  idPrefix,
  buttonClass,
  buttonLabel,
  identifierLabel = 'Username',
  identifierPlaceholder,
}: {
  role: PortalRole;
  idPrefix: string;
  buttonClass: string;
  buttonLabel: string;
  identifierLabel?: string;
  identifierPlaceholder?: string;
}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const { login } = useAuthStore();
  const navigate = useNavigate();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const trimmedUsername = username.trim();
    if (!trimmedUsername || !password) {
      setError(`Please enter ${identifierLabel} and password.`);
      return;
    }

    setLoading(true);
    try {
      const response = await api.post('/auth/login', { username: trimmedUsername, password });
      const { token, user } = response.data || {};
      const roleError = getPortalRoleRejection(role, user?.role);
      if (!token || !user || roleError) {
        if (token) {
          api.post('/auth/logout', {}, { headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
        }
        setError(roleError || 'Invalid credentials. Please try again.');
        return;
      }

      login(token, user);
      toast.success(`Welcome, ${user.name}!`);
      navigate(user.mustChangePassword ? '/change-password' : getPortalHomePath(user.role), { replace: true });
    } catch (err: any) {
      setError(err?.response
        ? err.response?.data?.error || 'Invalid credentials. Please try again.'
        : 'Unable to reach the server. Please check your connection and try again.');
    } finally {
      setLoading(false);
    }
  };

  const usernameId = `${idPrefix}-username`;
  const passwordId = `${idPrefix}-password`;

  return (
    <form onSubmit={handleSubmit} className="space-y-4" noValidate>
      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      <div>
        <label htmlFor={usernameId} className="form-label">{identifierLabel}</label>
        <input
          id={usernameId}
          name="username"
          type="text"
          value={username}
          onChange={event => setUsername(event.target.value)}
          className="form-input"
          placeholder={identifierPlaceholder || `Enter your ${identifierLabel}`}
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
        />
      </div>
      <div>
        <label htmlFor={passwordId} className="form-label">Password</label>
        <div className="relative">
          <input
            id={passwordId}
            name="password"
            type={showPassword ? 'text' : 'password'}
            value={password}
            onChange={event => setPassword(event.target.value)}
            className="form-input pr-10"
            placeholder="Enter your password"
            autoComplete="current-password"
            required
          />
          <button
            type="button"
            onClick={() => setShowPassword(current => !current)}
            aria-label={showPassword ? 'Hide password' : 'Show password'}
            className="absolute right-3 top-1/2 -translate-y-1/2 rounded p-1 text-gray-500 transition-colors hover:text-gray-700"
          >
            {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        </div>
      </div>
      <button type="submit" disabled={loading} className={`flex w-full items-center justify-center gap-2 rounded-xl py-3 font-semibold text-white transition duration-200 hover:-translate-y-0.5 disabled:translate-y-0 disabled:opacity-50 ${buttonClass}`}>
        {loading ? <><Loader size={16} className="animate-spin" /> Signing in…</> : buttonLabel}
      </button>
    </form>
  );
}
