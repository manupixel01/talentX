import { ThemeControl } from '../theme/ThemeProvider';
import React from 'react';
import { Link, Navigate } from 'react-router-dom';
import { ArrowRight, Award, GraduationCap } from 'lucide-react';
import { STAFF_PORTALS } from '../lib/portalRoles';
import { getPortalHomePath } from '../lib/portalAuth';
import { useAuthStore } from '../store/authStore';

const CARD_STYLES = {
  emerald: 'bg-emerald-100 text-emerald-700 group-hover:bg-emerald-600 group-hover:text-white',
  blue: 'bg-blue-100 text-blue-700 group-hover:bg-blue-600 group-hover:text-white',
  violet: 'bg-violet-100 text-violet-700 group-hover:bg-violet-600 group-hover:text-white',
  indigo: 'bg-indigo-100 text-indigo-700 group-hover:bg-indigo-600 group-hover:text-white',
} as const;

export default function StaffPortalPage() {
  const { token, user } = useAuthStore();
  if (token && user) {
    return <Navigate to={user.mustChangePassword ? '/change-password' : getPortalHomePath(user.role)} replace />;
  }

  const mainRoles = STAFF_PORTALS;

  return (
    <main className="tx-auth-shell min-h-[100dvh] overflow-x-clip px-4 py-8 sm:px-6 sm:py-12">
      <div className="tx-auth-tools"><ThemeControl /></div>
      <div className="mx-auto w-full max-w-5xl">
        <header className="mb-8 text-center sm:mb-10">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-400 to-teal-500 shadow-lg shadow-emerald-950/30 ring-1 ring-white/30">
            <Award size={34} className="text-white" />
          </div>
          <Link to="/login" className="tx-auth-title text-3xl font-extrabold tracking-tight sm:text-4xl">TalentX</Link>
          <h1 className="mt-2 tx-auth-title text-xl font-bold sm:text-2xl">Staff Portal</h1>
          <p className="mx-auto mt-2 max-w-xl tx-auth-copy text-sm leading-relaxed">Choose the login that matches your account role.</p>
        </header>

        <section aria-label="Staff login options" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {mainRoles.map(portal => {
            const Icon = portal.icon;
            return (
              <Link key={portal.role} to={`/${portal.role}/login`} className="tx-auth-card tx-lift group rounded-2xl p-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950">
                <div className={`mb-4 flex h-12 w-12 items-center justify-center rounded-xl transition-colors duration-200 ${CARD_STYLES[portal.color]}`}><Icon size={23} /></div>
                <h2 className="font-bold text-gray-900">{portal.title}</h2>
                <p className="mt-2 min-h-10 text-sm leading-relaxed text-gray-600">{portal.description}</p>
                <span className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-700">Continue <ArrowRight size={15} className="transition-transform group-hover:translate-x-1" /></span>
              </Link>
            );
          })}
        </section>

        <footer className="mt-7 flex flex-wrap items-center justify-center gap-5 text-sm">
          <Link to="/login" className="inline-flex items-center gap-1.5 tx-auth-link transition-colors"><GraduationCap size={16} /> Back to Main Login</Link>
          <Link to="/verify-certificate" className="text-slate-300 underline decoration-white/30 underline-offset-4 transition-colors hover:text-white">Verify Certificate</Link>
        </footer>
      </div>
    </main>
  );
}
