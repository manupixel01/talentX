import React, { useState, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Calendar as CalendarIcon, Plus, ChevronLeft, ChevronRight, MapPin, Clock, Edit3, Trash2, Search } from 'lucide-react';
import api from '../lib/api';
import { useAuthStore } from '../store/authStore';
import { LoadingSpinner } from '../components/ui/LoadingSpinner';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { DEPARTMENTS } from '../lib/constants';
import toast from 'react-hot-toast';

const typeStyles: Record<string, { badge: string; label: string }> = {
  arts: { badge: 'badge-purple', label: 'Arts Event' },
  sports: { badge: 'badge-green', label: 'Sports Event' },
  track: { badge: 'badge-amber', label: 'Track & Field' },
  tournament: { badge: 'badge-indigo', label: 'Sports Tournament' },
  deadline: { badge: 'badge-red', label: 'Deadline' },
  general: { badge: 'badge-blue', label: 'General' },
};

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function EventCalendarPage() {
  const { user } = useAuthStore();
  const queryClient = useQueryClient();
  const isAdmin = user?.role === 'admin' || user?.role === 'superadmin' || user?.role === 'owner';

  const [view, setView] = useState<'month' | 'week' | 'agenda'>('month');
  const [cursorDate, setCursorDate] = useState(() => new Date());
  const [department, setDepartment] = useState('');
  const [eventType, setEventType] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [search, setSearch] = useState('');

  // Create/Edit modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [title, setTitle] = useState('');
  const [calType, setCalType] = useState('arts');
  const [calDept, setCalDept] = useState('');
  const [calDate, setCalDate] = useState('');
  const [calEndDate, setCalEndDate] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [venue, setVenue] = useState('');
  const [description, setDescription] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<any>(null);

  const { data: items, isLoading } = useQuery({
    queryKey: ['calendar-events', department, eventType, dateFilter, search],
    queryFn: async () => (await api.get('/calendar', {
      params: {
        department: department || undefined,
        event_type: eventType || undefined,
        date: dateFilter || undefined,
        search: search || undefined,
      }
    })).data as any[],
  });

  const saveMut = useMutation({
    mutationFn: async () => {
      const payload = {
        title,
        event_type: calType,
        department_code: calDept || null,
        event_date: calDate,
        end_date: calEndDate || calDate,
        start_time: startTime || null,
        end_time: endTime || null,
        venue: venue || null,
        description: description || null,
      };
      if (editing) return api.put(`/calendar/${editing.calendar_id}`, payload);
      return api.post('/calendar', payload);
    },
    onSuccess: () => {
      toast.success(editing ? 'Calendar event updated' : 'Calendar event created');
      setModalOpen(false);
      setEditing(null);
      queryClient.invalidateQueries({ queryKey: ['calendar-events'] });
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to save calendar event'),
  });

  const deleteMut = useMutation({
    mutationFn: (id: number) => api.delete(`/calendar/${id}`),
    onSuccess: () => {
      toast.success('Calendar event removed');
      setConfirmDelete(null);
      queryClient.invalidateQueries({ queryKey: ['calendar-events'] });
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to remove event'),
  });

  const openCreate = (presetDate?: string) => {
    setEditing(null);
    setTitle('');
    setCalType('arts');
    setCalDept('');
    setCalDate(presetDate || toIsoDate(new Date()));
    setCalEndDate(presetDate || toIsoDate(new Date()));
    setStartTime('');
    setEndTime('');
    setVenue('');
    setDescription('');
    setModalOpen(true);
  };

  const openEdit = (item: any) => {
    setEditing(item);
    setTitle(item.title);
    setCalType(item.event_type);
    setCalDept(item.department_code || '');
    setCalDate(item.date);
    setCalEndDate(item.end_date || item.date);
    setStartTime(item.start_time || '');
    setEndTime(item.end_time || '');
    setVenue(item.venue || '');
    setDescription(item.description || '');
    setModalOpen(true);
  };

  const eventsByDate = useMemo(() => {
    const map = new Map<string, any[]>();
    for (const item of items || []) {
      const list = map.get(item.date) || [];
      list.push(item);
      map.set(item.date, list);
    }
    return map;
  }, [items]);

  // Month grid
  const monthDays = useMemo(() => {
    const year = cursorDate.getFullYear();
    const month = cursorDate.getMonth();
    const firstDay = new Date(year, month, 1);
    const startOffset = firstDay.getDay();
    const gridStart = new Date(year, month, 1 - startOffset);
    const cells: { date: Date; iso: string; inMonth: boolean }[] = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(gridStart);
      d.setDate(gridStart.getDate() + i);
      cells.push({ date: d, iso: toIsoDate(d), inMonth: d.getMonth() === month });
    }
    return cells;
  }, [cursorDate]);

  // Week days
  const weekDays = useMemo(() => {
    const d = new Date(cursorDate);
    const start = new Date(d);
    start.setDate(d.getDate() - d.getDay());
    return Array.from({ length: 7 }, (_, i) => {
      const cur = new Date(start);
      cur.setDate(start.getDate() + i);
      return { date: cur, iso: toIsoDate(cur) };
    });
  }, [cursorDate]);

  const stepPeriod = (dir: -1 | 1) => {
    const next = new Date(cursorDate);
    if (view === 'month') next.setMonth(next.getMonth() + dir);
    else next.setDate(next.getDate() + dir * 7);
    setCursorDate(next);
  };

  const renderEventPill = (item: any) => {
    const st = typeStyles[item.event_type] || typeStyles.general;
    const isCancelled = item.status === 'cancelled';
    return (
      <div key={item.uid} className={`p-1.5 rounded-md border text-[11px] space-y-0.5 ${isCancelled ? 'bg-red-50/70 border-red-200 opacity-80' : 'bg-gray-50 border-gray-200'}`}>
        <div className="flex items-center justify-between gap-1">
          <div className="flex items-center gap-1 min-w-0">
            <span className={`badge ${st.badge} !text-[10px] !px-1.5 !py-0`}>{st.label}</span>
            {isCancelled && <span className="badge badge-red !text-[10px] !px-1.5 !py-0">Cancelled</span>}
          </div>
          {isAdmin && item.editable && (
            <span className="inline-flex gap-1">
              <button type="button" onClick={() => openEdit(item)} className="text-gray-500 hover:text-indigo-600"><Edit3 size={11} /></button>
              <button type="button" onClick={() => setConfirmDelete(item)} className="text-gray-500 hover:text-red-600"><Trash2 size={11} /></button>
            </span>
          )}
        </div>
        <p className={`font-semibold text-gray-900 truncate ${isCancelled ? 'line-through' : ''}`} title={item.title}>{item.title}</p>
        {(item.start_time || item.venue) && (
          <p className="text-gray-500 truncate">{item.start_time || ''} {item.venue ? `· ${item.venue}` : ''}</p>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-gray-900">Event Calendar</h2>
          <p className="text-sm text-gray-500 mt-0.5">Centralized schedule for Arts events, Sports tournaments, matches, and deadlines.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <div className="inline-flex rounded-lg border border-gray-200 bg-white p-0.5">
            {(['month', 'week', 'agenda'] as const).map(v => (
              <button
                key={v}
                type="button"
                onClick={() => setView(v)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md capitalize ${view === v ? 'bg-indigo-600 text-white' : 'text-gray-600 hover:text-gray-900'}`}
              >
                {v}
              </button>
            ))}
          </div>
          {isAdmin && (
            <button type="button" onClick={() => openCreate()} className="btn-primary btn-sm">
              <Plus size={15} /> Add Calendar Event
            </button>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="card !p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div>
          <label htmlFor="calendar-search" className="block text-xs font-semibold text-gray-600 mb-1">Search</label>
          <div className="relative">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
            <input id="calendar-search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search title or venue..." className="form-input pl-9" />
          </div>
        </div>
        <div>
          <label htmlFor="calendar-type" className="block text-xs font-semibold text-gray-600 mb-1">Activity Type</label>
          <select id="calendar-type" value={eventType} onChange={e => setEventType(e.target.value)} className="form-input">
            <option value="">All Activity Types</option>
            <option value="arts">Arts Events</option>
            <option value="sports">Sports Events</option>
            <option value="track">Track & Field</option>
            <option value="tournament">Sports Tournaments</option>
            <option value="deadline">Registration Deadlines</option>
            <option value="general">General</option>
          </select>
        </div>
        <div>
          <label htmlFor="calendar-dept" className="block text-xs font-semibold text-gray-600 mb-1">Department</label>
          <select id="calendar-dept" value={department} onChange={e => setDepartment(e.target.value)} className="form-input">
            <option value="">All Departments</option>
            {DEPARTMENTS.map(d => <option key={d.code} value={d.code}>{d.code} - {d.name}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="calendar-date" className="block text-xs font-semibold text-gray-600 mb-1">Jump to Date</label>
          <input id="calendar-date" type="date" value={dateFilter} onChange={e => {
            setDateFilter(e.target.value);
            if (e.target.value) setCursorDate(new Date(e.target.value + 'T00:00:00'));
          }} className="form-input" />
        </div>
      </div>

      {view !== 'agenda' && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-white px-3 sm:px-4 py-3 rounded-xl border border-gray-100">
          <button type="button" aria-label="Previous period" onClick={() => stepPeriod(-1)} className="btn-secondary btn-sm"><ChevronLeft size={16} /></button>
          <div className="text-center flex-1 min-w-[140px]">
            <h3 className="font-bold text-sm sm:text-base text-gray-900">
              {cursorDate.toLocaleDateString(undefined, view === 'month' ? { month: 'long', year: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' })}
            </h3>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => setCursorDate(new Date())} className="btn-secondary btn-sm">Today</button>
            <button type="button" aria-label="Next period" onClick={() => stepPeriod(1)} className="btn-secondary btn-sm"><ChevronRight size={16} /></button>
          </div>
        </div>
      )}

      {isLoading ? (
        <LoadingSpinner />
      ) : view === 'month' ? (
        <div className="card !p-2 sm:!p-4 overflow-x-auto">
          <div className="min-w-[680px]">
            <div className="grid grid-cols-7 text-center text-xs font-semibold text-gray-500 pb-2 border-b border-gray-100">
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => <div key={d}>{d}</div>)}
            </div>
            <div className="grid grid-cols-7 gap-1 mt-1">
              {monthDays.map(cell => {
                const dayEvents = eventsByDate.get(cell.iso) || [];
                const isToday = cell.iso === toIsoDate(new Date());
                return (
                  <div
                    key={cell.iso}
                    className={`min-h-[104px] p-1.5 rounded-lg border ${
                      cell.inMonth ? 'bg-white border-gray-100' : 'bg-gray-50/70 border-gray-100 opacity-60'
                    } ${isToday ? 'ring-2 ring-indigo-500' : ''}`}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className={`text-xs font-bold ${isToday ? 'text-indigo-700' : 'text-gray-700'}`}>{cell.date.getDate()}</span>
                      {isAdmin && (
                        <button type="button" onClick={() => openCreate(cell.iso)} className="text-[11px] text-gray-400 hover:text-indigo-600">+</button>
                      )}
                    </div>
                    <div className="space-y-1 max-h-24 overflow-y-auto">
                      {dayEvents.map(renderEventPill)}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : view === 'week' ? (
        <div className="grid grid-cols-1 md:grid-cols-7 gap-3">
          {weekDays.map(day => {
            const dayEvents = eventsByDate.get(day.iso) || [];
            return (
              <div key={day.iso} className="card !p-3 space-y-2">
                <div className="flex items-center justify-between border-b border-gray-100 pb-2">
                  <div>
                    <p className="text-xs font-semibold text-gray-500">{day.date.toLocaleDateString(undefined, { weekday: 'short' })}</p>
                    <p className="text-sm font-bold text-gray-900">{day.date.getDate()} {day.date.toLocaleDateString(undefined, { month: 'short' })}</p>
                  </div>
                  {isAdmin && <button type="button" onClick={() => openCreate(day.iso)} className="text-xs text-indigo-600 font-semibold">+ Add</button>}
                </div>
                {dayEvents.length === 0 ? (
                  <p className="text-xs text-gray-400 py-3">No activities</p>
                ) : (
                  <div className="space-y-2">{dayEvents.map(renderEventPill)}</div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="space-y-3">
          {!items?.length ? (
            <div className="card">
              <EmptyState icon={CalendarIcon} title="No scheduled activities" description="Try clearing filters or adding a calendar event." />
            </div>
          ) : (
            items.map(item => {
              const st = typeStyles[item.event_type] || typeStyles.general;
              const isCancelled = item.status === 'cancelled';
              return (
                <div key={item.uid} className={`card flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${isCancelled ? 'border-red-200 bg-red-50/40 opacity-85' : ''}`}>
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`badge ${st.badge}`}>{st.label}</span>
                      {isCancelled && <span className="badge badge-red">Cancelled</span>}
                      {item.department_code && <span className="badge badge-blue">{item.department_code}</span>}
                      <span className="text-xs font-mono text-gray-500">{item.date}</span>
                    </div>
                    <h3 className={`font-bold text-gray-900 ${isCancelled ? 'line-through' : ''}`}>{item.title}</h3>
                    {item.description && <p className="text-xs text-gray-600">{item.description}</p>}
                    <div className="flex flex-wrap gap-4 text-xs text-gray-500 pt-1">
                      {item.start_time && <span className="inline-flex items-center gap-1"><Clock size={12} /> {item.start_time}{item.end_time ? ` - ${item.end_time}` : ''}</span>}
                      {item.venue && <span className="inline-flex items-center gap-1"><MapPin size={12} /> {item.venue}</span>}
                    </div>
                  </div>
                  {isAdmin && item.editable && (
                    <div className="flex gap-2">
                      <button type="button" onClick={() => openEdit(item)} className="btn-secondary btn-sm"><Edit3 size={14} /> Edit</button>
                      <button type="button" onClick={() => setConfirmDelete(item)} className="btn-danger btn-sm"><Trash2 size={14} /> Delete</button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Create/Edit Modal */}
      <Modal isOpen={modalOpen} onClose={() => setModalOpen(false)} title={editing ? 'Edit Calendar Event' : 'Add Calendar Event'}>
        <form onSubmit={e => { e.preventDefault(); saveMut.mutate(); }} className="space-y-4">
          <div>
            <label className="form-label">Title *</label>
            <input required value={title} onChange={e => setTitle(e.target.value)} className="form-input" placeholder="e.g. Arts Fest Inauguration" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="form-label">Type *</label>
              <select value={calType} onChange={e => setCalType(e.target.value)} className="form-input">
                <option value="arts">Arts Event</option>
                <option value="sports">Sports Event</option>
                <option value="track">Track & Field</option>
                <option value="tournament">Sports Tournament</option>
                <option value="deadline">Registration Deadline</option>
                <option value="general">General</option>
              </select>
            </div>
            <div>
              <label className="form-label">Department (optional)</label>
              <select value={calDept} onChange={e => setCalDept(e.target.value)} className="form-input">
                <option value="">All Departments</option>
                {DEPARTMENTS.map(d => <option key={d.code} value={d.code}>{d.code}</option>)}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="form-label">Start Date *</label>
              <input type="date" required value={calDate} onChange={e => setCalDate(e.target.value)} className="form-input" />
            </div>
            <div>
              <label className="form-label">End Date</label>
              <input type="date" value={calEndDate} onChange={e => setCalEndDate(e.target.value)} className="form-input" />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="form-label">Start Time</label>
              <input type="time" value={startTime} onChange={e => setStartTime(e.target.value)} className="form-input" />
            </div>
            <div>
              <label className="form-label">End Time</label>
              <input type="time" value={endTime} onChange={e => setEndTime(e.target.value)} className="form-input" />
            </div>
            <div>
              <label className="form-label">Venue</label>
              <input value={venue} onChange={e => setVenue(e.target.value)} className="form-input" placeholder="Main Hall" />
            </div>
          </div>
          <div>
            <label className="form-label">Description</label>
            <textarea rows={2} value={description} onChange={e => setDescription(e.target.value)} className="form-input" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={saveMut.isPending} className="btn-primary">{saveMut.isPending ? 'Saving...' : 'Save'}</button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        isOpen={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        onConfirm={() => confirmDelete && deleteMut.mutate(confirmDelete.calendar_id)}
        title="Delete Calendar Event"
        message={`Remove "${confirmDelete?.title}" from the calendar?`}
        confirmLabel="Delete"
        isLoading={deleteMut.isPending}
      />
    </div>
  );
}
