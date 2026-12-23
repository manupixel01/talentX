import React from 'react';
import { RequestCounts } from '../../hooks/usePendingCounts';

export type RequestStatus = 'pending' | 'approved' | 'rejected';
const statuses: RequestStatus[] = ['pending', 'approved', 'rejected'];

export function RequestStatusTabs({ value, onChange, counts }: {
  value: RequestStatus; onChange: (status: RequestStatus) => void; counts?: RequestCounts;
}) {
  return <div className="space-y-3">
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Request summary">
      {(['total', ...statuses] as const).map(key => <div key={key} className="card !p-3">
        <p className="text-xs font-medium text-gray-500 capitalize">{key}</p>
        <p className="mt-1 text-xl font-semibold text-gray-900">{counts ? counts[key] : '—'}</p>
      </div>)}
    </div>
    <div className="flex flex-wrap gap-2" aria-label="Request status">
      {statuses.map(status => <button type="button" key={status} aria-pressed={value === status}
        onClick={() => onChange(status)} className={value === status ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'}>
        <span className="capitalize">{status}</span>
      </button>)}
    </div>
  </div>;
}
