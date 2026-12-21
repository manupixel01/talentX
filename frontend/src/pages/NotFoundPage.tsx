import React from 'react';
import { Link } from 'react-router-dom';
import { FileQuestion, Home, ArrowLeft, Award } from 'lucide-react';
import { useAuthStore } from '../store/authStore';

export function NotFoundPage({ embedded = false }: { embedded?: boolean }) {
  const { token, user } = useAuthStore();
  const homePath = token && user?.role ? `/${user.role}` : '/login';
  const homeLabel = token && user?.role ? 'Back to Dashboard' : 'Go to Login';

  const card = (
    <div className="w-full max-w-md bg-white rounded-2xl shadow-sm border border-gray-200 p-6 sm:p-8 text-center space-y-5">
      <div className="mx-auto w-16 h-16 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
        <FileQuestion size={34} />
      </div>
      <div className="space-y-2">
        <p className="text-xs font-bold uppercase tracking-widest text-indigo-600">Error 404</p>
        <h1 className="text-2xl font-bold text-gray-900">Page Not Found</h1>
        <p className="text-sm text-gray-600">
          The page you are looking for does not exist or may have been moved.
        </p>
      </div>
      <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
        <Link to={homePath} className="btn-primary flex-1 inline-flex items-center justify-center gap-2">
          <Home size={16} /> {homeLabel}
        </Link>
        <Link to="/verify-certificate" className="btn-secondary flex-1 inline-flex items-center justify-center gap-2">
          <Award size={16} /> Verify Certificate
        </Link>
      </div>
      <div>
        <button
          type="button"
          onClick={() => window.history.back()}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-500 hover:text-gray-800"
        >
          <ArrowLeft size={14} /> Go back to previous page
        </button>
      </div>
    </div>
  );

  if (embedded) {
    return <div className="min-h-[55vh] flex items-center justify-center p-4">{card}</div>;
  }

  return (
    <div className="min-h-[100dvh] tx-public-surface flex items-center justify-center p-4">
      {card}
    </div>
  );
}

export default NotFoundPage;
