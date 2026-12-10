import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Download, FileSpreadsheet, FileText as PdfIcon } from 'lucide-react';

interface ExportMenuProps {
  label?: string;
  onExportExcel: () => void | Promise<void>;
  onExportPDF: () => void | Promise<void>;
  pdfDisabled?: boolean;
  pdfLabel?: string;
}

const MENU_WIDTH = 192;
const VIEWPORT_MARGIN = 12;

export function ExportMenu({
  label = 'Export Filtered',
  onExportExcel,
  onExportPDF,
  pdfDisabled = false,
  pdfLabel = 'Export PDF',
}: ExportMenuProps) {
  const [open, setOpen] = useState(false);
  const [menuLeftOffset, setMenuLeftOffset] = useState<number>(0);
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const updatePosition = () => {
      const container = ref.current;
      if (!container || typeof window === 'undefined') return;
      const rect = container.getBoundingClientRect();
      const vw = document.documentElement.clientWidth || window.innerWidth;
      const clampedViewportLeft = Math.min(
        Math.max(VIEWPORT_MARGIN, rect.right - MENU_WIDTH),
        Math.max(VIEWPORT_MARGIN, vw - MENU_WIDTH - VIEWPORT_MARGIN)
      );
      setMenuLeftOffset(Math.round(clampedViewportLeft - rect.left));
    };
    updatePosition();
    window.addEventListener('resize', updatePosition);
    return () => window.removeEventListener('resize', updatePosition);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="btn-secondary flex items-center gap-2"
      >
        <Download size={16} /> {label}
      </button>
      {open && (
        <div
          role="menu"
          style={{ left: `${menuLeftOffset}px` }}
          className="absolute top-full mt-2 w-48 max-w-[calc(100vw-1.5rem)] bg-white border border-gray-200 rounded-xl shadow-lg z-50 overflow-hidden animate-dropdown-in"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => { setOpen(false); onExportExcel(); }}
            className="w-full text-left px-4 py-2.5 min-h-11 hover:bg-gray-50 flex items-center gap-2 text-sm transition-colors"
          >
            <FileSpreadsheet size={16} /> Export Excel
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={pdfDisabled}
            onClick={() => { setOpen(false); onExportPDF(); }}
            className="w-full text-left px-4 py-2.5 min-h-11 hover:bg-gray-50 flex items-center gap-2 text-sm disabled:opacity-50 transition-colors"
          >
            <PdfIcon size={16} /> {pdfLabel}
          </button>
        </div>
      )}
    </div>
  );
}
