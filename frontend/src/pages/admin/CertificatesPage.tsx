import React, { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import api from '../../lib/api';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';
import { CertificatePreview, downloadCertificateBatch } from '../../components/CertificatePreview';
import { Modal } from '../../components/ui/Modal';
import { VirtualTableBody } from '../../components/ui/VirtualTableBody';
import { useProgressiveList } from '../../hooks/useProgressiveList';
import { Certificate } from '../../types';
import { X, Award, Search, Upload, Download, Image as ImageIcon, PenLine, ShieldCheck, ShieldOff, History, RotateCcw, ExternalLink } from 'lucide-react';
import toast from 'react-hot-toast';
import { useAuthStore } from '../../store/authStore';
import { formatDateTime } from '../../lib/utils';
import { useDialogA11y } from '../../hooks/useDialogA11y';
import { formatChestNumber } from '../../lib/utils';

function IssueCertModal({ onClose }: { onClose: () => void }) {
  useDialogA11y(true, onClose);
  const queryClient = useQueryClient();
  const user = useAuthStore(state => state.user);
  const [form, setForm] = useState({ studentId: '', eventId: '', certType: 'participation' });

  const { data: students } = useQuery({ queryKey: ['students', 'cert-picker'], queryFn: async () => (await api.get('/students', { params: { limit: 10000 } })).data?.data || [] });
  const { data: events } = useQuery({ queryKey: ['events', 'cert-picker'], queryFn: async () => (await api.get('/events')).data || [] });

  const mut = useMutation({
    mutationFn: () => api.post('/certificates', form),
    onSuccess: (res) => {
      toast.success(`Certificate issued! ID: ${res.data.cert_id} · Code: ${res.data.verification_code}`);
      queryClient.invalidateQueries({ queryKey: ['certificates'] });
      onClose();
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to issue certificate')
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2.5 sm:p-4 animate-fade-in" role="dialog" aria-modal="true" aria-label="Issue Certificate" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-md flex flex-col max-h-[90dvh] animate-modal-in overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3.5 sm:px-6 sm:py-5 border-b shrink-0">
          <h2 className="text-lg sm:text-xl font-bold flex items-center gap-2"><Award size={20} /> Issue Certificate</h2>
          <button type="button" aria-label="Close modal" onClick={onClose} className="p-2 hover:bg-gray-100 rounded-lg"><X size={20} /></button>
        </div>
        <div className="p-4 sm:p-6 space-y-4 mobile-modal-scroll flex-1">
          <div><label className="form-label">Student *</label>
            <select className="form-input" value={form.studentId} onChange={e => setForm({ ...form, studentId: e.target.value })}>
              <option value="">-- Select Student --</option>
              {students?.map((s: any) => <option key={s.id} value={s.id}>{s.name} ({formatChestNumber(s.chest_number)})</option>)}
            </select>
          </div>
          <div><label className="form-label">Event *</label>
            <select className="form-input" value={form.eventId} onChange={e => setForm({ ...form, eventId: e.target.value })}>
              <option value="">-- Select Event --</option>
              {events?.map((e: any) => <option key={e.id} value={e.id}>{e.name} ({e.category_name})</option>)}
            </select>
          </div>
          <div><label className="form-label">Certificate Type *</label>
            <select className="form-input" value={form.certType} onChange={e => setForm({ ...form, certType: e.target.value })}>
              <option value="participation">Participation</option>
              <option value="first">1st Place</option>
              <option value="second">2nd Place</option>
              <option value="third">3rd Place</option>
              {(user?.role === 'superadmin' || user?.role === 'owner') && <option value="special">Special Award</option>}
            </select>
          </div>
        </div>
        <div className="flex gap-3 px-4 py-3.5 sm:px-6 sm:py-5 border-t shrink-0">
          <button onClick={onClose} className="flex-1 btn-secondary">Cancel</button>
          <button onClick={() => mut.mutate()} disabled={!form.studentId || !form.eventId || mut.isPending} className="flex-1 btn-primary">{mut.isPending ? 'Issuing...' : 'Issue'}</button>
        </div>
      </div>
    </div>
  );
}

function CertificateAssetUploads() {
  const [saving, setSaving] = useState<'signature' | 'template' | null>(null);
  const { data, refetch } = useQuery({
    queryKey: ['certificate-assets'],
    queryFn: async () => (await api.get('/certificates/assets')).data as { signature: string | null; template: string | null }
  });

  const upload = async (type: 'signature' | 'template', file?: File) => {
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return toast.error('Choose a PNG, JPG or WebP image');
    if (file.size > 650 * 1024) return toast.error('Image must be smaller than 650 KB');
    const reader = new FileReader();
    reader.onload = async () => {
      setSaving(type);
      try {
        await api.put('/certificates/assets/' + type, { imageData: reader.result });
        toast.success(type === 'signature' ? 'Digital signature uploaded' : 'Certificate template uploaded');
        await refetch();
      } catch (error: any) {
        toast.error(error.response?.data?.error || 'Upload failed');
      } finally { setSaving(null); }
    };
    reader.onerror = () => toast.error('Could not read the selected image');
    reader.readAsDataURL(file);
  };

  return <section className="card space-y-4">
    <div><h3 className="font-semibold text-gray-900">Certificate Design Assets</h3><p className="text-sm text-gray-500 mt-1">Upload the authorized signature and certificate background. PNG, JPG or WebP · max 650 KB each.</p></div>
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
      <div className="rounded-xl border border-gray-200 p-4 space-y-3">
        <div className="flex items-center gap-2 font-medium"><PenLine size={18} /> Digital Signature</div>
        {data?.signature && <img src={data.signature} alt="Current digital signature" width={180} height={80} loading="lazy" decoding="async" className="h-20 w-auto max-w-full object-contain border rounded-lg p-2 bg-white" />}
        <label className="btn-secondary inline-flex items-center gap-2 cursor-pointer"><Upload size={16} />{saving === 'signature' ? 'Uploading...' : 'Upload Signature'}<input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" disabled={!!saving} onChange={e => { void upload('signature', e.target.files?.[0]); e.currentTarget.value = ''; }} /></label>
      </div>
      <div className="rounded-xl border border-gray-200 p-4 space-y-3">
        <div className="flex items-center gap-2 font-medium"><ImageIcon size={18} /> Certificate Template</div>
        {data?.template && <img src={data.template} alt="Current certificate template" width={360} height={112} loading="lazy" decoding="async" className="w-full h-28 object-contain border rounded-lg p-2 bg-white" />}
        <label className="btn-secondary inline-flex items-center gap-2 cursor-pointer"><Upload size={16} />{saving === 'template' ? 'Uploading...' : 'Upload Template'}<input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" disabled={!!saving} onChange={e => { void upload('template', e.target.files?.[0]); e.currentTarget.value = ''; }} /></label>
      </div>
    </div>
  </section>;
}

export function CertificatesPage() {
  const queryClient = useQueryClient();
  const [selectedCert, setSelectedCert] = useState<Certificate | null>(null);
  const [showIssue, setShowIssue] = useState(false);
  const [revokeCert, setRevokeCert] = useState<Certificate | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [historyCertId, setHistoryCertId] = useState<number | null>(null);
  const [selectedCertIds, setSelectedCertIds] = useState<Set<number>>(new Set());
  const [bulkDownloading, setBulkDownloading] = useState(false);

  const { data: certs, isLoading } = useQuery({
    queryKey: ['certificates'],
    queryFn: async () => (await api.get('/certificates')).data as Certificate[]
  });
  const certRows = useMemo(() => certs || [], [certs]);
  const mobileCerts = useProgressiveList(certRows, 25, 25);
  const selectedCertificates = certRows.filter(cert => selectedCertIds.has(cert.id));

  const toggleCertificate = (certificateId: number) => {
    setSelectedCertIds(current => {
      const next = new Set(current);
      if (next.has(certificateId)) next.delete(certificateId);
      else next.add(certificateId);
      return next;
    });
  };

  const toggleAllCertificates = () => {
    setSelectedCertIds(current => current.size === certRows.length ? new Set() : new Set(certRows.map(cert => cert.id)));
  };

  const downloadSelectedCertificates = async () => {
    if (!selectedCertificates.length || bulkDownloading) return;
    setBulkDownloading(true);
    try {
      await downloadCertificateBatch(selectedCertificates);
      toast.success(`${selectedCertificates.length} certificate${selectedCertificates.length === 1 ? '' : 's'} downloaded`);
    } catch {
      toast.error('Failed to build the selected certificate PDF');
    } finally {
      setBulkDownloading(false);
    }
  };

  const { data: historyData, isLoading: historyLoading } = useQuery({
    queryKey: ['cert-history', historyCertId],
    queryFn: async () => (await api.get(`/certificates/${historyCertId}/history`)).data,
    enabled: historyCertId !== null,
  });

  const verifyMut = useMutation({
    mutationFn: (id: number) => api.post(`/certificates/${id}/verify`),
    onSuccess: (res) => {
      toast.success(`Certificate verified (${res.data.status})`);
      queryClient.invalidateQueries({ queryKey: ['cert-history'] });
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Verification failed'),
  });

  const revokeMut = useMutation({
    mutationFn: () => api.post(`/certificates/${revokeCert!.id}/revoke`, { reason: revokeReason }),
    onSuccess: () => {
      toast.success('Certificate revoked');
      setRevokeCert(null);
      setRevokeReason('');
      queryClient.invalidateQueries({ queryKey: ['certificates'] });
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Revocation failed'),
  });

  const restoreMut = useMutation({
    mutationFn: (id: number) => api.post(`/certificates/${id}/restore`),
    onSuccess: () => {
      toast.success('Certificate restored to valid');
      queryClient.invalidateQueries({ queryKey: ['certificates'] });
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Restore failed'),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <h2 className="text-2xl font-bold">Certificates</h2>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={toggleAllCertificates} disabled={!certRows.length} className="btn-secondary inline-flex items-center gap-2">
            {selectedCertIds.size === certRows.length && certRows.length ? 'Clear selection' : 'Select all'}
          </button>
          <button type="button" onClick={downloadSelectedCertificates} disabled={!selectedCertificates.length || bulkDownloading} className="btn-secondary inline-flex items-center gap-2">
            <Download size={16} /> {bulkDownloading ? `Building ${selectedCertificates.length}…` : `Download selected (${selectedCertificates.length})`}
          </button>
          <Link to="/verify-certificate" className="btn-secondary inline-flex items-center gap-2">
            <ExternalLink size={16} /> Public Verification
          </Link>
          <button onClick={() => setShowIssue(true)} className="btn-primary flex items-center gap-2"><Award size={16} /> Issue Certificate</button>
        </div>
      </div>

      <CertificateAssetUploads />

      <div className="card !p-0">
        {isLoading ? <LoadingSpinner /> : (
          <>
            <div className="md:hidden divide-y divide-gray-100">
              {mobileCerts.visibleItems.map((c: Certificate) => (
                <div key={c.id} className="p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <input type="checkbox" aria-label={`Select certificate ${c.cert_id}`} checked={selectedCertIds.has(c.id)} onChange={() => toggleCertificate(c.id)} className="h-4 w-4 shrink-0 accent-indigo-600" />
                      <span className="font-mono text-xs text-gray-600">{c.cert_id}</span>
                    </div>
                    <span className={`badge shrink-0 ${c.status === 'revoked' ? 'badge-red' : 'badge-green'}`}>{c.status || 'valid'}</span>
                  </div>
                  <p className="font-semibold text-gray-900">{c.student_name} · <span className="text-xs font-normal text-gray-500">{c.event_name}</span></p>
                  <p className="text-xs font-mono text-gray-500">Code: {c.verification_code || '-'}</p>
                  <div className="flex flex-wrap gap-1.5 pt-2">
                    <button onClick={() => setSelectedCert(c)} className="btn-sm btn-secondary">View</button>
                    <button onClick={() => verifyMut.mutate(c.id)} className="btn-sm btn-secondary">Verify</button>
                    <button onClick={() => setHistoryCertId(c.id)} className="btn-sm btn-secondary">History</button>
                    {c.status === 'revoked' ? (
                      <button onClick={() => restoreMut.mutate(c.id)} className="btn-sm btn-success">Restore</button>
                    ) : (
                      <button onClick={() => { setRevokeCert(c); setRevokeReason(''); }} className="btn-sm btn-danger">Revoke</button>
                    )}
                  </div>
                </div>
              ))}
              {!certRows.length && <p className="text-center py-8 text-sm text-gray-500">No certificates issued yet.</p>}
              {mobileCerts.hasMore && (
                <div ref={mobileCerts.sentinelRef} className="p-4 text-center">
                  <button type="button" onClick={mobileCerts.showMore} className="btn-secondary btn-sm">
                    Show more ({mobileCerts.remainingCount} remaining)
                  </button>
                </div>
              )}
            </div>

            <div className="hidden md:block table-container border-0 rounded-none">
              <table className="table">
                <thead><tr><th>Select</th><th>Cert & Verification ID</th><th>Student</th><th>Event</th><th>Type</th><th>Status</th><th>Issued</th><th>Actions</th></tr></thead>
                <VirtualTableBody
                  items={certRows}
                  colSpan={8}
                  rowHeight={64}
                  emptyState={<tr><td colSpan={8} className="text-center py-8 text-gray-500">No certificates issued yet.</td></tr>}
                  renderRow={(c: Certificate) => (
                    <tr key={c.id}>
                      <td><input type="checkbox" aria-label={`Select certificate ${c.cert_id}`} checked={selectedCertIds.has(c.id)} onChange={() => toggleCertificate(c.id)} className="h-4 w-4 accent-indigo-600" /></td>
                      <td>
                        <div className="font-mono text-xs text-gray-700">{c.cert_id}</div>
                        <div className="font-mono text-[11px] text-indigo-600">{c.verification_code || '-'}</div>
                      </td>
                      <td><div className="font-medium">{c.student_name}</div><div className="text-xs text-gray-500">Chest: {formatChestNumber(c.chest_number) || '-'}</div></td>
                      <td><div className="font-medium">{c.event_name}</div><div className="text-xs text-gray-500">{c.category_name}</div></td>
                      <td><span className="badge badge-indigo capitalize">{c.cert_type}</span></td>
                      <td>
                        <span className={`badge ${c.status === 'revoked' ? 'badge-red' : 'badge-green'}`}>
                          {c.status === 'revoked' ? 'Revoked' : 'Valid'}
                        </span>
                      </td>
                      <td className="text-xs">{new Date(c.issued_at).toLocaleDateString()}</td>
                      <td>
                        <div className="flex flex-wrap gap-1.5">
                          <button onClick={() => setSelectedCert(c)} className="btn-sm btn-secondary" title="Preview"><Search size={13} /></button>
                          <button onClick={() => verifyMut.mutate(c.id)} className="btn-sm btn-secondary" title="Record Verification"><ShieldCheck size={13} /></button>
                          <button onClick={() => setHistoryCertId(c.id)} className="btn-sm btn-secondary" title="Verification History"><History size={13} /></button>
                          {c.status === 'revoked' ? (
                            <button onClick={() => restoreMut.mutate(c.id)} className="btn-sm btn-success" title="Restore"><RotateCcw size={13} /></button>
                          ) : (
                            <button onClick={() => { setRevokeCert(c); setRevokeReason(''); }} className="btn-sm btn-danger" title="Revoke"><ShieldOff size={13} /></button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                />
              </table>
            </div>
          </>
        )}
      </div>

      {showIssue && <IssueCertModal onClose={() => setShowIssue(false)} />}
      <CertificatePreview isOpen={!!selectedCert} onClose={() => setSelectedCert(null)} cert={selectedCert} />

      <Modal isOpen={!!revokeCert} onClose={() => setRevokeCert(null)} title={`Revoke ${revokeCert?.cert_id || ''}`} size="sm">
        <form onSubmit={e => { e.preventDefault(); revokeMut.mutate(); }} className="space-y-4">
          <p className="text-sm text-gray-600">Revoking marks this certificate invalid on all public verification checks.</p>
          <div>
            <label className="form-label">Revocation Reason *</label>
            <textarea required minLength={3} rows={3} value={revokeReason} onChange={e => setRevokeReason(e.target.value)} className="form-input" placeholder="e.g. Issued in error or eligibility violation" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setRevokeCert(null)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={revokeMut.isPending} className="btn-danger">{revokeMut.isPending ? 'Revoking...' : 'Revoke Certificate'}</button>
          </div>
        </form>
      </Modal>

      <Modal isOpen={historyCertId !== null} onClose={() => setHistoryCertId(null)} title="Certificate Verification History">
        {historyLoading ? <LoadingSpinner /> : (
          <div className="space-y-3">
            {historyData?.history?.map((h: any) => (
              <div key={h.id} className="p-3 rounded-lg border border-gray-100 bg-gray-50 flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="badge badge-indigo uppercase text-[10px]">{h.action.replace(/_/g, ' ')}</span>
                    <span className={`badge ${h.status_snapshot === 'revoked' ? 'badge-red' : 'badge-green'}`}>{h.status_snapshot}</span>
                  </div>
                  <p className="text-xs text-gray-700 mt-1">{h.notes || '-'}</p>
                  <p className="text-[11px] text-gray-400 mt-1">{h.checked_by_username ? `By ${h.checked_by_username}` : 'Public check'} · {formatDateTime(h.created_at)}</p>
                </div>
              </div>
            ))}
            {!historyData?.history?.length && <p className="text-sm text-gray-500 text-center py-4">No verification events recorded.</p>}
          </div>
        )}
      </Modal>
    </div>
  );
}
