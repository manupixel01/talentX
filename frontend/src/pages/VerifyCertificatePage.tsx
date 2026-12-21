import { ThemeControl } from '../theme/ThemeProvider';
import React, { useState, useEffect, useCallback } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { ShieldCheck, ShieldAlert, Search, Award, ArrowLeft } from 'lucide-react';
import api from '../lib/api';
import { getCertTypeLabel, formatDate } from '../lib/utils';

export function VerifyCertificatePage() {
  const { code: routeCode } = useParams();
  const navigate = useNavigate();
  const [input, setInput] = useState(routeCode || '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<any>(null);

  const runVerify = useCallback(async (lookup: string) => {
    const clean = lookup.trim();
    setResult(null);
    if (!clean) {
      setError('Please enter a Certificate ID or Verification Code.');
      return;
    }
    if (clean.length > 64) {
      setError('Certificate ID or verification code is too long (maximum 64 characters).');
      return;
    }
    if (!/^[A-Za-z0-9-]{6,40}$/.test(clean)) {
      setError('Invalid certificate ID or verification code format. Use 6–40 letters, numbers, or hyphens.');
      return;
    }

    setLoading(true);
    setError('');
    try {
      const res = await api.get(`/certificates/verify/${encodeURIComponent(clean)}`);
      setResult(res.data);
    } catch (err: any) {
      if (!err?.response) {
        setError('Unable to reach the verification server. Please check your connection and try again.');
      } else {
        setError(err.response?.data?.error || 'Certificate verification failed');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (routeCode !== undefined) {
      setInput(routeCode);
      void runVerify(routeCode);
    }
  }, [routeCode, runVerify]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = input.trim();
    if (!clean) {
      setResult(null);
      setError('Please enter a Certificate ID or Verification Code.');
      return;
    }
    if (clean.length > 64) {
      setResult(null);
      setError('Certificate ID or verification code is too long (maximum 64 characters).');
      return;
    }
    if (!/^[A-Za-z0-9-]{6,40}$/.test(clean)) {
      setResult(null);
      setError('Invalid certificate ID or verification code format. Use 6–40 letters, numbers, or hyphens.');
      return;
    }
    if (routeCode?.trim() === clean) {
      void runVerify(clean);
    } else {
      navigate(`/verify-certificate/${encodeURIComponent(clean)}`, { replace: true });
    }
  };

  return (
    <div className="min-h-[100dvh] tx-public-surface flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-xl space-y-6">
        <div className="flex items-center justify-between gap-2">
          <Link to="/login" className="inline-flex items-center gap-1.5 text-sm font-medium text-indigo-700 hover:underline">
            <ArrowLeft size={16} /> Back to Portal Login
          </Link>
          <ThemeControl />
        </div>

        <div className="card space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
              <Award size={24} />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl font-bold text-gray-900">Certificate Verification</h1>
              <p className="text-xs text-gray-500">Verify authenticity using a Certificate ID or Verification Code.</p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-2" noValidate>
            <label htmlFor="verify-cert-input" className="form-label">
              Certificate ID or Verification Code
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1 min-w-0">
                <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
                <input
                  id="verify-cert-input"
                  value={input}
                  onChange={e => setInput(e.target.value)}
                  placeholder="CERT-YYYY-... or VER-YYYY-..."
                  className="form-input pl-9 font-mono text-sm"
                  maxLength={100}
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
              <button type="submit" disabled={loading} className="btn-primary shrink-0">
                {loading ? 'Checking...' : 'Verify'}
              </button>
            </div>
          </form>

          {error && (
            <div role="alert" className="p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700 flex items-start gap-2">
              <ShieldAlert size={18} className="flex-shrink-0 mt-0.5" />
              <span className="break-words">{error}</span>
            </div>
          )}

          {result && (
            <div className={`p-5 rounded-xl border-2 space-y-4 ${
              result.status === 'revoked' ? 'bg-red-50/70 border-red-300' : 'bg-emerald-50/70 border-emerald-300'
            }`}>
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2 min-w-0">
                  {result.status === 'revoked' ? (
                    <ShieldAlert size={22} className="text-red-600 shrink-0" />
                  ) : (
                    <ShieldCheck size={22} className="text-emerald-600 shrink-0" />
                  )}
                  <span className={`font-bold text-base sm:text-lg ${result.status === 'revoked' ? 'text-red-800' : 'text-emerald-800'}`}>
                    {result.status === 'revoked' ? 'CERTIFICATE REVOKED' : 'VERIFIED VALID CERTIFICATE'}
                  </span>
                </div>
                <span className="font-mono text-xs px-2.5 py-1 rounded-full bg-white border border-gray-200 text-gray-700 break-all">
                  {result.verification_code}
                </span>
              </div>

              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm pt-2 border-t border-gray-200/70">
                <div>
                  <dt className="text-xs text-gray-500">Certificate Holder</dt>
                  <dd className="font-bold text-gray-900 break-words">{result.holder_name}</dd>
                </div>
                <div>
                  <dt className="text-xs text-gray-500">Certificate ID</dt>
                  <dd className="font-mono text-gray-900 break-all">{result.cert_id}</dd>
                </div>
                <div>
                  <dt className="text-xs text-gray-500">Event</dt>
                  <dd className="font-semibold text-gray-900 break-words">{result.event_name} ({result.category_name})</dd>
                </div>
                <div>
                  <dt className="text-xs text-gray-500">Award</dt>
                  <dd className="font-semibold text-gray-900">{getCertTypeLabel(result.award)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-gray-500">Issue Date</dt>
                  <dd className="text-gray-900">{formatDate(result.issued_at)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-gray-500">Issuing Institution</dt>
                  <dd className="text-gray-900 break-words">{result.institution_name}</dd>
                </div>
              </dl>

              {result.status === 'revoked' && (
                <div className="p-3 rounded-lg bg-red-100 text-red-900 text-xs break-words">
                  <strong>Revocation Reason:</strong> {result.revoke_reason}
                  {result.revoked_at && <span className="block mt-1">Revoked on: {formatDate(result.revoked_at)}</span>}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
