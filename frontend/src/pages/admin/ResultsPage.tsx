import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';
import { Event, Category } from '../../types';
import { formatChestNumber, getMedalEmoji } from '../../lib/utils';
import { FilterPanel, FilterConfig } from '../../components/ui/FilterPanel';
import { ExportMenu } from '../../components/ui/ExportMenu';
import { Pagination } from '../../components/ui/Pagination';
import { exportToExcel, exportToPDF } from '../../lib/exportUtils';
import { fetchAllPaginated } from '../../lib/eventExport';
import { DEPARTMENTS, SEMESTERS } from '../../lib/constants';
import toast from 'react-hot-toast';

export function ResultsPage() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [activeFilters, setActiveFilters] = useState<Record<string, string>>({});
  const [selectedFinalizeEvent, setSelectedFinalizeEvent] = useState('');
  const queryClient = useQueryClient();

  const { data: events } = useQuery({ queryKey: ['events-minimal'], queryFn: async () => (await api.get('/events')).data });
  const { data: categories } = useQuery({ queryKey: ['categories'], queryFn: async () => (await api.get('/categories')).data });
  const eventList: Event[] = Array.isArray(events) ? events : [];
  const pendingEvents = eventList.filter(event => !event.results_finalized && event.status !== 'cancelled');

  const { data: judgeStatuses, isLoading: judgeStatusesLoading, isError: judgeStatusesError } = useQuery({
    queryKey: ['judge-status', selectedFinalizeEvent],
    queryFn: async () => (await api.get(`/scores/event/${selectedFinalizeEvent}/judge-status`)).data as { judge_name: string; submitted_count: number; total_participants: number; is_all_submitted: boolean }[],
    enabled: !!selectedFinalizeEvent
  });

  const finalizeMutation = useMutation({
    mutationFn: () => api.post(`/results/event/${selectedFinalizeEvent}/finalize`),
    onSuccess: () => {
      toast.success('Results finalized successfully. Certificates can now be issued.');
      setSelectedFinalizeEvent('');
      queryClient.invalidateQueries({ queryKey: ['events-minimal'] });
      queryClient.invalidateQueries({ queryKey: ['results-global'] });
      queryClient.invalidateQueries({ queryKey: ['scores'] });
      queryClient.invalidateQueries({ queryKey: ['judge-status'] });
      queryClient.invalidateQueries({ queryKey: ['dept-leaderboard'] });
      queryClient.invalidateQueries({ queryKey: ['dept-detail'] });
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Unable to finalize results. Check judge submissions and try again.')
  });

  const handleFinalize = () => {
    if (!selectedFinalizeEvent || finalizeMutation.isPending) return;
    const incomplete = (judgeStatuses || []).filter(judge => !judge.is_all_submitted);
    if (!judgeStatuses?.length || incomplete.length) {
      toast.error('All assigned judges must submit scores for every eligible participant.');
      return;
    }
    if (window.confirm('Finalize results for this event? This permanently locks score changes for the event. Please verify all scores and rankings before continuing.')) {
      finalizeMutation.mutate();
    }
  };

  const filterConfig: FilterConfig[] = [
    { key: 'event_id', label: 'Event', options: events?.filter((e: Event) => e.results_finalized).map((e: Event) => ({ label: e.name, value: e.id.toString() })) || [] },
    { key: 'category_id', label: 'Category', options: categories?.map((c: Category) => ({ label: c.name, value: c.id.toString() })) || [] },
    { key: 'department', label: 'Department', options: DEPARTMENTS.map(d => ({ label: d.name, value: d.code })) },
    { key: 'semester', label: 'Semester', options: SEMESTERS.map(s => ({ label: `Semester ${s}`, value: s.toString() })) }
  ];

  const queryParams = { 
    page, limit: 20, search, 
    event_id: activeFilters.event_id,
    category_id: activeFilters.category_id,
    department: activeFilters.department,
    semester: activeFilters.semester
  };

  const { data, isLoading } = useQuery({
    queryKey: ['results-global', queryParams],
    queryFn: async () => (await api.get('/results', { params: queryParams })).data
  });

  const fetchAllFiltered = async () => {
    const { page: _p, limit: _l, ...rest } = queryParams;
    return fetchAllPaginated('/results', rest);
  };

  const exportColumns = [
    { header: 'Event', key: 'event_name' },
    { header: 'Category', key: 'category_name' },
    { header: 'Position', key: 'position' },
    { header: 'Student Name', key: 'student_name' },
    { header: 'PRN', key: 'prn' },
    { header: 'Chest #', key: 'chest_number' },
    { header: 'Department', key: 'department' },
    { header: 'Sem', key: 'semester' },
    { header: 'Score', key: 'final_score' },
    { header: 'Points', key: 'points_awarded' }
  ];

  const getFilterSubtitle = () => {
    const parts = [];
    if (search) parts.push(`Search: ${search}`);
    if (activeFilters.event_id) {
      const evt = events?.find((e: Event) => e.id.toString() === activeFilters.event_id);
      if (evt) parts.push(`Event: ${evt.name}`);
    }
    if (activeFilters.category_id) {
      const cat = categories?.find((c: Category) => c.id.toString() === activeFilters.category_id);
      if (cat) parts.push(`Category: ${cat.name}`);
    }
    if (activeFilters.department) parts.push(`Dept: ${activeFilters.department}`);
    if (activeFilters.semester) parts.push(`Sem: ${activeFilters.semester}`);
    return parts.join(' | ') || 'All Results';
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <h2 className="text-2xl font-bold">Results</h2>
        <div className="flex gap-2">
          <ExportMenu
            onExportExcel={async () => { try { await exportToExcel(await fetchAllFiltered(), exportColumns, 'Filtered_Results'); } catch (err: any) { toast.error(err?.response?.data?.error || 'Failed to export Excel'); } }}
            onExportPDF={async () => { try { await exportToPDF(await fetchAllFiltered(), exportColumns, 'Filtered_Results', 'Results Report', getFilterSubtitle()); } catch (err: any) { toast.error(err?.response?.data?.error || 'Failed to export PDF'); } }}
          />
        </div>
      </div>

      <section className="card space-y-4">
        <div>
          <h3 className="text-lg font-semibold">Finalize Event Results</h3>
          <p className="text-sm text-gray-500 mt-1">Review every assigned judge's submission before publishing results. Finalization locks further score changes.</p>
        </div>
        {pendingEvents.length === 0 ? (
          <p className="text-sm text-gray-500">There are no events awaiting result finalization.</p>
        ) : (
          <div className="flex flex-col sm:flex-row sm:items-end gap-3">
            <div className="flex-1 max-w-xl">
              <label htmlFor="finalize-event-select" className="form-label">Event Pending Finalization</label>
              <select id="finalize-event-select" className="form-input" value={selectedFinalizeEvent} onChange={e => setSelectedFinalizeEvent(e.target.value)}>
                <option value="">-- Select an event with pending results --</option>
                {pendingEvents.map(event => <option key={event.id} value={event.id}>{event.name}</option>)}
              </select>
            </div>
            <button type="button" className="btn-secondary" disabled={!selectedFinalizeEvent || judgeStatusesLoading} onClick={() => queryClient.invalidateQueries({ queryKey: ['judge-status', selectedFinalizeEvent] })}>
              {judgeStatusesLoading ? 'Checking...' : 'Refresh Submission Status'}
            </button>
          </div>
        )}
        {selectedFinalizeEvent && (
          <div className="space-y-3">
            {judgeStatusesLoading ? <LoadingSpinner /> : judgeStatusesError ? (
              <p className="text-sm text-red-600">Could not load judge submission status. Refresh and try again.</p>
            ) : (
              <>
                {!judgeStatuses?.length ? <p className="text-sm text-red-600">No judges are assigned to this event. Assign judges before finalizing.</p> : (
                  <div className="overflow-x-auto">
                    <table className="table">
                      <thead><tr><th>Judge</th><th>Submitted</th><th>Status</th></tr></thead>
                      <tbody>
                        {judgeStatuses.map((judge, index) => (
                          <tr key={index}>
                            <td>{judge.judge_name}</td>
                            <td>{judge.submitted_count} / {judge.total_participants}</td>
                            <td className={judge.is_all_submitted ? 'text-green-600 font-medium' : 'text-amber-600 font-medium'}>{judge.is_all_submitted ? 'Complete' : 'Pending'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <p className="text-sm text-gray-600">Finalization is available only when every assigned judge has submitted a valid score for every eligible participant.</p>
                  <button type="button" className="btn-primary shrink-0" disabled={finalizeMutation.isPending || !judgeStatuses?.length || judgeStatuses.some(judge => !judge.is_all_submitted)} onClick={handleFinalize}>
                    {finalizeMutation.isPending ? 'Finalizing...' : 'Finalize Results'}
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </section>

      <FilterPanel 
        search={search}
        onSearchChange={v => { setSearch(v); setPage(1); }}
        filters={filterConfig}
        activeFilters={activeFilters}
        onFilterChange={(k, v) => { setActiveFilters(prev => ({...prev, [k]: v})); setPage(1); }}
        onClearFilters={() => { setActiveFilters({}); setSearch(''); setPage(1); }}
        totalResults={data?.total}
        searchPlaceholder="Search student name, PRN, event name..."
      />

      <div className="card !p-0">
        {isLoading ? <LoadingSpinner /> : (
          <>
            <div className="md:hidden divide-y divide-gray-100">
              {data?.data?.map((r: any) => (
                <article key={r.id} className={`p-4 space-y-2 ${r.position && r.position <= 3 ? 'bg-amber-50/40' : ''}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-gray-900">{r.student_name}</p>
                      <p className="text-xs text-gray-500 font-mono">Chest: {formatChestNumber(r.chest_number) || '-'} · {r.prn}</p>
                      <p className="text-xs text-gray-500">{r.department} (Sem {r.semester})</p>
                    </div>
                    <span className="font-bold text-lg shrink-0">{r.position} {getMedalEmoji(r.position)}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs bg-gray-50 rounded-lg p-2.5">
                    <div>
                      <p className="font-medium text-gray-900">{r.event_name}</p>
                      <p className="text-gray-500">{r.category_name}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-gray-600">Score: <strong>{r.final_score != null ? Number(r.final_score).toFixed(2) : '-'}</strong></p>
                      <p className="font-bold text-indigo-600">+{r.points_awarded} pts</p>
                    </div>
                  </div>
                </article>
              ))}
              {!data?.data?.length && <p className="text-center py-8 text-sm text-gray-500">No results found</p>}
            </div>

            <div className="hidden md:block table-container border-0 rounded-none">
              <table className="table">
                <thead><tr><th>Position</th><th>Event</th><th>Student</th><th>PRN / Dept</th><th>Score</th><th>Points</th></tr></thead>
                <tbody>
                  {data?.data?.map((r: any) => (
                    <tr key={r.id} className={r.position && r.position <= 3 ? 'bg-amber-50/30' : ''}>
                      <td className="font-bold text-lg">{r.position} {getMedalEmoji(r.position)}</td>
                      <td>
                        <div className="font-medium">{r.event_name}</div>
                        <div className="text-xs text-gray-500">{r.category_name}</div>
                      </td>
                      <td>
                        <div className="font-medium">{r.student_name}</div>
                        <div className="text-xs text-gray-500 font-mono">Chest: {formatChestNumber(r.chest_number) || '-'}</div>
                      </td>
                      <td>
                        <div className="font-mono text-xs">{r.prn}</div>
                        <div className="text-xs text-gray-500">{r.department} (Sem {r.semester})</div>
                      </td>
                      <td className="font-semibold">{r.final_score != null ? Number(r.final_score).toFixed(2) : '-'}</td>
                      <td className="font-bold text-indigo-600">+{r.points_awarded}</td>
                    </tr>
                  ))}
                  {!data?.data?.length && <tr><td colSpan={6} className="text-center py-8 text-gray-500">No results found</td></tr>}
                </tbody>
              </table>
            </div>
            <Pagination page={page} total={data?.total || 0} limit={20} onChange={setPage} />
          </>
        )}
      </div>
    </div>
  );
}
