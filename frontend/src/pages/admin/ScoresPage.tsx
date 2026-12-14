import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '../../lib/api';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';
import { Event, ScoreEntry } from '../../types';
import { VirtualTableBody } from '../../components/ui/VirtualTableBody';
import { formatChestNumber } from '../../lib/utils';

export function ScoresPage() {
  const [selectedEvent, setSelectedEvent] = useState('');

  const { data: events, isLoading: eventsLoading, isError: eventsError } = useQuery({
    queryKey: ['events-minimal'],
    queryFn: async () => (await api.get('/events')).data
  });

  const { data: scores, isLoading, isError } = useQuery({
    queryKey: ['scores', selectedEvent],
    queryFn: async () => selectedEvent ? (await api.get(`/scores/event/${selectedEvent}`)).data : [],
    enabled: !!selectedEvent
  });

  const eventList: Event[] = useMemo(() => (Array.isArray(events) ? events : []), [events]);
  // The API returns the participant score rows directly as an array, not { matrix: [...] }.
  const scoreRows: ScoreEntry[] = useMemo(() => (Array.isArray(scores) ? scores : []), [scores]);
  const judges = useMemo(() => {
    const map = new Map<number, ScoreEntry['judge_scores'][number]>();
    for (const row of scoreRows) {
      for (const js of row.judge_scores || []) {
        if (!map.has(js.judge_id)) map.set(js.judge_id, js);
      }
    }
    return Array.from(map.values());
  }, [scoreRows]);

  return (
    <div className="space-y-6">
      <h2 className="text-2xl font-bold">Scores Overview</h2>
      <div className="card p-4">
        <label htmlFor="admin-scores-event" className="form-label">Select Event</label>
        {eventsLoading ? <LoadingSpinner /> : (
          <select id="admin-scores-event" value={selectedEvent} onChange={e => setSelectedEvent(e.target.value)} className="form-input max-w-md">
            <option value="">-- Choose Event --</option>
            {eventList.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
        )}
        {eventsError && <p className="text-sm text-red-600 mt-2">Unable to load events. Please refresh and try again.</p>}
      </div>

      {selectedEvent && (
        <div className="card !p-0">
          {isLoading ? <LoadingSpinner /> : isError ? (
            <p className="text-center py-6 text-red-600">Unable to load scores for this event. Please try again.</p>
          ) : (
            <div className="table-container border-0 rounded-none">
              <table className="table">
                <thead>
                  <tr>
                    <th>Chest #</th><th>Student</th>
                    {judges.map(j => <th key={j.judge_id}>{j.judge_name}</th>)}
                    <th className="bg-indigo-50 font-bold text-indigo-900">Average</th>
                  </tr>
                </thead>
                <VirtualTableBody
                  items={scoreRows}
                  colSpan={Math.max(3, judges.length + 3)}
                  rowHeight={48}
                  emptyState={<tr><td colSpan={Math.max(3, judges.length + 3)} className="text-center py-4">No participants or scores found for this event.</td></tr>}
                  renderRow={(row: ScoreEntry) => {
                    const scoreMap = new Map((row.judge_scores || []).map(js => [js.judge_id, js]));
                    return (
                      <tr key={row.student_id}>
                        <td>{formatChestNumber(row.chest_number) || '-'}</td>
                        <td className="font-medium">{row.student_name}</td>
                        {judges.map(judge => {
                          const judgeScore = scoreMap.get(judge.judge_id);
                          return (
                            <td key={judge.judge_id} className={judgeScore?.submitted ? 'text-green-600 font-medium' : 'text-gray-400'}>
                              {judgeScore?.submitted && judgeScore.score !== null ? judgeScore.score : 'Pending'}
                            </td>
                          );
                        })}
                        <td className="bg-indigo-50/50 font-bold text-indigo-600">
                          {row.avg_score != null ? Number(row.avg_score).toFixed(2) : '-'}
                        </td>
                      </tr>
                    );
                  }}
                />
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
