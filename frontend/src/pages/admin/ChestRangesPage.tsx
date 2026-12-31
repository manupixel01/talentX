import React, { useEffect, useState } from 'react';
import api from '../../lib/api';
import toast from 'react-hot-toast';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';

type ChestRange = { department_code: string; start_number: number; end_number: number };

export function ChestRangesPage() {
  const [chestRanges, setChestRanges] = useState<ChestRange[]>([]);
  const [savingRanges, setSavingRanges] = useState(false);
  const [rangeLoadFailed, setRangeLoadFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    api.get('/settings/chest-ranges').then(res => setChestRanges(res.data))
      .catch(() => setRangeLoadFailed(true)).finally(() => setLoading(false));
  }, []);
  const saveChestRanges = async () => {
    setSavingRanges(true);
    try {
      const res = await api.put('/settings/chest-ranges', { ranges: chestRanges });
      setChestRanges(res.data.ranges);
      toast.success('Chest ranges saved');
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Could not save chest ranges');
    } finally { setSavingRanges(false); }
  };
  if (loading) return <LoadingSpinner />;
  return (
    <div className="space-y-6 max-w-2xl">
      <h2 className="text-2xl font-bold">Chest Number Ranges</h2>
      <div className="card space-y-3">
        <h3 className="font-bold text-lg">Department Chest Ranges</h3>
        <p className="text-sm text-gray-600">Ranges must not overlap. Existing chest numbers remain unchanged.</p>
        {rangeLoadFailed && <p role="alert" className="text-sm text-red-600">Could not load chest ranges.</p>}
        {chestRanges.map((range, index) => (
          <div key={range.department_code} className="grid grid-cols-3 items-center gap-3">
            <span className="font-medium">{range.department_code}</span>
            {(['start_number', 'end_number'] as const).map(field => (
              <label key={field} className="text-sm">
                {field === 'start_number' ? 'Start' : 'End'}
                <input type="number" min={1} max={999999} className="form-input"
                  value={Number.isNaN(range[field]) ? '' : range[field]}
                  onChange={e => setChestRanges(prev => prev.map((r, i) => i === index ? { ...r, [field]: e.target.valueAsNumber } : r))} />
              </label>
            ))}
          </div>
        ))}
        <button type="button" className="btn-secondary" disabled={savingRanges || !chestRanges.length} onClick={saveChestRanges}>
          {savingRanges ? 'Saving...' : 'Save Chest Ranges'}
        </button>
      </div>

    </div>
  );
}
