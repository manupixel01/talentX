import React, { forwardRef, useRef } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { useQuery } from '@tanstack/react-query';
import api from '../lib/api';
import { Modal } from './ui/Modal';
import { Download, Printer } from 'lucide-react';
import { Certificate } from '../types';
import { formatChestNumber, getCertTypeLabel, formatDate } from '../lib/utils';
import { useAuthenticatedImage } from '../hooks/useAuthenticatedImage';
import toast from 'react-hot-toast';

type CertificateAssets = { signature: string | null; template: string | null };

interface CertificatePreviewProps {
  isOpen: boolean;
  onClose: () => void;
  cert: Certificate | null;
  institutionName?: string;
}

const positionColors: Record<string, string> = {
  first: '#F59E0B', second: '#9CA3AF', third: '#D97706', participation: '#6366F1', special: '#EC4899',
};
const positionInk: Record<string, string> = {
  first: '#92400E', second: '#475569', third: '#92400E', participation: '#4338CA', special: '#BE185D',
};

interface CertificateSheetProps {
  cert: Certificate;
  institutionName: string;
  assets: CertificateAssets;
  photoUrl?: string | null;
  bulk?: boolean;
}

const CertificateSheet = forwardRef<HTMLDivElement, CertificateSheetProps>(function CertificateSheet(
  { cert, institutionName, assets, photoUrl, bulk = false }, ref
) {
  const color = positionColors[cert.cert_type] || '#6366F1';
  const ink = positionInk[cert.cert_type] || '#4338CA';
  return (
    <div ref={ref} style={{
      boxSizing: 'border-box', width: bulk ? 1000 : '100%', minWidth: bulk ? 1000 : 560, minHeight: bulk ? 700 : 480,
      background: assets.template ? `url(${assets.template}) center / 100% 100% no-repeat` : 'linear-gradient(135deg, #fefce8 0%, #fff 50%, #eff6ff 100%)',
      border: `8px solid ${color}`, borderRadius: 16, padding: '40px 60px', textAlign: 'center',
      fontFamily: 'Georgia, serif', position: 'relative', color: '#111827',
    }}>
      {['top-4 left-4', 'top-4 right-4', 'bottom-4 left-4', 'bottom-4 right-4'].map(pos => (
        <div key={pos} style={{
          position: 'absolute', top: pos.includes('top') ? 16 : undefined,
          bottom: pos.includes('bottom') ? 16 : undefined,
          left: pos.includes('left') ? 16 : undefined,
          right: pos.includes('right') ? 16 : undefined,
          width: 40, height: 40,
          borderTop: pos.includes('top') ? `3px solid ${color}` : undefined,
          borderBottom: pos.includes('bottom') ? `3px solid ${color}` : undefined,
          borderLeft: pos.includes('left') ? `3px solid ${color}` : undefined,
          borderRight: pos.includes('right') ? `3px solid ${color}` : undefined,
        }} />
      ))}

      <div style={{ fontSize: 32, marginBottom: 4 }}>
        {cert.cert_type === 'first' ? '🥇' : cert.cert_type === 'second' ? '🥈' : cert.cert_type === 'third' ? '🥉' : '🏆'}
      </div>
      <h1 style={{ fontSize: 13, letterSpacing: 4, color: '#6B7280', textTransform: 'uppercase', marginBottom: 4 }}>{institutionName}</h1>
      <h2 style={{ fontSize: 28, fontWeight: 'bold', color: ink, marginBottom: 8 }}>Certificate of Achievement</h2>
      <div style={{ width: 80, height: 3, background: color, margin: '0 auto 16px' }} />
      <p style={{ fontSize: 14, color: '#6B7280', marginBottom: 8 }}>This is to proudly certify that</p>

      {photoUrl ? (
        <img data-certificate-field="photo" src={photoUrl} alt={`${cert.student_name || 'Student'} profile`} width={88} height={88} decoding="async" style={{ width: 88, height: 88, borderRadius: '50%', objectFit: 'cover', border: `3px solid ${color}`, margin: '0 auto 8px', display: 'block' }} />
      ) : (
        <div data-certificate-field="photo-placeholder" aria-label="Student photo unavailable" style={{ width: 88, height: 88, borderRadius: '50%', background: '#EEF2FF', color: ink, border: `3px solid ${color}`, margin: '0 auto 8px', display: 'flex', alignItems: 'center', justifyContent: 'center', font: 'bold 36px Arial, sans-serif' }}>
          {(cert.student_name || '?').trim().charAt(0).toUpperCase()}
        </div>
      )}

      <h3 data-certificate-field="student-name" style={{ fontSize: 32, fontWeight: 'bold', color: '#111827', marginBottom: 4 }}>{cert.student_name}</h3>
      <p data-certificate-field="student-identifiers" style={{ fontSize: 13, color: '#6B7280', marginBottom: 16 }}>
        Chest Number: <strong>{formatChestNumber(cert.chest_number) || '-'}</strong>
        {cert.prn ? <> · PRN: <strong>{cert.prn}</strong></> : null}
      </p>

      <p style={{ fontSize: 15, color: '#374151', marginBottom: 8 }}>
        has achieved <strong style={{ color: ink }}>{getCertTypeLabel(cert.cert_type)}</strong> in the event
      </p>
      <h4 data-certificate-field="event-name" style={{ fontSize: 22, fontWeight: 'bold', color: '#1F2937', marginBottom: 4 }}>{cert.event_name}</h4>
      <p data-certificate-field="category-name" style={{ fontSize: 13, color: '#6B7280', marginBottom: 24 }}>Category: {cert.category_name}</p>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: 32 }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{ borderTop: '2px solid #9CA3AF', paddingTop: 8, width: 160 }}>
            {assets.signature && <img data-certificate-field="signature" src={assets.signature} alt="Authorized signature" width={140} height={48} decoding="async" style={{ display: 'block', maxWidth: 140, maxHeight: 48, objectFit: 'contain', margin: '0 auto 4px' }} />}
            <p style={{ fontSize: 12, color: '#6B7280' }}>Authorized Signature</p>
          </div>
        </div>
        <div style={{ textAlign: 'center' }}>
          <p data-certificate-field="issued-date" style={{ fontSize: 12, color: '#6B7280' }}>Date: {formatDate(cert.issued_at)}</p>
          <p data-certificate-field="certificate-id" style={{ fontSize: 11, color: '#4B5563', marginTop: 4 }}>TalentX · Cert ID: {cert.cert_id}</p>
          {cert.verification_code && <p data-certificate-field="verification-code" style={{ fontSize: 10, color: '#6B7280', marginTop: 2 }}>Verify: {cert.verification_code}</p>}
          {cert.status === 'revoked' && <p data-certificate-field="status" style={{ fontSize: 11, color: '#DC2626', fontWeight: 'bold', marginTop: 4 }}>REVOKED</p>}
        </div>
      </div>
    </div>
  );
});

async function waitForImages(element: HTMLElement): Promise<void> {
  const images = Array.from(element.querySelectorAll('img'));
  await Promise.all(images.map(img => new Promise<void>(resolve => {
    const done = () => resolve();
    if (img.complete) {
      if (img.naturalWidth > 0 && typeof img.decode === 'function') img.decode().catch(done).finally(done);
      else done();
      return;
    }
    img.addEventListener('load', done, { once: true });
    img.addEventListener('error', done, { once: true });
    window.setTimeout(done, 5000);
  })));
}

async function ensureCertificatePhoto(element: HTMLElement, cert: Certificate): Promise<() => void> {
  if (!cert.student_photo_url) return () => undefined;
  const currentPhoto = element.querySelector<HTMLImageElement>('[data-certificate-field="photo"]');
  if (currentPhoto?.complete && currentPhoto.naturalWidth > 0) return () => undefined;

  try {
    const image = await api.get(cert.student_photo_url, { responseType: 'blob' });
    const objectUrl = URL.createObjectURL(image.data);
    let photo = currentPhoto;
    if (!photo) {
      photo = document.createElement('img');
      photo.dataset.certificateField = 'photo';
      photo.alt = `${cert.student_name || 'Student'} profile`;
      photo.width = 88;
      photo.height = 88;
      photo.style.cssText = 'width:88px;height:88px;border-radius:50%;object-fit:cover;margin:0 auto 8px;display:block';
      element.querySelector('[data-certificate-field="photo-placeholder"]')?.replaceWith(photo);
    }
    photo.src = objectUrl;
    await waitForImages(element);
    if (photo.naturalWidth > 0) return () => URL.revokeObjectURL(objectUrl);
    URL.revokeObjectURL(objectUrl);
  } catch {
    // The existing placeholder remains visible when a photo is unavailable.
  }
  return () => undefined;
}

export async function downloadCertificateBatch(certificates: Certificate[]): Promise<void> {
  if (!certificates.length) throw new Error('Select at least one certificate');
  const [{ default: html2canvas }, { default: jsPDF }, assetsResponse] = await Promise.all([
    import('html2canvas'),
    import('jspdf'),
    api.get('/certificates/assets'),
  ]);
  const assets = assetsResponse.data as CertificateAssets;
  const container = document.createElement('div');
  container.style.position = 'fixed';
  container.style.left = '0';
  container.style.top = '0';
  container.style.width = '1000px';
  container.style.zIndex = '-1';
  container.style.pointerEvents = 'none';
  document.body.appendChild(container);
  const root = createRoot(container);
  let pdf: InstanceType<typeof jsPDF> | null = null;

  try {
    for (const cert of certificates) {
      let photoUrl: string | null = null;
      if (cert.student_photo_url) {
        try {
          const image = await api.get(cert.student_photo_url, { responseType: 'blob' });
          photoUrl = URL.createObjectURL(image.data);
        } catch {
          photoUrl = null;
        }
      }

      try {
        let sheet: HTMLDivElement | null = null;
        flushSync(() => root.render(
          <CertificateSheet
            ref={node => { sheet = node; }}
            cert={cert}
            institutionName="Springfield Academy"
            assets={{ signature: assets.signature, template: assets.template }}
            photoUrl={photoUrl}
            bulk
          />
        ));
        if (!sheet) throw new Error('Could not render certificate page');
        await waitForImages(sheet);
        const canvas = await html2canvas(sheet, { scale: 2, useCORS: true, backgroundColor: '#ffffff' });
        const pageSize: [number, number] = [canvas.width / 2, canvas.height / 2];
        if (!pdf) pdf = new jsPDF({ orientation: 'landscape', unit: 'px', format: pageSize });
        else pdf.addPage(pageSize, 'landscape');
        pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, pageSize[0], pageSize[1]);
      } finally {
        if (photoUrl) URL.revokeObjectURL(photoUrl);
      }
    }
    pdf?.save(`talentx-certificates-${new Date().toISOString().slice(0, 10)}.pdf`);
  } finally {
    root.unmount();
    container.remove();
  }
}

export function CertificatePreview({ isOpen, onClose, cert, institutionName = 'Springfield Academy' }: CertificatePreviewProps) {
  const certRef = useRef<HTMLDivElement>(null);
  const { data: certificateAssets } = useQuery({
    queryKey: ['certificate-assets'],
    queryFn: async () => (await api.get('/certificates/assets')).data as CertificateAssets,
    enabled: isOpen,
  });
  const photoSrc = useAuthenticatedImage(cert?.student_photo_url);

  const handleDownload = async () => {
    if (!certRef.current || !cert) return;
    try {
      const { default: html2canvas } = await import('html2canvas');
      const { default: jsPDF } = await import('jspdf');
      const releasePhoto = await ensureCertificatePhoto(certRef.current, cert);
      try {
        await waitForImages(certRef.current);
        const canvas = await html2canvas(certRef.current, { scale: 2, useCORS: true });
        const imgData = canvas.toDataURL('image/png');
        const pdf = new jsPDF({ orientation: 'landscape', unit: 'px', format: [canvas.width / 2, canvas.height / 2] });
        pdf.addImage(imgData, 'PNG', 0, 0, canvas.width / 2, canvas.height / 2);
        pdf.save(`certificate-${cert.cert_id}.pdf`);
      } finally {
        releasePhoto();
      }
    } catch {
      toast.error('Failed to generate certificate PDF');
    }
  };

  const handlePrint = () => {
    if (!certRef.current || !cert) return;
    const w = window.open('', '_blank');
    if (!w) return;
    w.opener = null;
    const style = w.document.createElement('style');
    style.textContent = 'body{margin:0;display:flex;justify-content:center;align-items:center;min-height:100vh;background:#fff;}';
    w.document.head.appendChild(style);
    w.document.title = 'TalentX Certificate';
    const printableCertificate = certRef.current.cloneNode(true) as HTMLElement;
    w.document.body.appendChild(printableCertificate);
    w.focus();
    void ensureCertificatePhoto(printableCertificate, cert).then(async releasePhoto => {
      await waitForImages(printableCertificate);
      releasePhoto();
      w.print();
    });
  };

  if (!cert) return null;
  const assets = certificateAssets || { signature: null, template: null };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Certificate Preview" size="xl">
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap gap-2 justify-end">
          <button type="button" onClick={handlePrint} className="btn-secondary"><Printer size={16} /> Print</button>
          <button type="button" onClick={handleDownload} className="btn-primary"><Download size={16} /> Download PDF</button>
        </div>
        <div className="table-container p-1 bg-gray-50">
          <CertificateSheet ref={certRef} cert={cert} institutionName={institutionName} assets={assets} photoUrl={photoSrc} />
        </div>
      </div>
    </Modal>
  );
}
