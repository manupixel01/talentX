import React, { Component, Suspense, lazy, useEffect, useState } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useAuthStore } from './store/authStore';
import { LoadingSkeleton } from './components/ui/LoadingSkeleton';
import { lazyNamed } from './lib/lazyNamed';
import { getPageTitle } from './lib/pageTitles';
import api from './lib/api';
import { getPortalHomePath } from './lib/portalAuth';

const Login = lazy(() => import('./pages/Login'));
const TutorLogin = lazy(() => import('./pages/TutorLogin'));
const RoleLoginPage = lazy(() => import('./pages/RoleLoginPage'));
const StaffPortalPage = lazy(() => import('./pages/StaffPortalPage'));
const ForcePasswordChange = lazy(() => import('./pages/ForcePasswordChange'));
const AdminLayout = lazy(() => import('./layouts/AdminLayout'));
const JudgeLayout = lazy(() => import('./layouts/JudgeLayout'));
const StudentLayout = lazy(() => import('./layouts/StudentLayout'));
const TutorLayout = lazy(() => import('./layouts/TutorLayout'));
const VerifyCertificatePage = lazyNamed(() => import('./pages/VerifyCertificatePage'), 'VerifyCertificatePage');
const NotFoundPage = lazyNamed(() => import('./pages/NotFoundPage'), 'NotFoundPage');

const VALID_ROLES = new Set(['owner', 'superadmin', 'admin', 'judge', 'student', 'tutor']);

class AppErrorBoundary extends Component<
  { children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-[100dvh] bg-gray-50 flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white rounded-2xl shadow-sm border border-gray-200 p-6 text-center space-y-4">
            <h1 className="text-xl font-bold text-gray-900">Something went wrong</h1>
            <p className="text-sm text-gray-600">
              An unexpected error occurred while loading this view. Please reload the page.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="btn-primary w-full"
            >
              Reload Page
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function RouteFallback() {
  return (
    <div className="min-h-[50vh] p-4 sm:p-6">
      <LoadingSkeleton />
    </div>
  );
}

function RouteEffects() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
    document.title = getPageTitle(pathname);
  }, [pathname]);
  return null;
}

function PrivateRoute({
  children,
  allowedRoles,
  redirectTo = '/login',
}: {
  children: React.ReactNode;
  allowedRoles: string[];
  redirectTo?: string;
}) {
  const { token, user } = useAuthStore();
  const sessionVerified = useAuthStore(state => state.sessionVerified);
  const location = useLocation();
  if (token && !sessionVerified) {
    return <RouteFallback />;
  }
  if (!token || !user || !VALID_ROLES.has(user.role)) {
    return <Navigate to={redirectTo} replace />;
  }
  if (user.mustChangePassword && location.pathname !== '/change-password') {
    return <Navigate to="/change-password" replace />;
  }
  if (!allowedRoles.includes(user.role)) {
    return <Navigate to={getPortalHomePath(user.role)} replace />;
  }
  return <>{children}</>;
}

export default function App() {
  const { token, user, sessionVerified, login, logout, setSessionVerified } = useAuthStore();
  const [verificationError, setVerificationError] = useState(false);
  const [verificationAttempt, setVerificationAttempt] = useState(0);
  const hasValidSession = Boolean(token && user && sessionVerified && VALID_ROLES.has(user.role));

  useEffect(() => {
    if (!token) {
      if (!sessionVerified) setSessionVerified(true);
      return;
    }
    if (sessionVerified) return;

    let active = true;
    setVerificationError(false);
    api.get('/auth/me')
      .then(({ data }) => {
        if (!active) return;
        if (!data?.id || !VALID_ROLES.has(data.role)) {
          logout();
          return;
        }
        // Refresh any locally stored role from the backend-verified session identity.
        login(token, data);
      })
      .catch((error) => {
        if (!active) return;
        if (error.response?.status === 401 || error.response?.status === 403) logout();
        else setVerificationError(true);
      });

    return () => { active = false; };
  }, [token, sessionVerified, login, logout, setSessionVerified, verificationAttempt]);

  if (token && !sessionVerified && verificationError) {
    return <main className="min-h-[50vh] flex flex-col items-center justify-center gap-4 p-6">
      <p role="alert">Your session could not be verified. Check your connection and try again.</p>
      <button className="btn-primary" onClick={() => setVerificationAttempt(n => n + 1)}>Retry</button>
      <button className="btn-secondary" onClick={logout}>Sign out</button>
    </main>;
  }

  return (
    <AppErrorBoundary>
      <RouteEffects />
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/staff" element={<StaffPortalPage />} />
          <Route path="/judge/login" element={<RoleLoginPage role="judge" />} />
          <Route path="/admin/login" element={<RoleLoginPage role="admin" />} />
          <Route path="/superadmin/login" element={<RoleLoginPage role="superadmin" />} />
          <Route path="/owner/login" element={<RoleLoginPage role="owner" />} />
          <Route path="/verify-certificate" element={<VerifyCertificatePage />} />
          <Route path="/verify-certificate/:code" element={<VerifyCertificatePage />} />
          <Route path="/change-password" element={<ForcePasswordChange />} />

          <Route path="/owner/*" element={
            <PrivateRoute allowedRoles={['owner']} redirectTo="/login">
              <AdminLayout role="owner" />
            </PrivateRoute>
          } />

          <Route path="/superadmin/*" element={
            <PrivateRoute allowedRoles={['superadmin']} redirectTo="/superadmin/login">
              <AdminLayout role="superadmin" />
            </PrivateRoute>
          } />

          <Route path="/admin/*" element={
            <PrivateRoute allowedRoles={['admin']} redirectTo="/admin/login">
              <AdminLayout role="admin" />
            </PrivateRoute>
          } />

          <Route path="/judge/*" element={
            <PrivateRoute allowedRoles={['judge']} redirectTo="/judge/login">
              <JudgeLayout />
            </PrivateRoute>
          } />

          <Route path="/tutor/login" element={<TutorLogin />} />

          <Route path="/tutor/*" element={
            <PrivateRoute allowedRoles={['tutor']} redirectTo="/tutor/login">
              <TutorLayout />
            </PrivateRoute>
          } />

          <Route path="/student/*" element={
            <PrivateRoute allowedRoles={['student']}>
              <StudentLayout />
            </PrivateRoute>
          } />

          <Route path="/" element={
            hasValidSession ? (
              <Navigate to={user!.mustChangePassword ? '/change-password' : getPortalHomePath(user!.role)} replace />
            ) : (
              <Navigate to="/login" replace />
            )
          } />

          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Suspense>
    </AppErrorBoundary>
  );
}
