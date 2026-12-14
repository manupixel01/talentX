import React from 'react';
import { Link, Navigate } from 'react-router-dom';
import { ArrowLeft, Award, GraduationCap } from 'lucide-react';
import { PortalLoginForm } from '../components/auth/PortalLoginForm';
import { getPortalHomePath } from '../lib/portalAuth';
import { STAFF_PORTALS, StaffPortalRole } from '../lib/portalRoles';
import { useAuthStore } from '../store/authStore';

const COLOR_STYLES = {
  emerald: { header: 'from-emerald-700 to-teal-600', button: 'bg-emerald-600 hover:bg-emerald-700' },
  blue: { header: 'from-blue-700 to-cyan-600', button: 'bg-blue-600 hover:bg-blue-700' },
  violet: { header: 'from-violet-700 to-purple-600', button: 'bg-violet-600 hover:bg-violet-700' },
  indigo: { header: 'from-indigo-700 to-sky-600', button: 'bg-indigo-600 hover:bg-indigo-700' },
} as const;

export default function RoleLoginPage({ role }: { role: StaffPortalRole }) {
  const { token, user } = useAuthStore();
  const portal = STAFF_PORTALS.find(item => item.role === role)!;
  const styles = COLOR_STYLES[portal.color];
  const Icon = portal.icon;

  if (token && user) {
    return <Navigate to={user.mustChangePassword ? '/change-password' : getPortalHomePath(user.role)} replace />;
  }

  return (
    <main className="relative flex min-h-[100dvh] items-center justify-center overflow-hidden bg-gradient-to-br from-slate-950 via-emerald-950 to-slate-900 px-4 py-8 sm:px-6">
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
        <div className="absolute -right-32 -top-40 h-80 w-80 rounded-full bg-emerald-400/10 blur-3xl" />
        <div className="absolute -bottom-40 -left-32 h-80 w-80 rounded-full bg-teal-400/10 blur-3xl" />
      </div>

      <div className="relative w-full max-w-md">
        <header className="mb-7 text-center">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-400 to-teal-500 shadow-lg shadow-emerald-950/30 ring-1 ring-white/30">
            <Award size={30} className="text-white" />
          </div>
          <Link to="/staff" className="text-3xl font-extrabold tracking-tight text-white transition-colors hover:text-emerald-200">TalentX</Link>
          <p className="mt-1 text-sm text-emerald-100/75">Sports, Arts &amp; Track &amp; Field Portal</p>
        </header>

        <section className="overflow-hidden rounded-3xl border border-white/70 bg-white shadow-2xl shadow-slate-950/25">
          <div className={`bg-gradient-to-r ${styles.header} px-6 py-5 text-white sm:px-7`}>
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/15 ring-1 ring-white/25"><Icon size={24} /></div>
              <div>
                <h1 className="text-xl font-bold sm:text-2xl">{portal.title}</h1>
                <p className="mt-1 text-sm text-white/85">{portal.description}</p>
              </div>
            </div>
          </div>
          <div className="p-5 sm:p-7">
            <PortalLoginForm
              role={role}
              idPrefix={`${role}-login`}
              identifierLabel={`${portal.title.replace(' Login', '')} Username`}
              identifierPlaceholder={`Enter your ${portal.title.replace(' Login', '').toLowerCase()} username`}
              buttonLabel={`Sign In as ${portal.title.replace(' Login', '')}`}
              buttonClass={styles.button}
            />
            <div className="mt-5 rounded-xl border border-gray-100 bg-gray-50 p-3.5 text-xs leading-relaxed text-gray-600">
              This page only accepts {portal.title.replace(' Login', '')} accounts. Student accounts must use Student Login.
            </div>
          </div>
        </section>

        <nav className="mt-5 flex flex-wrap items-center justify-between gap-3 text-sm" aria-label="Login navigation">
          <Link to="/staff" className="inline-flex items-center gap-1.5 font-medium text-emerald-100/85 transition-colors hover:text-white">
            <ArrowLeft size={15} /> Back to Staff Portal
          </Link>
          <Link to="/login" className="inline-flex items-center gap-1.5 font-medium text-slate-300 transition-colors hover:text-white">
            <GraduationCap size={16} /> Main Login
          </Link>
        </nav>
      </div>
    </main>
  );
}
