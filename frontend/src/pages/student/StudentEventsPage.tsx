import React, { useEffect, useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { formatDateTime } from '../../lib/utils';
import { Event } from '../../types';
import { GroupRegistrationModal } from '../../components/GroupRegistrationModal';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { Modal } from '../../components/ui/Modal';
import { useProgressiveList } from '../../hooks/useProgressiveList';
import { useAuthStore } from '../../store/authStore';
import toast from 'react-hot-toast';
import { Users, CalendarX, AlertTriangle, CheckCircle } from 'lucide-react';

export function StudentEventsPage() {
  const [filter, setFilter] = useState('All');
  const [groupModalEvent, setGroupModalEvent] = useState<Event | null>(null);
  const [withdrawReason, setWithdrawReason] = useState('');
  const [confirmAction, setConfirmAction] = useState<{ kind: 'register' | 'withdraw'; event: Event } | null>(null);
  const queryClient = useQueryClient();
  const { user } = useAuthStore();

  const { data: events, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['student-events'],
    queryFn: async () => {
      const response = await api.get('/events');
      return Array.isArray(response.data) ? (response.data as Event[]) : [];
    },
    enabled: Boolean(user),
  });

  const registerMut = useMutation({
    mutationFn: (id: number) => api.post(`/registrations/event/${id}`),
    onSuccess: () => {
      toast.success('Successfully registered for event!');
      setConfirmAction(null);
      queryClient.invalidateQueries({ queryKey: ['student-events'] });
      queryClient.invalidateQueries({ queryKey: ['my-registrations'] });
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Registration failed'),
  });

  const withdrawMut = useMutation({
    mutationFn: (id: number) => api.delete(`/registrations/event/${id}`, { data: { reason: withdrawReason.trim() } }),
    onSuccess: () => {
      toast.success('Withdrawal request submitted');
      setWithdrawReason('');
      queryClient.invalidateQueries({ queryKey: ['pending-counts'] });
      setConfirmAction(null);
      queryClient.invalidateQueries({ queryKey: ['student-events'] });
      queryClient.invalidateQueries({ queryKey: ['my-registrations'] });
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to request withdrawal'),
  });

  const safeEvents = useMemo(() => (Array.isArray(events) ? events : []), [events]);

  const categories = useMemo(
    () => [
      'All',
      ...Array.from(
        new Set(safeEvents.map((e: Event) => e.category_name).filter((n): n is string => Boolean(n)))
      ),
    ],
    [safeEvents]
  );

  useEffect(() => {
    if (filter !== 'All' && !categories.includes(filter)) {
      setFilter('All');
    }
  }, [categories, filter]);

  const upcoming = useMemo(
    () =>
      safeEvents.filter(
        (e: Event) => e.status === 'upcoming' && (filter === 'All' || e.category_name === filter)
      ),
    [safeEvents, filter]
  );

  const progressive = useProgressiveList(upcoming, 24, 24);

  if (!user) return null;
  if (isLoading) return <LoadingSpinner />;
  if (isError) {
    const errMessage = (error as any)?.response?.data?.error || (error as Error)?.message || 'Unable to load events right now.';
    return (
      <div className="card text-center py-12 flex flex-col items-center gap-3 text-gray-600">
        <AlertTriangle size={36} className="text-red-500" />
        <p className="font-semibold text-gray-900">Failed to load events</p>
        <p className="text-sm text-gray-500 max-w-md">{errMessage}</p>
        <button type="button" onClick={() => refetch()} className="btn-primary mt-1">
          Try Again
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <h2 className="text-2xl font-bold">Upcoming Events</h2>

      {/* Dynamic category filter */}
      <div className="flex gap-2 flex-nowrap overflow-x-auto touch-scroll bg-gray-100 p-1 rounded-lg w-full sm:w-fit">
        {categories.map(f => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`shrink-0 min-h-11 px-4 py-2 rounded-md text-sm font-medium transition-all ${filter === f ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500 hover:text-gray-700'}`}
          >
            {f}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {progressive.visibleItems.map((e: Event) => {
          const isGroup = (e.group_size || 1) > 1;
          const isFull = (e.participant_count || 0) >= e.max_participants;
          const isPendingGroup = e.registration_status === 'pending_group';
          const isWithdrawalPending = e.registration_status === 'withdrawal_pending';
          const isRegistered = e.is_registered && !['withdrawn', 'cancelled'].includes(e.registration_status || '');

          return (
            <div key={e.id} className="card flex flex-col border-l-4" style={{ borderLeftColor: e.category_color || '#10B981' }}>
              <div className="flex justify-between items-start mb-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">{e.category_name}</span>
                  {isGroup && (
                    <span className="inline-flex items-center gap-1 text-xs bg-violet-100 text-violet-700 font-semibold px-2 py-0.5 rounded-full">
                      <Users size={11} /> Group of {e.group_size}
                    </span>
                  )}
                </div>
                <StatusBadge status={e.status} />
              </div>

              <h3 className="font-bold text-lg mb-2">{e.name}</h3>

              <div className="space-y-1 mb-4 flex-1 text-sm text-gray-600">
                <p>📅 {e.date ? formatDateTime(`${e.date}T${e.time || '00:00'}`) : 'Date TBA'}</p>
                <p>📍 {e.venue || 'Venue TBA'}</p>
                {e.allowed_semesters && e.allowed_semesters.length > 0 && (
                  <p>🎓 Semesters: {e.allowed_semesters.join(', ')}</p>
                )}
                {e.allowed_departments && e.allowed_departments.length > 0 && (
                  <p>🏫 Eligible departments: {e.allowed_departments.join(', ')}</p>
                )}
                <p className={`font-medium ${isFull ? 'text-red-500' : 'text-gray-600'}`}>
                  👥 {e.participant_count || 0} / {e.max_participants} spots{isFull ? ' — Full' : ' available'}
                </p>
              </div>

              {/* Action button logic */}
              {isWithdrawalPending ? (
                <button disabled className="btn-secondary w-full opacity-85 cursor-not-allowed text-amber-700 bg-amber-50 border-amber-200">
                  ⏳ Withdrawal Requested
                </button>
              ) : isPendingGroup ? (
                <button disabled className="btn-secondary w-full opacity-85 cursor-not-allowed text-violet-700 bg-violet-50 border-violet-200 flex items-center justify-center gap-2">
                  <Users size={14} /> Waiting for Members…
                </button>
              ) : isRegistered ? (
                isGroup ? (
                  <button disabled className="btn-secondary w-full opacity-85 cursor-not-allowed text-emerald-700 bg-emerald-50 border-emerald-200 flex items-center justify-center gap-2">
                    <CheckCircle size={14} /> Group Registered ✓
                  </button>
                ) : (
                  <div className="space-y-2">
                    <div className="w-full py-1.5 px-3 rounded-lg text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 flex items-center justify-center gap-1.5">
                      <CheckCircle size={13} /> Registered
                    </div>
                    <button
                      type="button"
                      onClick={() => { setWithdrawReason(''); setConfirmAction({ kind: 'withdraw', event: e }); }}
                      disabled={withdrawMut.isPending}
                      className="btn-danger w-full disabled:opacity-50"
                    >
                      {withdrawMut.isPending ? 'Submitting...' : 'Request Withdrawal'}
                    </button>
                  </div>
                )
              ) : isFull ? (
                <button disabled className="btn-secondary w-full opacity-75 cursor-not-allowed">Event Full</button>
              ) : isGroup ? (
                <button
                  type="button"
                  onClick={() => setGroupModalEvent(e)}
                  className="btn-primary w-full flex items-center justify-center gap-2"
                >
                  <Users size={14} /> Register as Group
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmAction({ kind: 'register', event: e })}
                  disabled={registerMut.isPending}
                  className="btn-primary w-full disabled:opacity-50"
                >
                  {registerMut.isPending ? 'Submitting...' : 'Register'}
                </button>
              )}
            </div>
          );
        })}

        {!upcoming.length && (
          <div className="col-span-full card text-center py-12 text-gray-400 flex flex-col items-center gap-3">
            <CalendarX size={40} className="opacity-40" />
            <p className="font-medium">{filter === 'All' ? 'No upcoming events at the moment.' : `No upcoming ${filter} events found.`}</p>
          </div>
        )}
      </div>

      {progressive.hasMore && (
        <div ref={progressive.sentinelRef} className="flex justify-center pt-2">
          <button type="button" onClick={progressive.showMore} className="btn-secondary">
            Load more events ({progressive.remainingCount} remaining)
          </button>
        </div>
      )}

      {groupModalEvent && (
        <GroupRegistrationModal
          isOpen={!!groupModalEvent}
          onClose={() => setGroupModalEvent(null)}
          event={groupModalEvent}
        />
      )}

      {confirmAction?.kind === 'register' && <ConfirmDialog isOpen onClose={() => setConfirmAction(null)}
        onConfirm={() => registerMut.mutate(confirmAction.event.id)} title="Confirm Event Registration"
        message={`Register for "${confirmAction.event.name}"?`} confirmLabel="Register Now" variant="warning" isLoading={registerMut.isPending} />}
      <Modal isOpen={confirmAction?.kind === 'withdraw'} onClose={() => { if (!withdrawMut.isPending) setConfirmAction(null); }}
        title="Request withdrawal" size="sm">
        <div className="space-y-3">
          <p className="text-sm text-gray-600">An administrator will review your withdrawal from {confirmAction?.event.name}.</p>
          <label className="form-label" htmlFor="event-withdraw-reason">Reason (at least 5 characters)</label>
          <textarea id="event-withdraw-reason" className="form-input" rows={4} maxLength={300} value={withdrawReason}
            onChange={e => setWithdrawReason(e.target.value)} />
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setConfirmAction(null)} disabled={withdrawMut.isPending}>Cancel</button>
            <button type="button" className="btn-danger" disabled={withdrawMut.isPending || withdrawReason.trim().length < 5}
              onClick={() => confirmAction && withdrawMut.mutate(confirmAction.event.id)}>Submit request</button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
