import React, { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { Award, Eye, EyeOff, Loader, ShieldCheck, ArrowLeft, HelpCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../lib/api';
import { useAuthStore } from '../store/authStore';

export default function TutorLogin() {
  const { token, user, login } = useAuthStore();
  const navigate = useNavigate();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  if (token && user?.role === 'tutor') {
    return <Navigate to={user.mustChangePassword ? '/change-password' : '/tutor'} replace />;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const trimmedUsername = username.trim();
    if (!trimmedUsername || !password) {
      setError('Please enter your tutor username and password.');
      return;
    }

    setLoading(true);
    try {
      const res = await api.post('/auth/login', {
        username: trimmedUsername,
        password,
      });
      const { token: issuedToken, user: authenticatedUser } = res.data || {};

      if (!issuedToken || !authenticatedUser || authenticatedUser.role !== 'tutor') {
        if (issuedToken) {
          api.post('/auth/logout', {}, { headers: { Authorization: `Bearer ${issuedToken}` } }).catch(() => {});
        }
        setError(
          `Access denied. This portal is only for Tutor accounts${
            authenticatedUser?.role && authenticatedUser.role !== 'owner'
              ? ` (signed-in account is ${authenticatedUser.role})`
              : ''
          }. Please use the Main Login page.`
        );
        return;
      }

      login(issuedToken, authenticatedUser);
      toast.success(`Welcome, ${authenticatedUser.name}!`);
      navigate(authenticatedUser.mustChangePassword ? '/change-password' : '/tutor', { replace: true });
    } catch (err: any) {
      if (!err?.response) {
        setError('Unable to reach the server. Please check your connection and try again.');
      } else {
        setError(err.response?.data?.error || 'Invalid tutor credentials. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 flex flex-col items-center justify-center p-4 relative overflow-hidden">
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute -top-40 -right-40 w-96 h-96 bg-indigo-500/10 rounded-full" />
        <div className="absolute -bottom-40 -left-40 w-96 h-96 bg-violet-500/10 rounded-full" />
      </div>

      <div className="relative w-full max-w-md">
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-20 h-20 bg-white/10 rounded-3xl mb-5 ring-1 ring-white/20">
            <Award size={40} className="text-indigo-400" />
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
            Sports &amp; Arts
          </h1>
          <p className="text-indigo-200/80 mt-1 text-base sm:text-lg">
            Department Tutor Portal
          </p>
        </div>

        <div className="bg-white rounded-2xl shadow-xl overflow-hidden">
          <div className="bg-gradient-to-r from-indigo-700 to-violet-700 px-6 py-4 flex items-center gap-3">
            <div className="w-10 h-10 bg-white/15 rounded-xl flex items-center justify-center shrink-0">
              <ShieldCheck size={20} className="text-white" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-white">Tutor Login</h2>
              <p className="text-xs text-indigo-100">Sign in to manage students &amp; department teams</p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="p-6 space-y-4" noValidate>
            {error && (
              <div
                role="alert"
                className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700"
              >
                {error}
              </div>
            )}

            <div>
              <label htmlFor="tutor-username" className="form-label">
                Tutor Username
              </label>
              <input
                id="tutor-username"
                name="username"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="form-input"
                placeholder="Enter your tutor username"
                autoComplete="username"
                required
              />
            </div>

            <div>
              <label htmlFor="tutor-password" className="form-label">
                Password
              </label>
              <div className="relative">
                <input
                  id="tutor-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="form-input pr-10"
                  placeholder="Enter your password"
                  autoComplete="current-password"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 rounded-lg text-white font-semibold bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 transition-all disabled:opacity-50 flex items-center justify-center gap-2"
            >
              {loading ? (
                <>
                  <Loader size={16} className="animate-spin" /> Signing in…
                </>
              ) : (
                'Sign In as Tutor'
              )}
            </button>

            <div className="pt-2 border-t border-gray-100 flex items-start gap-2 text-xs text-gray-500">
              <HelpCircle size={14} className="text-indigo-500 shrink-0 mt-0.5" />
              <span>
                Need help signing in or forgot your password? Contact your system administrator to reset your tutor credentials.
              </span>
            </div>
          </form>
        </div>

        <div className="mt-6 flex items-center justify-between gap-4 text-xs">
          <Link
            to="/login"
            className="inline-flex items-center gap-1.5 text-indigo-200 hover:text-white font-medium transition-colors"
          >
            <ArrowLeft size={14} /> Main Login
          </Link>
          <Link
            to="/verify-certificate"
            className="text-indigo-200/80 hover:text-white underline underline-offset-4 transition-colors"
          >
            Verify Certificate
          </Link>
        </div>
      </div>
    </div>
  );
}
