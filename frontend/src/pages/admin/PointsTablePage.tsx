import React, { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileSpreadsheet, Download } from 'lucide-react';
import api from '../../lib/api';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';
import { PointsEntry } from '../../types';
import { exportToExcel, exportToPDF } from '../../lib/exportUtils';
import { VirtualTableBody } from '../../components/ui/VirtualTableBody';
import { useProgressiveList } from '../../hooks/useProgressiveList';
import { formatChestNumber } from '../../lib/utils';

export function PointsTablePage() {
  const [department, setDepartment] = useState('');
  const [categoryId, setCategoryId] = useState('');

  const { data: categoryOptions } = useQuery({
    queryKey: ['points-category-options'],
    queryFn: async () => (await api.get('/points/departments/filters')).data.categories as { id: number; name: string }[],
  });

  const { data: points, isLoading, isError, refetch } = useQuery({
    queryKey: ['points', department, categoryId],
    queryFn: async () => (await api.get('/points', { params: { ...(department ? { department_code: department } : {}), ...(categoryId ? { category_id: categoryId } : {}) } })).data as PointsEntry[]
  });

  const rows = useMemo(() => points || [], [points]);
  const mobileRows = useProgressiveList(rows, 25, 25);
  const columns = useMemo(() => [
    { header: 'Rank', key: 'rank' },
    { header: 'Chest #', key: 'chest_number' },
    { header: 'Student', key: 'student_name' },
    { header: 'Dept', key: 'class_course' },
    { header: 'Arts Pts', key: 'arts_points' },
    { header: 'Sports Pts', key: 'sports_points' },
    { header: 'Track Pts', key: 'track_points' },
    { header: 'Total', key: 'total_points' },
  ], []);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <h2 className="text-2xl font-bold">Points Table</h2>
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="points-dept-filter" className="sr-only">Filter by Department</label>
          <select id="points-dept-filter" aria-label="Filter by Department" value={department} onChange={e => setDepartment(e.target.value)} className="form-input w-auto">
            <option value="">All Departments</option>
            <option value="CHE">CHE</option>
            <option value="CE">CE</option>
            <option value="ME">ME</option>
            <option value="ELE">ELE</option>
            <option value="EEE">EEE</option>
            <option value="IE">IE</option>
          </select>
          <label htmlFor="points-category-filter" className="sr-only">Filter by sport or division</label>
          <select id="points-category-filter" aria-label="Filter by sport or division" value={categoryId} onChange={e => setCategoryId(e.target.value)} className="form-input w-auto max-w-full">
            <option value="">All Events</option>
            {categoryOptions?.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
          </select>
          <button
            type="button"
            onClick={() => exportToExcel(rows, columns, 'points_leaderboard')}
            disabled={!rows.length}
            className="btn-secondary"
          >
            <FileSpreadsheet size={16} /> Export Excel
          </button>
          <button
            type="button"
            onClick={() => exportToPDF(rows, columns, 'points_leaderboard', 'TalentX Points Leaderboard', department ? `Department: ${department}` : '')}
            disabled={!rows.length}
            className="btn-primary"
          >
            <Download size={16} /> Export PDF
          </button>
        </div>
      </div>

      <div className="card !p-0">
        {isLoading ? <LoadingSpinner /> : isError ? (
          <div className="text-center py-8 space-y-3">
            <p className="text-red-600 font-medium">Failed to load points leaderboard.</p>
            <button type="button" onClick={() => refetch()} className="btn-secondary btn-sm">Retry</button>
          </div>
        ) : (
          <>
            <div className="md:hidden divide-y divide-gray-100">
              {mobileRows.visibleItems.map((p: PointsEntry) => (
                <article key={p.student_id} className={`p-4 space-y-2 ${p.rank === 1 ? 'bg-amber-50/70' : p.rank === 2 ? 'bg-slate-50/70' : p.rank === 3 ? 'bg-orange-50/70' : ''}`}>
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <span className="font-bold text-gray-900 mr-2">#{p.rank}</span>
                      <span className="font-semibold text-gray-900">{p.student_name}</span>
                      <div className="flex items-center gap-2 mt-1 text-xs text-gray-500">
                        <span className="badge badge-blue">{p.class_course || '-'}</span>
                        <span>Chest: {formatChestNumber(p.chest_number) || '-'}</span>
                      </div>
                    </div>
                    <span className="font-bold text-indigo-600 text-lg shrink-0">{p.total_points} pts</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-xs text-gray-600 bg-gray-50 rounded-lg p-2">
                    <span>Arts: <strong>{p.arts_points}</strong></span>
                    <span>Sports: <strong>{p.sports_points}</strong></span>
                    <span>Track: <strong>{p.track_points}</strong></span>
                  </div>
                </article>
              ))}
              {rows.length === 0 && <p className="text-center py-8 text-gray-500 text-sm">No points recorded yet.</p>}
              {mobileRows.hasMore && (
                <div ref={mobileRows.sentinelRef} className="p-4 text-center">
                  <button type="button" onClick={mobileRows.showMore} className="btn-secondary btn-sm">
                    Show more ({mobileRows.remainingCount} remaining)
                  </button>
                </div>
              )}
            </div>
            <div className="hidden md:block table-container border-0 rounded-none">
              <table className="table">
                <thead>
                  <tr>
                    <th>Rank</th><th>Chest #</th><th>Student</th><th>Dept</th>
                    <th>Arts Pts</th><th>Sports Pts</th><th>Track Pts</th><th className="bg-indigo-50 font-bold text-indigo-900">Total</th>
                  </tr>
                </thead>
                <VirtualTableBody
                  items={rows}
                  colSpan={8}
                  rowHeight={52}
                  emptyState={<tr><td colSpan={8} className="text-center py-8 text-gray-500">No points recorded yet.</td></tr>}
                  renderRow={(p: PointsEntry) => (
                    <tr key={p.student_id} className={p.rank === 1 ? 'bg-amber-50' : p.rank === 2 ? 'bg-slate-50' : p.rank === 3 ? 'bg-orange-50' : ''}>
                      <td className="font-bold text-lg">#{p.rank}</td>
                      <td>{formatChestNumber(p.chest_number) || '-'}</td>
                      <td className="font-medium">{p.student_name}</td>
                      <td><span className="badge badge-blue">{p.class_course || '-'}</span></td>
                      <td className="text-gray-500">{p.arts_points}</td>
                      <td className="text-gray-500">{p.sports_points}</td>
                      <td className="text-gray-500">{p.track_points}</td>
                      <td className="font-bold text-indigo-600 text-lg">{p.total_points}</td>
                    </tr>
                  )}
                />
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
