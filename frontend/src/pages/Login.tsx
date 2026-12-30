import { ThemeControl } from '../theme/ThemeProvider';
import React, { useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import {
  Award, GraduationCap, Info, Loader, Shield, UserPlus, Trophy, Music, Zap,
  ArrowRight, Users
} from 'lucide-react';
import { PortalLoginForm } from '../components/auth/PortalLoginForm';
import api from '../lib/api';
import { getPortalHomePath } from '../lib/portalAuth';
import { useAuthStore } from '../store/authStore';
import { DEPARTMENTS, SEMESTERS } from '../lib/constants';
import toast from 'react-hot-toast';

function getFriendlyAuthError(err: any, fallback: string): string {
  if (!err?.response) {
    return 'Unable to reach the server. Please check your connection and try again.';
  }
  return err.response?.data?.error || fallback;
}

/* ─── Registration form ───────────────────────────────────────── */
function RegisterForm({ onBackToLogin }: { onBackToLogin: () => void }) {
  const [formData, setFormData] = useState({
    name: '',
    prn: '',
    class_course: '',
    semester: '',
    gender: '',
    date_of_birth: '',
    phone: '',
    email: '',
    password: '',
    confirmPassword: ''
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [registration, setRegistration] = useState<{ username: string } | null>(null);

  const updateField = (field: keyof typeof formData, value: string) => {
    setFormData(current => ({ ...current, [field]: value }));
    setFieldErrors(current => ({ ...current, [field]: '' }));
  };

  const focusFirstInvalidField = (errors: Record<string, string>) => {
    const firstField = Object.keys(errors)[0];
    const inputId = firstField === 'class_course' ? 'reg-dept' : `reg-${firstField}`;
    if (firstField) window.requestAnimationFrame(() => document.getElementById(inputId)?.focus());
  };

  const fieldClass = (field: string) =>
    `form-input ${fieldErrors[field] ? 'border-red-500 focus:border-red-500 focus:ring-red-200' : ''}`;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const errors: Record<string, string> = {};
    const name = formData.name.trim();
    const prn = formData.prn.trim();
    const phoneDigits = formData.phone.replace(/\D/g, '');
    if (formData.password.length < 6) errors.password = 'Enter a password of at least 6 characters.';
    if (formData.password !== formData.confirmPassword) errors.confirmPassword = 'Passwords do not match.';
    if (!name) errors.name = 'Full name is required.';
    else if (name.length < 2 || name.length > 100 || !/^[\p{L}][\p{L}\p{M} .'-]*$/u.test(name)) errors.name = 'Enter a valid full name.';
    if (!prn) errors.prn = 'PRN is required.';
    else if (!/^[A-Za-z0-9-]{3,32}$/.test(prn)) errors.prn = 'PRN must be 3–32 letters, numbers, or hyphens.';
    if (!formData.class_course.trim()) errors.class_course = 'Please select your department / course.';
    if (!formData.semester || !/^[1-6]$/.test(formData.semester)) errors.semester = 'Please select a semester from 1 to 6.';
    if (!formData.gender) errors.gender = 'Please select your gender.';
    if (!formData.date_of_birth) errors.date_of_birth = 'Date of birth is required.';
    else if (Number.isNaN(Date.parse(formData.date_of_birth)) || new Date(`${formData.date_of_birth}T00:00:00`) > new Date()) errors.date_of_birth = 'Enter a valid date of birth that is not in the future.';
    if (!formData.phone.trim()) errors.phone = 'Phone number is required.';
    else if (!/^\+?[0-9().\s-]{7,20}$/.test(formData.phone.trim()) || phoneDigits.length < 7 || phoneDigits.length > 15) errors.phone = 'Enter a valid phone number with 7–15 digits.';
    if (!formData.email.trim()) errors.email = 'Email address is required.';
    else if (formData.email.trim().length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(formData.email.trim())) errors.email = 'Enter a valid email address.';
    if (Object.keys(errors).length) {
      setFieldErrors(errors);
      setError('Please correct the highlighted fields.');
      focusFirstInvalidField(errors);
      return;
    }
    setLoading(true);
    try {
      const resReg = await api.post('/auth/register', formData);
      setRegistration({ username: resReg.data?.username || '' });
      toast.success('Registration successful');
    } catch (err: any) {
      const apiFieldErrors = err.response?.data?.fieldErrors;
      if (apiFieldErrors && typeof apiFieldErrors === 'object') {
        setFieldErrors(apiFieldErrors);
        focusFirstInvalidField(apiFieldErrors);
      }
      setError(getFriendlyAuthError(err, 'Registration failed. Please check your details and try again.'));
    } finally {
      setLoading(false);
    }
  };

  if (registration !== null) {
    return (
      <div className="space-y-4 text-center">
        <div className="mx-auto w-14 h-14 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center">
          <Shield size={28} />
        </div>
        <h3 className="text-xl font-bold text-gray-900">Registration Successful</h3>
        <p className="text-sm text-gray-600">
          Your registration request has been submitted for admin or tutor approval. Once approved, log in using the password you chose.
        </p>
        {registration.username && (
          <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-left text-sm">
            <div className="flex justify-between gap-2">
              <span className="text-gray-600">Assigned Username:</span>
              <code className="font-mono font-bold text-gray-900 break-all">{registration.username}</code>
            </div>
          </div>
        )}
        <button
          type="button"
          onClick={() => { setRegistration(null); onBackToLogin(); }}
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
          onChange={e => updateField('name', e.target.value.toUpperCase())}
          className={fieldClass('name')}
          placeholder="Enter your full name"
          autoComplete="name"
          required
          maxLength={100}
          aria-invalid={Boolean(fieldErrors.name)}
        />
        {fieldErrors.name && <p role="alert" className="mt-1 text-xs text-red-600">{fieldErrors.name}</p>}
      </div>
      <div>
        <label htmlFor="reg-prn" className="form-label">PRN (Permanent Register Number) *</label>
        <input
          id="reg-prn"
          value={formData.prn}
          onChange={e => updateField('prn', e.target.value)}
          className={fieldClass('prn')}
          placeholder="Enter your PRN"
          required
          maxLength={32}
          aria-invalid={Boolean(fieldErrors.prn)}
        />
        {fieldErrors.prn && <p role="alert" className="mt-1 text-xs text-red-600">{fieldErrors.prn}</p>}
      </div>
      <div>
        <label htmlFor="reg-dept" className="form-label">Department / Course *</label>
        <select
          id="reg-dept"
          value={formData.class_course}
          onChange={e => updateField('class_course', e.target.value)}
          className={`${fieldClass('class_course')} bg-white`}
          required
          aria-invalid={Boolean(fieldErrors.class_course)}
        >
          <option value="" disabled>-- Select Department --</option>
          {DEPARTMENTS.map(d => (
            <option key={d.code} value={d.code}>{d.name} ({d.code})</option>
          ))}
        </select>
        {fieldErrors.class_course && <p role="alert" className="mt-1 text-xs text-red-600">{fieldErrors.class_course}</p>}
      </div>
      <div>
        <label htmlFor="reg-semester" className="form-label">Semester *</label>
        <select
          id="reg-semester"
          value={formData.semester}
          onChange={e => updateField('semester', e.target.value)}
          className={`${fieldClass('semester')} bg-white`}
          required
          aria-invalid={Boolean(fieldErrors.semester)}
        >
          <option value="" disabled>-- Select Semester --</option>
          {SEMESTERS.map(s => (
            <option key={s} value={s.toString()}>Semester {s}</option>
          ))}
        </select>
        {fieldErrors.semester && <p role="alert" className="mt-1 text-xs text-red-600">{fieldErrors.semester}</p>}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="reg-gender" className="form-label">Gender *</label>
          <select
            id="reg-gender"
            value={formData.gender}
            onChange={e => updateField('gender', e.target.value)}
            className={`${fieldClass('gender')} bg-white`}
            required
            aria-invalid={Boolean(fieldErrors.gender)}
          >
            <option value="" disabled>-- Select --</option>
            <option value="male">Male</option>
            <option value="female">Female</option>
            <option value="other">Other</option>
          </select>
          {fieldErrors.gender && <p role="alert" className="mt-1 text-xs text-red-600">{fieldErrors.gender}</p>}
        </div>
        <div>
          <label htmlFor="reg-dob" className="form-label">Date of Birth *</label>
          <input
            id="reg-dob"
            type="date"
            value={formData.date_of_birth}
            onChange={e => updateField('date_of_birth', e.target.value)}
            className={fieldClass('date_of_birth')}
            max={new Date().toISOString().slice(0, 10)}
            required
            aria-invalid={Boolean(fieldErrors.date_of_birth)}
          />
          {fieldErrors.date_of_birth && <p role="alert" className="mt-1 text-xs text-red-600">{fieldErrors.date_of_birth}</p>}
        </div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="reg-phone" className="form-label">Phone *</label>
          <input
            id="reg-phone"
            type="tel"
            value={formData.phone}
            onChange={e => updateField('phone', e.target.value)}
            className={fieldClass('phone')}
            placeholder="Phone number"
            autoComplete="tel"
            required
            maxLength={20}
            aria-invalid={Boolean(fieldErrors.phone)}
          />
          {fieldErrors.phone && <p role="alert" className="mt-1 text-xs text-red-600">{fieldErrors.phone}</p>}
        </div>
        <div>
          <label htmlFor="reg-email" className="form-label">Email *</label>
          <input
            id="reg-email"
            type="email"
            value={formData.email}
            onChange={e => updateField('email', e.target.value)}
            className={fieldClass('email')}
            placeholder="Email address"
            autoComplete="email"
            required
            maxLength={254}
            aria-invalid={Boolean(fieldErrors.email)}
          />
          {fieldErrors.email && <p role="alert" className="mt-1 text-xs text-red-600">{fieldErrors.email}</p>}
        </div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div><label htmlFor="reg-password" className="form-label">Password *</label>
          <input id="reg-password" type="password" autoComplete="new-password" className={fieldClass('password')} required minLength={6} value={formData.password} onChange={e => updateField('password', e.target.value)} />
          {fieldErrors.password && <p role="alert" className="text-xs text-red-600">{fieldErrors.password}</p>}
        </div>
        <div><label htmlFor="reg-confirmPassword" className="form-label">Confirm password *</label>
          <input id="reg-confirmPassword" type="password" autoComplete="new-password" className={fieldClass('confirmPassword')} required value={formData.confirmPassword} onChange={e => updateField('confirmPassword', e.target.value)} />
          {fieldErrors.confirmPassword && <p role="alert" className="text-xs text-red-600">{fieldErrors.confirmPassword}</p>}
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
        Your unique username and chest number will be assigned automatically. Use the password you chose to sign in after approval.
      </p>
    </form>
  );
}

/* ─── Main Login page ─────────────────────────────────────────── */
export default function Login() {
  const [activeTab, setActiveTab] = useState<'login' | 'register'>('login');
  const { token, user, logout } = useAuthStore();

  if (token && user && user.role !== 'student') {
    return <Navigate to={user.mustChangePassword ? '/change-password' : getPortalHomePath(user.role)} replace />;
  }

  return (
    <div className="tx-auth-shell min-h-[100dvh] overflow-x-clip px-4 py-8 sm:px-6 sm:py-12">
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
        <div className="absolute -right-40 -top-48 h-96 w-96 rounded-full bg-emerald-400/10 blur-3xl" />
        <div className="absolute -bottom-48 -left-40 h-96 w-96 rounded-full bg-teal-400/10 blur-3xl" />
      </div>

      <div className="tx-auth-tools"><ThemeControl /></div>
      <main className="relative mx-auto w-full max-w-2xl">
          {token && user && (
            <div className="mb-6 flex flex-wrap items-center justify-between gap-3 tx-auth-card rounded-2xl p-3 text-xs text-gray-700">
              <span>Signed in as <strong>{user.name}</strong> ({user.role})</span>
              <div className="flex items-center gap-2">
                <Link
                  to={user.mustChangePassword ? '/change-password' : `/${user.role}`}
                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                >
                  Continue
                </Link>
                <button
                  type="button"
                  onClick={() => logout()}
                  className="px-2.5 py-1 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 font-semibold"
                >
                  Sign out
                </button>
              </div>
            </div>
          )}

          {/* Brand header */}
          <header className="mb-8 text-center sm:mb-10">
            <div className="mb-4 inline-flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-700 to-teal-700 shadow-lg shadow-emerald-950/30 ring-1 ring-white/30 sm:h-[4.5rem] sm:w-[4.5rem]">
              <Award size={36} className="text-white" />
            </div>
            <h1 className="tx-auth-title text-3xl font-extrabold tracking-tight sm:text-4xl">
              TalentX
            </h1>
            <p className="mt-2 tx-auth-copy text-base sm:text-lg">Sports, Arts &amp; Track &amp; Field Portal</p>
            <p className="mx-auto mt-2 max-w-xl tx-auth-copy text-sm leading-relaxed">
              Sign in to manage your profile, take part in campus events, and celebrate your achievements.
            </p>

            {/* Event category pills */}
            <div className="flex items-center justify-center gap-2 mt-4 flex-wrap">
              <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-purple-100 text-purple-700 text-xs font-medium">
                <Music size={11} /> Arts
              </span>
              <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-emerald-100 text-emerald-700 text-xs font-medium">
                <Trophy size={11} /> Sports
              </span>
              <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-amber-100 text-amber-700 text-xs font-medium">
                <Zap size={11} /> Track &amp; Field
              </span>
            </div>
          </header>

          <div className="space-y-5">
          {/* Student login/register card */}
          <section aria-labelledby="student-card-title" className="overflow-hidden tx-auth-card rounded-3xl">
            {/* Tabs */}
            <div className="flex border-b border-gray-100 bg-gray-50/80" role="tablist" aria-label="Student authentication">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'login'}
                onClick={() => setActiveTab('login')}
                className={`min-h-14 flex-1 border-b-2 py-4 text-sm font-semibold transition-colors duration-200 flex items-center justify-center gap-2 ${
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
                className={`min-h-14 flex-1 border-b-2 py-4 text-sm font-semibold transition-colors duration-200 flex items-center justify-center gap-2 ${
                  activeTab === 'register' ? 'text-emerald-600 border-b-2 border-emerald-600 bg-emerald-50/50' : 'text-gray-500 hover:bg-gray-50'
                }`}
              >
                <UserPlus size={18} /> Register
              </button>
            </div>

            <div key={activeTab} className="tx-tab-panel p-5 sm:p-7">
              {activeTab === 'login' ? (
                <>
                  <div className="mb-6 flex items-start gap-3">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700"><GraduationCap size={23} /></div>
                    <div>
                      <h2 id="student-card-title" className="text-xl font-bold text-gray-900">Student Login</h2>
                      <p className="mt-1 text-sm text-gray-500">Access your profile, events &amp; results</p>
                    </div>
                  </div>
                  <PortalLoginForm
                    role="student"
                    idPrefix="student"
                    buttonClass="bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800"
                    buttonLabel="Sign In as Student"
                    identifierLabel="PRN or Username"
                    identifierPlaceholder="Enter your PRN or username"
                  />
                  <div className="mt-5 flex gap-2.5 rounded-xl border border-emerald-100 bg-emerald-50 p-3.5">
                    <Info size={16} className="mt-0.5 shrink-0 text-emerald-700" />
                    <p className="text-xs leading-relaxed text-emerald-900">
                      Use the password you choose here to sign in after approval.
                    </p>
                  </div>
                </>
              ) : (
                <>
                  <div className="mb-6 flex items-start gap-3">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700"><UserPlus size={21} /></div>
                    <div>
                      <h2 id="student-card-title" className="text-xl font-bold text-gray-900">Student Registration</h2>
                      <p className="mt-1 text-sm text-gray-500">Create an account to participate in events</p>
                    </div>
                  </div>
                  <RegisterForm onBackToLogin={() => setActiveTab('login')} />
                </>
              )}
            </div>
          </section>

          {/* Public certificate verification entry */}
          <section aria-labelledby="certificate-card-title" className="tx-auth-card tx-lift rounded-3xl p-5 sm:p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700"><Award size={22} /></div>
                <div>
                  <h2 id="certificate-card-title" className="text-lg font-bold text-gray-900">Verify Certificate</h2>
                  <p className="mt-1 max-w-2xl text-sm text-gray-600">Check the authenticity and status of a TalentX certificate using its certificate ID or verification code.</p>
                </div>
              </div>
              <Link to="/verify-certificate" className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white transition duration-200 hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2">
                Open certificate verification <ArrowRight size={16} />
              </Link>
            </div>
          </section>
          </div>

          <div className="mt-6 text-center">
            <Link to="/staff" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-gray-300 bg-white px-5 py-3 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-100 hover:text-gray-900">
              <Users size={16} /> Staff Portal
            </Link>
          </div>

          <footer className="mt-8 text-center tx-auth-copy text-xs">
            &copy; {new Date().getFullYear()} TalentX. All rights reserved.
          </footer>
      </main>
    </div>
  );
}
