import React, { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { ArrowLeft, CheckCircle } from 'lucide-react';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import toast from 'react-hot-toast';
import { formatChestNumber } from '../../lib/utils';

export function JudgeEventDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [scores, setScores] = useState<Record<number, { score: string; remarks: string }>>({});
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [correctionMode, setCorrectionMode] = useState(false);
  const [correctionReason, setCorrectionReason] = useState('');

  const { data: event, isError: eventError, refetch: refetchEvent } = useQuery({
    queryKey: ['event', id],
    queryFn: async () => (await api.get(`/events/${id}`)).data,
  });
  const { data: participants, isLoading, isError: scoresError, refetch: refetchScores } = useQuery({
    queryKey: ['judge-scores', id],
    queryFn: async () => (await api.get(`/scores/event/${id}/judge`)).data,
  });

  useEffect(() => {
    if (Array.isArray(participants)) {
      const initial: Record<number, { score: string; remarks: string }> = {};
      participants.forEach((p: any) => {
        initial[p.student_id] = { score: p.score ?? '', remarks: p.remarks || '' };
      });
      setScores(initial);
    }
  }, [participants]);

  const buildPayload = () =>
    Object.entries(scores).map(([student_id, val]) => ({
      student_id: Number(student_id),
      score: val.score === '' ? null : Number(val.score),
      remarks: val.remarks,
    }));

  const saveMutation = useMutation({
    mutationFn: async () => {
      await api.put(`/scores/event/${id}/judge`, { scores: buildPayload() });
    },
    onSuccess: () => { toast.success('Draft scores saved'); queryClient.invalidateQueries({ queryKey: ['judge-scores', id] }); },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to save scores')
  });

  const submitMutation = useMutation({
    mutationFn: async () => {
      await api.put(`/scores/event/${id}/judge`, { scores: buildPayload() });
      return api.post(`/scores/event/${id}/submit`);
    },
    onSuccess: () => {
      setConfirmSubmit(false);
      toast.success('Final scores submitted and locked!');
      queryClient.invalidateQueries({ queryKey: ['judge-scores', id] });
      queryClient.invalidateQueries({ queryKey: ['judge-dashboard'] });
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to submit scores')
  });

  const correctionMutation = useMutation({
    mutationFn: async () => api.post(`/results/event/${id}/correct`, { reason: correctionReason, scores: buildPayload() }),
    onSuccess: () => {
      setCorrectionMode(false);
      setCorrectionReason('');
      toast.success('Published results corrected');
      queryClient.invalidateQueries({ queryKey: ['judge-scores', id] });
      queryClient.invalidateQueries({ queryKey: ['event', id] });
      queryClient.invalidateQueries({ queryKey: ['results-global'] });
      queryClient.invalidateQueries({ queryKey: ['dept-leaderboard'] });
      queryClient.invalidateQueries({ queryKey: ['dept-detail'] });
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to correct results'),
  });

  if (isLoading) return <LoadingSpinner />;
  if (eventError || scoresError) return (
    <div className="card text-center py-8 space-y-3">
      <p className="text-red-600 font-medium">Failed to load event scoring details.</p>
      <div className="flex justify-center gap-2">
        <button type="button" onClick={() => navigate('..', { relative: 'path' })} className="btn-secondary btn-sm">Back</button>
        <button type="button" onClick={() => { refetchEvent(); refetchScores(); }} className="btn-primary btn-sm">Retry</button>
      </div>
    </div>
  );

  const resultsPublished = Boolean(event?.results_finalized);
  const isSubmitted = !correctionMode && (resultsPublished || (participants?.length > 0 && participants.every((p: any) => p.submitted)));
  const correctionReady = correctionReason.trim().length >= 10 && participants?.length > 0 && participants.every((p: any) => {
    const score = scores[p.student_id]?.score;
    return score !== '' && Number.isFinite(Number(score)) && Number(score) >= 0 && Number(score) <= 100;
  });

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex items-center gap-4">
        <button type="button" aria-label="Go back" onClick={() => navigate('..', { relative: 'path' })} className="p-2 bg-white rounded-lg border shadow-sm hover:bg-gray-50"><ArrowLeft size={20} /></button>
        <div className="flex-1 min-w-0">
          <h2 className="text-xl sm:text-2xl font-bold truncate">{event?.name} - Scoring</h2>
          <p className="text-xs text-gray-500">{event?.date || 'Date TBD'} {event?.time || ''} {event?.venue ? `· ${event.venue}` : ''}</p>
        </div>
      </div>

      {/* Mobile card scoring layout */}
      <div className="md:hidden space-y-3">
        {participants?.map((p: any) => (
          <div key={p.student_id} className="card space-y-3 animate-sheet-up">
            <div className="flex items-center justify-between">
              <p className="font-bold text-gray-900">{p.student_name}</p>
              <span className="badge badge-indigo font-mono">{formatChestNumber(p.chest_number) || '-'}</span>
            </div>
            <div>
              <label htmlFor={`score-mobile-${p.student_id}`} className="form-label">Score (0 - 100)</label>
              <input
                id={`score-mobile-${p.student_id}`}
                type="number"
                min="0"
                max="100"
                step="0.1"
                disabled={isSubmitted}
                value={scores[p.student_id]?.score ?? ''}
                onChange={e => setScores(s => ({ ...s, [p.student_id]: { ...s[p.student_id], score: e.target.value } }))}
                className="form-input"
              />
            </div>
            <div>
              <label htmlFor={`remarks-mobile-${p.student_id}`} className="form-label">Remarks</label>
              <input
                id={`remarks-mobile-${p.student_id}`}
                type="text"
                disabled={isSubmitted}
                value={scores[p.student_id]?.remarks ?? ''}
                onChange={e => setScores(s => ({ ...s, [p.student_id]: { ...s[p.student_id], remarks: e.target.value } }))}
                className="form-input"
                placeholder="Optional remarks"
              />
            </div>
          </div>
        ))}
      </div>

      {/* Desktop table scoring layout */}
      <div className="hidden md:block card !p-0">
        <div className="table-container border-0 rounded-none">
          <table className="table">
            <thead><tr><th>Chest #</th><th>Student</th><th>Score (0-100)</th><th>Remarks</th></tr></thead>
            <tbody>
              {participants?.map((p: any) => (
                <tr key={p.student_id}>
                  <td className="font-mono">{formatChestNumber(p.chest_number) || '-'}</td>
                  <td className="font-medium">{p.student_name}</td>
                  <td>
                    <input type="number" min="0" max="100" step="0.1" disabled={isSubmitted}
                      aria-label={`Score for ${p.student_name}`}
                      value={scores[p.student_id]?.score ?? ''}
                      onChange={e => setScores(s => ({ ...s, [p.student_id]: { ...s[p.student_id], score: e.target.value } }))}
                      className="form-input max-w-[120px]" />
                  </td>
                  <td>
                    <input type="text" disabled={isSubmitted}
                      aria-label={`Remarks for ${p.student_name}`}
                      value={scores[p.student_id]?.remarks ?? ''}
                      onChange={e => setScores(s => ({ ...s, [p.student_id]: { ...s[p.student_id], remarks: e.target.value } }))}
                      className="form-input" placeholder="Optional" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card flex flex-col sm:flex-row sm:items-center justify-end gap-3 animate-fade-in">
        {correctionMode ? (
          <div className="w-full space-y-3">
            <p className="text-sm text-amber-800">Changing these scores republishes the event rankings and point totals. Enter a clear correction reason.</p>
            <label htmlFor="score-correction-reason" className="form-label">Correction reason</label>
            <textarea id="score-correction-reason" rows={3} maxLength={500} value={correctionReason} onChange={e => setCorrectionReason(e.target.value)} className="form-input" />
            <div className="flex flex-wrap justify-end gap-3">
              <button type="button" onClick={() => { setCorrectionMode(false); setCorrectionReason(''); }} className="btn-secondary">Cancel</button>
              <button type="button" onClick={() => correctionMutation.mutate()} disabled={!correctionReady || correctionMutation.isPending} className="btn-primary">
                {correctionMutation.isPending ? 'Correcting...' : 'Apply Result Correction'}
              </button>
            </div>
          </div>
        ) : resultsPublished ? (
          <>
            <span className="text-emerald-600 font-bold flex items-center gap-2"><CheckCircle size={18} /> Official Results Published</span>
            <button type="button" onClick={() => setCorrectionMode(true)} className="btn-secondary">Correct Published Scores</button>
          </>
        ) : !isSubmitted ? (
          <>
            <button onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending} className="btn-secondary">Save Draft</button>
            <button
              onClick={() => setConfirmSubmit(true)}
              disabled={submitMutation.isPending || saveMutation.isPending || !participants?.length}
              className="btn-primary"
            >
              Submit Final Scores
            </button>
          </>
        ) : (
          <span className="text-emerald-600 font-bold flex items-center gap-2">
            <CheckCircle size={18} /> Scores Submitted & Locked
          </span>
        )}
      </div>

      <ConfirmDialog
        isOpen={confirmSubmit}
        onClose={() => setConfirmSubmit(false)}
        onConfirm={() => submitMutation.mutate()}
        title="Submit Final Scores"
        message="Submit final scores for all participants? Scores cannot be edited once submitted."
        confirmLabel="Submit Final Scores"
        variant="warning"
        isLoading={submitMutation.isPending}
      />
    </div>
  );
}
