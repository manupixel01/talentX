import React, { useState, useRef } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import {
  Award, Eye, EyeOff, Loader, GraduationCap, ChevronDown,
  Shield, Lock, UserPlus, Trophy, Music, Zap, UserCog, Gavel, Copy, Check
} from 'lucide-react';
import api from '../lib/api';
import { useAuthStore } from '../store/authStore';
import { DEPARTMENTS, SEMESTERS } from '../lib/constants';
import toast from 'react-hot-toast';

function getFriendlyAuthError(err: any, fallback: string): string {
  if (!err?.response) {
    return 'Unable to reach the server. Please check your connection and try again.';
  }
  return err.response?.data?.error || fallback;
}

/* ─── Reusable login form ─────────────────────────────────────── */
function LoginForm({
  idPrefix,
  buttonClass,
  onSuccess,
  identifierLabel = 'Username',
  identifierPlaceholder,
  dark = false,
}: {
  idPrefix: string;
  buttonClass: string;
  onSuccess: (user: any, navigate: any) => void;
  identifierLabel?: string;
  identifierPlaceholder?: string;
  dark?: boolean;
}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const { login } = useAuthStore();
  const navigate = useNavigate();

  const usernameId = `${idPrefix}-username`;
  const passwordId = `${idPrefix}-password`;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const trimmed = username.trim();
    if (!trimmed || !password) {
      setError(`Please enter ${identifierLabel} and password.`);
      return;
    }
    setLoading(true);
    try {
      const res = await api.post('/auth/login', { username: trimmed, password });
      const { token, user } = res.data;
      login(token, user);
      toast.success(`Welcome, ${user.name}!`);
      onSuccess(user, navigate);
    } catch (err: any) {
      setError(getFriendlyAuthError(err, 'Invalid credentials. Please try again.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4" noValidate>
      {error && (
        <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
          {error}
        </div>
      )}
      <div>
        <label
          htmlFor={usernameId}
          className={`block text-sm font-medium mb-1 ${dark ? 'text-gray-200' : 'text-gray-700'}`}
        >
          {identifierLabel}
        </label>
        <input
          id={usernameId}
          name="username"
          type="text"
          value={username}
          onChange={e => setUsername(e.target.value)}
          className="form-input text-gray-900"
          placeholder={identifierPlaceholder || `Enter your ${identifierLabel}`}
          autoComplete="username"
          required
        />
      </div>
      <div>
        <label
          htmlFor={passwordId}
          className={`block text-sm font-medium mb-1 ${dark ? 'text-gray-200' : 'text-gray-700'}`}
        >
          Password
        </label>
        <div className="relative">
          <input
            id={passwordId}
            name="password"
            type={showPw ? 'text' : 'password'}
            value={password}
            onChange={e => setPassword(e.target.value)}
            className="form-input pr-10 text-gray-900"
            placeholder="Enter your password"
            autoComplete="current-password"
            required
          />
          <button
            type="button"
            onClick={() => setShowPw(!showPw)}
            aria-label={showPw ? 'Hide password' : 'Show password'}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-700 p-1 rounded"
          >
            {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        </div>
      </div>
      <button
        type="submit"
        disabled={loading}
        className={`w-full py-2.5 rounded-lg text-white font-semibold transition-all ${buttonClass} disabled:opacity-50 flex items-center justify-center gap-2`}
      >
        {loading ? <><Loader size={16} className="animate-spin" /> Signing in…</> : 'Sign In'}
      </button>
    </form>
  );
}

/* ─── Registration form ───────────────────────────────────────── */
function RegisterForm({ onBackToLogin }: { onBackToLogin: () => void }) {
  const [formData, setFormData] = useState({
    name: '',
    prn: '',
    class_course: '',
    semester: '1',
    gender: '',
    date_of_birth: '',
    phone: '',
    email: ''
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [submittedCreds, setSubmittedCreds] = useState<{ username: string; temporaryPassword: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!formData.name.trim() || !formData.prn.trim()) {
      setError('Full name and PRN are required.');
      return;
    }
    if (!formData.class_course) {
      setError('Please select your department / course.');
      return;
    }
    setLoading(true);
    try {
      const resReg = await api.post('/auth/register', formData);
      setSubmittedCreds({
        username: resReg.data.username,
        temporaryPassword: resReg.data.temporary_password || '',
      });
      toast.success('Registration request sent. Save your temporary password and wait for approval.', { duration: 7000 });
    } catch (err: any) {
      setError(getFriendlyAuthError(err, 'Registration failed. Please check your details and try again.'));
    } finally {
      setLoading(false);
    }
  };

  if (submittedCreds) {
    const copyCredentials = async () => {
      try {
        await navigator.clipboard.writeText(
          `Username: ${submittedCreds.username}\nTemporary Password: ${submittedCreds.temporaryPassword}`
        );
        setCopied(true);
        toast.success('Credentials copied');
      } catch {
        toast.error('Could not copy automatically. Please write them down.');
      }
    };

    return (
      <div className="space-y-4 text-center">
        <div className="mx-auto w-14 h-14 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center">
          <Shield size={28} />
        </div>
        <h3 className="text-xl font-bold text-gray-900">Registration Request Submitted</h3>
        <p className="text-sm text-gray-600">
          Your student account is awaiting admin or tutor approval. Save your credentials below—you will be asked to set a new password on your first sign-in.
        </p>
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-left space-y-2 text-sm">
          <div className="flex justify-between gap-2">
            <span className="text-gray-600">Username:</span>
            <code className="font-mono font-bold text-gray-900 break-all">{submittedCreds.username}</code>
          </div>
          {submittedCreds.temporaryPassword && (
            <div className="flex justify-between gap-2">
              <span className="text-gray-600">Temporary Password:</span>
              <code className="font-mono font-bold text-emerald-800 break-all">{submittedCreds.temporaryPassword}</code>
            </div>
          )}
        </div>
        {submittedCreds.temporaryPassword && (
          <button
            type="button"
            onClick={copyCredentials}
            className="btn-secondary w-full flex items-center justify-center gap-2"
          >
            {copied ? <Check size={16} className="text-emerald-600" /> : <Copy size={16} />}
            {copied ? 'Copied to Clipboard' : 'Copy Credentials'}
          </button>
        )}
        <button
          type="button"
          onClick={() => { setSubmittedCreds(null); setCopied(false); onBackToLogin(); }}
          className="w-full py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
        >
          Back to Login
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4" noValidate>
      {error && (
        <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
          {error}
        </div>
      )}
      <div>
        <label htmlFor="reg-name" className="form-label">Full Name *</label>
        <input
          id="reg-name"
          value={formData.name}
          onChange={e => setFormData({ ...formData, name: e.target.value.toUpperCase() })}
          className="form-input"
          placeholder="Enter your full name"
          autoComplete="name"
          required
        />
      </div>
      <div>
        <label htmlFor="reg-prn" className="form-label">PRN (Permanent Register Number) *</label>
        <input
          id="reg-prn"
          value={formData.prn}
          onChange={e => setFormData({ ...formData, prn: e.target.value })}
          className="form-input"
          placeholder="Enter your PRN"
          required
        />
      </div>
      <div>
        <label htmlFor="reg-dept" className="form-label">Department / Course *</label>
        <select
          id="reg-dept"
          value={formData.class_course}
          onChange={e => setFormData({ ...formData, class_course: e.target.value })}
          className="form-input bg-white"
          required
        >
          <option value="" disabled>-- Select Department --</option>
          {DEPARTMENTS.map(d => (
            <option key={d.code} value={d.code}>{d.name} ({d.code})</option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="reg-semester" className="form-label">Semester *</label>
        <select
          id="reg-semester"
          value={formData.semester}
          onChange={e => setFormData({ ...formData, semester: e.target.value })}
          className="form-input bg-white"
          required
        >
          {SEMESTERS.map(s => (
            <option key={s} value={s.toString()}>Semester {s}</option>
          ))}
        </select>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="reg-gender" className="form-label">Gender</label>
          <select
            id="reg-gender"
            value={formData.gender}
            onChange={e => setFormData({ ...formData, gender: e.target.value })}
            className="form-input bg-white"
          >
            <option value="">-- Select --</option>
            <option value="male">Male</option>
            <option value="female">Female</option>
            <option value="other">Other</option>
          </select>
        </div>
        <div>
          <label htmlFor="reg-dob" className="form-label">Date of Birth</label>
          <input
            id="reg-dob"
            type="date"
            value={formData.date_of_birth}
            onChange={e => setFormData({ ...formData, date_of_birth: e.target.value })}
            className="form-input"
          />
        </div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="reg-phone" className="form-label">Phone</label>
          <input
            id="reg-phone"
            type="tel"
            value={formData.phone}
            onChange={e => setFormData({ ...formData, phone: e.target.value })}
            className="form-input"
            placeholder="Phone number"
            autoComplete="tel"
          />
        </div>
        <div>
          <label htmlFor="reg-email" className="form-label">Email</label>
          <input
            id="reg-email"
            type="email"
            value={formData.email}
            onChange={e => setFormData({ ...formData, email: e.target.value })}
            className="form-input"
            placeholder="Email address"
            autoComplete="email"
          />
        </div>
      </div>
      <button
        type="submit"
        disabled={loading}
        className="w-full py-2.5 rounded-lg text-white font-semibold transition-all bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 disabled:opacity-50 flex items-center justify-center gap-2"
      >
        {loading ? <><Loader size={16} className="animate-spin" /> Registering…</> : 'Create Account'}
      </button>
      <p className="text-xs text-center text-gray-500 mt-4">
        Your unique username, chest number, and temporary password will be generated automatically.
      </p>
    </form>
  );
}

/* ─── Main Login page ─────────────────────────────────────────── */
export default function Login() {
  const adminSectionRef = useRef<HTMLDivElement>(null);
  const [activeTab, setActiveTab] = useState<'login' | 'register'>('login');
  const { token, user, logout } = useAuthStore();

  const routeAfterLogin = (authenticatedUser: any, navigate: any) => {
    if (authenticatedUser.mustChangePassword) {
      navigate('/change-password');
      return;
    }
    const routes: Record<string, string> = {
      owner: '/owner',
      superadmin: '/superadmin',
      admin: '/admin',
      judge: '/judge',
      tutor: '/tutor',
      student: '/student',
    };
    navigate(routes[authenticatedUser.role] || '/');
  };

  const scrollToAdmin = () => {
    adminSectionRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <div className="min-h-[100dvh] bg-gradient-to-br from-slate-900 via-emerald-950 to-slate-900">

      {/* ══════════════════════════════════════
          HERO / STUDENT SECTION  (full screen)
          ══════════════════════════════════════ */}
      <section className="min-h-[100dvh] flex flex-col items-center justify-center p-4 py-8 relative">

        {/* Background decorative blobs */}
        <div className="absolute inset-0 overflow-hidden pointer-events-none">
          <div className="absolute -top-40 -right-40 w-96 h-96 bg-emerald-500/10 rounded-full" />
          <div className="absolute -bottom-40 -left-40 w-96 h-96 bg-teal-500/10 rounded-full" />
        </div>

        <div className="relative w-full max-w-md">
          {token && user && (
            <div className="mb-4 p-3 rounded-xl bg-white/10 border border-white/20 text-white text-xs flex items-center justify-between gap-2 flex-wrap">
              <span>Signed in as <strong>{user.name}</strong> ({user.role})</span>
              <div className="flex items-center gap-2">
                <Link
                  to={user.mustChangePassword ? '/change-password' : `/${user.role}`}
                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 font-semibold"
                >
                  Continue
                </Link>
                <button
                  type="button"
                  onClick={() => logout()}
                  className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 font-semibold"
                >
                  Sign out
                </button>
              </div>
            </div>
          )}

          {/* Brand header */}
          <div className="text-center mb-8">
            <div className="inline-flex items-center justify-center w-20 h-20 bg-white/10 rounded-3xl mb-5 ring-1 ring-white/20">
              <Award size={40} className="text-emerald-400" />
            </div>
            <h1 className="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
              Sports &amp; Arts
            </h1>
            <p className="text-emerald-300/80 mt-1 text-base sm:text-lg">Management System</p>

            {/* Event category pills */}
            <div className="flex items-center justify-center gap-2 mt-4 flex-wrap">
              <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-purple-500/20 text-purple-300 text-xs font-medium">
                <Music size={11} /> Arts
              </span>
              <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-emerald-500/20 text-emerald-300 text-xs font-medium">
                <Trophy size={11} /> Sports
              </span>
              <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-amber-500/20 text-amber-300 text-xs font-medium">
                <Zap size={11} /> Track &amp; Field
              </span>
            </div>
          </div>

          {/* Student login/register card */}
          <div className="bg-white rounded-2xl shadow-xl overflow-hidden">
            {/* Tabs */}
            <div className="flex border-b border-gray-100" role="tablist" aria-label="Student authentication">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'login'}
                onClick={() => setActiveTab('login')}
                className={`flex-1 py-4 text-sm font-semibold transition-colors flex items-center justify-center gap-2 ${
                  activeTab === 'login' ? 'text-emerald-600 border-b-2 border-emerald-600 bg-emerald-50/50' : 'text-gray-500 hover:bg-gray-50'
                }`}
              >
                <GraduationCap size={18} /> Login
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'register'}
                onClick={() => setActiveTab('register')}
                className={`flex-1 py-4 text-sm font-semibold transition-colors flex items-center justify-center gap-2 ${
                  activeTab === 'register' ? 'text-emerald-600 border-b-2 border-emerald-600 bg-emerald-50/50' : 'text-gray-500 hover:bg-gray-50'
                }`}
              >
                <UserPlus size={18} /> Register
              </button>
            </div>

            <div className="p-6">
              {activeTab === 'login' ? (
                <>
                  <div className="mb-6">
                    <h2 className="text-xl font-bold text-gray-900">Student Login</h2>
                    <p className="text-sm text-gray-500 mt-1">Access your profile, events &amp; results</p>
                  </div>
                  <LoginForm
                    idPrefix="student"
                    buttonClass="bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800"
                    onSuccess={routeAfterLogin}
                    identifierLabel="PRN or Username"
                    identifierPlaceholder="Enter your PRN or username"
                  />
                  <div className="mt-5 p-3 bg-emerald-50 border border-emerald-100 rounded-lg">
                    <p className="text-xs text-emerald-800 text-center leading-relaxed">
                      Sign in with your PRN and the unique temporary password issued to you. First-time students will be prompted to set a personal password.
                    </p>
                  </div>
                </>
              ) : (
                <>
                  <div className="mb-6">
                    <h2 className="text-xl font-bold text-gray-900">Student Registration</h2>
                    <p className="text-sm text-gray-500 mt-1">Create an account to participate in events</p>
                  </div>
                  <RegisterForm onBackToLogin={() => setActiveTab('login')} />
                </>
              )}
            </div>
          </div>

          {/* Tutor link & Scroll-down hint */}
          <div className="mt-6 flex flex-col items-center gap-4">
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Link
                to="/tutor/login"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-indigo-200 hover:text-white transition-colors"
              >
                <Shield size={14} className="text-indigo-300" /> Tutor Login
              </Link>
              <Link
                to="/verify-certificate"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-emerald-200 hover:text-white transition-colors"
              >
                <Award size={14} className="text-emerald-300" /> Verify Certificate
              </Link>
            </div>
            <button
              type="button"
              onClick={scrollToAdmin}
              className="inline-flex flex-col items-center gap-1 text-white/60 hover:text-white/90 transition-colors group"
            >
              <span className="text-xs">Admin / Judge / Staff login</span>
              <ChevronDown
                size={20}
                className="animate-bounce group-hover:text-white"
              />
            </button>
          </div>
        </div>
      </section>

      {/* ══════════════════════════════════════
          STAFF PORTAL SECTION  (below the fold)
          ══════════════════════════════════════ */}
      <section
        ref={adminSectionRef}
        className="min-h-[100dvh] flex flex-col items-center justify-center p-4 py-12 bg-slate-950 relative"
      >
        {/* Background decorative blob */}
        <div className="absolute inset-0 overflow-hidden pointer-events-none">
          <div className="absolute top-20 right-20 w-80 h-80 bg-indigo-500/5 rounded-full blur-3xl" />
          <div className="absolute bottom-20 left-20 w-80 h-80 bg-blue-500/5 rounded-full blur-3xl" />
        </div>

        <div className="relative w-full max-w-5xl">

          {/* Section header */}
          <div className="text-center mb-10">
            <div className="inline-flex items-center justify-center w-12 h-12 bg-white/5 rounded-2xl mb-3 ring-1 ring-white/10">
              <Lock size={22} className="text-gray-300" />
            </div>
            <h2 className="text-2xl font-bold text-white">Staff &amp; Judge Portal</h2>
            <p className="text-gray-400 mt-1 text-sm">
              For super administrators, administrators, and assigned event judges
            </p>
          </div>

          {/* Three-column cards: Super Admin + Admin + Judge */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-6">

            {/* Super Admin card */}
            <div className="bg-gray-900 rounded-2xl overflow-hidden ring-1 ring-white/10">
              <div className="bg-gradient-to-r from-indigo-700 to-violet-700 p-4 flex items-center gap-3">
                <div className="w-9 h-9 bg-white/20 rounded-xl flex items-center justify-center">
                  <Shield size={18} className="text-white" />
                </div>
                <div>
                  <h3 className="font-bold text-white text-sm">Super Admin</h3>
                  <p className="text-indigo-100 text-xs">Full system control</p>
                </div>
              </div>
              <div className="p-5">
                <LoginForm
                  idPrefix="superadmin"
                  dark
                  buttonClass="bg-indigo-600 hover:bg-indigo-700"
                  onSuccess={routeAfterLogin}
                />
              </div>
            </div>

            {/* Admin card */}
            <div className="bg-gray-900 rounded-2xl overflow-hidden ring-1 ring-white/10">
              <div className="bg-gradient-to-r from-blue-700 to-cyan-700 p-4 flex items-center gap-3">
                <div className="w-9 h-9 bg-white/20 rounded-xl flex items-center justify-center">
                  <UserCog size={18} className="text-white" />
                </div>
                <div>
                  <h3 className="font-bold text-white text-sm">Admin</h3>
                  <p className="text-blue-100 text-xs">Manage students &amp; events</p>
                </div>
              </div>
              <div className="p-5">
                <LoginForm
                  idPrefix="admin"
                  dark
                  buttonClass="bg-blue-600 hover:bg-blue-700"
                  onSuccess={routeAfterLogin}
                />
              </div>
            </div>

            {/* Judge card */}
            <div className="bg-gray-900 rounded-2xl overflow-hidden ring-1 ring-white/10">
              <div className="bg-gradient-to-r from-purple-700 to-fuchsia-700 p-4 flex items-center gap-3">
                <div className="w-9 h-9 bg-white/20 rounded-xl flex items-center justify-center">
                  <Gavel size={18} className="text-white" />
                </div>
                <div>
                  <h3 className="font-bold text-white text-sm">Judge / Official</h3>
                  <p className="text-purple-100 text-xs">Score assigned events</p>
                </div>
              </div>
              <div className="p-5">
                <LoginForm
                  idPrefix="judge"
                  dark
                  buttonClass="bg-purple-600 hover:bg-purple-700"
                  onSuccess={routeAfterLogin}
                  identifierLabel="Judge Username"
                  identifierPlaceholder="Enter assigned judge username"
                />
              </div>
            </div>
          </div>

          {/* Judge info banner */}
          <div className="bg-gray-900/60 border border-white/10 rounded-xl p-5 text-center ring-1 ring-white/5">
            <div className="flex items-center justify-center gap-2 mb-2">
              <div className="w-7 h-7 bg-purple-500/20 rounded-lg flex items-center justify-center">
                <Trophy size={14} className="text-purple-300" />
              </div>
              <span className="text-white font-semibold text-sm">Judge Login Instructions</span>
            </div>
            <p className="text-gray-300 text-xs leading-relaxed max-w-2xl mx-auto">
              Judge accounts are created by administrators when you are assigned to an event or tournament match.
              Sign in using the <strong>Judge / Official</strong> form above with the username and temporary password provided by your administrator.
              On your first sign-in, you will set a personal password and complete your contact profile (name, email, and phone) before scoring assigned events.
            </p>
          </div>

          <div className="mt-6 flex items-center justify-center gap-5 flex-wrap">
            <Link to="/tutor/login" className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-300 hover:text-indigo-200 underline underline-offset-4">
              <Shield size={14} /> Tutor Login
            </Link>
            <Link to="/verify-certificate" className="inline-flex items-center gap-2 text-xs font-semibold text-indigo-300 hover:text-indigo-200 underline underline-offset-4">
              <Award size={14} /> Public Certificate Verification Portal
            </Link>
          </div>

          <p className="text-center text-gray-500 text-xs mt-4">
            &copy; {new Date().getFullYear()} Sports &amp; Arts Management System. All rights reserved.
          </p>
        </div>
      </section>
    </div>
  );
}
