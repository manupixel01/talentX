import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
export function Pagination({ page, total, limit, onChange }: { page: number; total: number; limit: number; onChange: (p: number) => void }) {
  const pages = Math.ceil(total / limit);
  if (pages <= 1) return null;
  return (
    <div className="flex flex-col sm:flex-row items-center justify-between gap-2 px-3 sm:px-4 py-3 border-t border-gray-100">
      <span className="text-xs sm:text-sm text-gray-500">Page {page} of {pages} ({total} total)</span>
      <div className="flex flex-wrap items-center justify-center gap-1">
        <button type="button" aria-label="Previous page" onClick={() => onChange(page - 1)} disabled={page === 1} className="min-w-[36px] min-h-[36px] sm:min-w-8 sm:min-h-8 p-1.5 rounded-lg border border-gray-200 disabled:opacity-40 hover:bg-gray-50 flex items-center justify-center transition-colors">
          <ChevronLeft size={16} />
        </button>
        {Array.from({ length: Math.min(5, pages) }, (_, i) => {
          const start = pages <= 5 ? 1 : Math.max(1, Math.min(page - 2, pages - 4));
          const p = start + i;
          return <button key={p} type="button" aria-label={`Page ${p}`} aria-current={p === page ? 'page' : undefined} onClick={() => onChange(p)} className={`min-w-[36px] min-h-[36px] sm:min-w-8 sm:min-h-8 px-2 rounded-lg text-sm transition-colors ${p === page ? 'bg-indigo-600 text-white' : 'border border-gray-200 hover:bg-gray-50'}`}>{p}</button>;
        })}
        <button type="button" aria-label="Next page" onClick={() => onChange(page + 1)} disabled={page === pages} className="min-w-[36px] min-h-[36px] sm:min-w-8 sm:min-h-8 p-1.5 rounded-lg border border-gray-200 disabled:opacity-40 hover:bg-gray-50 flex items-center justify-center transition-colors">
          <ChevronRight size={16} />
        </button>
      </div>
    </div>
  );
}
