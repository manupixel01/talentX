import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '../../lib/api';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';
import { Event, Result } from '../../types';
import { formatChestNumber, getMedalEmoji } from '../../lib/utils';

export function JudgeResultsPage() {
  const [selectedEvent, setSelectedEvent] = useState('');
  const { data: events, isError: eventsError, refetch: refetchEvents } = useQuery({
    queryKey: ['judge-events'],
    queryFn: async () => (await api.get('/dashboard')).data?.assignedEvents,
  });
  const { data: results, isLoading, isError: resultsError, refetch: refetchResults } = useQuery({
    queryKey: ['results', selectedEvent],
    queryFn: async () => selectedEvent ? (await api.get(`/results/event/${selectedEvent}`)).data : [],
    enabled: !!selectedEvent
  });

  return (
    <div className="space-y-6">
      <h2 className="text-2xl font-bold">Results Viewer</h2>
      <div className="card p-4">
        <label htmlFor="judge-results-event" className="form-label">Select Event</label>
        <select id="judge-results-event" value={selectedEvent} onChange={e => setSelectedEvent(e.target.value)} className="form-input max-w-md">
          <option value="">-- Choose Finalized Event --</option>
          {events?.filter((e: Event) => e.results_finalized).map((e: Event) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </select>
        {eventsError && (
          <div className="mt-2 flex items-center gap-2 text-sm text-red-600">
            <span>Unable to load assigned events.</span>
            <button type="button" onClick={() => refetchEvents()} className="underline font-medium">Retry</button>
          </div>
        )}
      </div>

      {selectedEvent && (
        <div className="card !p-0">
          {isLoading ? <LoadingSpinner /> : resultsError ? (
            <div className="text-center py-8 space-y-2">
              <p className="text-red-600 font-medium">Failed to load results for this event.</p>
              <button type="button" onClick={() => refetchResults()} className="btn-secondary btn-sm">Retry</button>
            </div>
          ) : (
            <div className="table-container border-0 rounded-none">
              <table className="table">
                <thead><tr><th>Position</th><th>Chest #</th><th>Student</th><th>Final Score</th></tr></thead>
                <tbody>
                  {results?.map((r: Result) => (
                    <tr key={r.id}>
                      <td className="font-bold text-lg">{r.position} {getMedalEmoji(r.position)}</td>
                      <td>{formatChestNumber(r.chest_number) || '-'}</td><td className="font-medium">{r.student_name}</td>
                      <td className="font-semibold">{r.final_score != null ? Number(r.final_score).toFixed(2) : '-'}</td>
                    </tr>
                  ))}
                  {!results?.length && <tr><td colSpan={4} className="text-center py-4">No results available</td></tr>}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
