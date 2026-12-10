import React, { useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '../lib/api';
import { Modal } from './ui/Modal';
import { Download, Printer } from 'lucide-react';
import { Certificate } from '../types';
import { getCertTypeLabel, formatDate } from '../lib/utils';
import toast from 'react-hot-toast';

interface CertificatePreviewProps {
  isOpen: boolean;
  onClose: () => void;
  cert: Certificate | null;
  institutionName?: string;
}

export function CertificatePreview({ isOpen, onClose, cert, institutionName = 'Springfield Academy' }: CertificatePreviewProps) {
  const certRef = useRef<HTMLDivElement>(null);
  const { data: certificateAssets } = useQuery({ queryKey: ['certificate-assets'], queryFn: async () => (await api.get('/certificates/assets')).data as { signature: string | null; template: string | null }, enabled: isOpen });

  const handleDownload = async () => {
    if (!certRef.current || !cert) return;
    try {
      const { default: html2canvas } = await import('html2canvas');
      const { default: jsPDF } = await import('jspdf');
      const canvas = await html2canvas(certRef.current, { scale: 2, useCORS: true });
      const imgData = canvas.toDataURL('image/png');
      const pdf = new jsPDF({ orientation: 'landscape', unit: 'px', format: [canvas.width/2, canvas.height/2] });
      pdf.addImage(imgData, 'PNG', 0, 0, canvas.width/2, canvas.height/2);
      pdf.save(`certificate-${cert.cert_id}.pdf`);
    } catch {
      toast.error('Failed to generate certificate PDF');
    }
  };

  const handlePrint = () => {
    if (!certRef.current) return;
    const w = window.open('', '_blank');
    if (!w) return;
    // Clone the rendered DOM rather than interpolating certificate values into HTML.
    // This keeps untrusted values as text nodes and avoids document.write-based XSS.
    w.opener = null;
    const style = w.document.createElement('style');
    style.textContent = 'body{margin:0;display:flex;justify-content:center;align-items:center;min-height:100vh;background:#fff;}';
    w.document.head.appendChild(style);
    w.document.title = 'TalentX Certificate';
    w.document.body.appendChild(certRef.current.cloneNode(true));
    w.focus();
    w.print();
  };

  if (!cert) return null;

  const positionColors: Record<string, string> = {
    first: '#F59E0B', second: '#9CA3AF', third: '#D97706', participation: '#6366F1', special: '#EC4899'
  };
  const color = positionColors[cert.cert_type] || '#6366F1';

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Certificate Preview" size="xl">
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap gap-2 justify-end">
          <button onClick={handlePrint} className="btn-secondary"><Printer size={16} /> Print</button>
          <button onClick={handleDownload} className="btn-primary"><Download size={16} /> Download PDF</button>
        </div>

        <div className="table-container p-1 bg-gray-50">
          <div ref={certRef} style={{
            width: '100%', minWidth: 560, minHeight: 480,
            background: certificateAssets?.template ? `url(${certificateAssets.template}) center / 100% 100% no-repeat` : 'linear-gradient(135deg, #fefce8 0%, #fff 50%, #eff6ff 100%)',
            border: `8px solid ${color}`, borderRadius: 16,
            padding: '40px 60px', textAlign: 'center',
            fontFamily: 'Georgia, serif', position: 'relative'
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
          <h2 style={{ fontSize: 28, fontWeight: 'bold', color: color, marginBottom: 8 }}>Certificate of Achievement</h2>
          <div style={{ width: 80, height: 3, background: color, margin: '0 auto 20px' }} />

          <p style={{ fontSize: 14, color: '#6B7280', marginBottom: 8 }}>This is to proudly certify that</p>
          <h3 style={{ fontSize: 32, fontWeight: 'bold', color: '#111827', marginBottom: 4 }}>{cert.student_name}</h3>
          <p style={{ fontSize: 13, color: '#6B7280', marginBottom: 16 }}>
            Chest Number: <strong>{cert.chest_number || '-'}</strong>
            {cert.prn ? <> · PRN: <strong>{cert.prn}</strong></> : null}
          </p>

          <p style={{ fontSize: 15, color: '#374151', marginBottom: 8 }}>
            has achieved{' '}
            <strong style={{ color }}>{getCertTypeLabel(cert.cert_type)}</strong>{' '}
            in the event
          </p>
          <h4 style={{ fontSize: 22, fontWeight: 'bold', color: '#1F2937', marginBottom: 4 }}>{cert.event_name}</h4>
          <p style={{ fontSize: 13, color: '#6B7280', marginBottom: 24 }}>Category: {cert.category_name}</p>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: 32 }}>
            <div style={{ textAlign: 'center' }}>
              <div style={{ borderTop: '2px solid #9CA3AF', paddingTop: 8, width: 160 }}>
                {certificateAssets?.signature && <img src={certificateAssets.signature} alt="Authorized signature" width={140} height={48} loading="lazy" decoding="async" style={{ display: 'block', maxWidth: 140, maxHeight: 48, objectFit: 'contain', margin: '0 auto 4px' }} />}
                <p style={{ fontSize: 12, color: '#6B7280' }}>Authorized Signature</p>
              </div>
            </div>
            <div style={{ textAlign: 'center' }}>
              <p style={{ fontSize: 12, color: '#6B7280' }}>Date: {formatDate(cert.issued_at)}</p>
              <p style={{ fontSize: 11, color: '#9CA3AF', marginTop: 4 }}>TalentX · Cert ID: {cert.cert_id}</p>
              {cert.verification_code && <p style={{ fontSize: 10, color: '#6B7280', marginTop: 2 }}>Verify: {cert.verification_code}</p>}
              {cert.status === 'revoked' && <p style={{ fontSize: 11, color: '#DC2626', fontWeight: 'bold', marginTop: 4 }}>REVOKED</p>}
            </div>
          </div>
        </div>
        </div>
      </div>
    </Modal>
  );
}
