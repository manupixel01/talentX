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

const typeDotStyles: Record<string, string> = {
  arts: 'bg-violet-500',
  sports: 'bg-emerald-500',
  track: 'bg-amber-500',
  tournament: 'bg-indigo-500',
  deadline: 'bg-red-500',
  general: 'bg-blue-500',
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
  const [selectedDate, setSelectedDate] = useState(() => toIsoDate(new Date()));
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
    const next = view === 'month'
      ? new Date(cursorDate.getFullYear(), cursorDate.getMonth() + dir, 1)
      : new Date(cursorDate);
    if (view !== 'month') next.setDate(next.getDate() + dir * 7);
    setCursorDate(next);
    setSelectedDate(toIsoDate(next));
    setDateFilter('');
  };

  const chooseMonth = (value: string) => {
    if (!/^\d{4}-\d{2}$/.test(value)) return;
    const [year, month] = value.split('-').map(Number);
    const next = new Date(year, month - 1, 1);
    setCursorDate(next);
    setSelectedDate(toIsoDate(next));
    setDateFilter('');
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

  const selectedDayEvents = eventsByDate.get(selectedDate) || [];
  const selectedDateLabel = new Date(`${selectedDate}T00:00:00`).toLocaleDateString(undefined, {
    weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
  });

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
            if (e.target.value) {
              const selected = new Date(`${e.target.value}T00:00:00`);
              setCursorDate(selected);
              setSelectedDate(e.target.value);
            }
          }} className="form-input" />
        </div>
      </div>

      {view !== 'agenda' && (
        <div className="grid grid-cols-[40px_minmax(0,1fr)_auto_40px] items-center gap-1.5 bg-white px-2 sm:px-4 py-2.5 sm:py-3 rounded-xl border border-gray-100">
          <button type="button" aria-label="Previous period" onClick={() => stepPeriod(-1)} className="btn-secondary btn-sm !min-h-10 !w-10 !p-0 justify-center">
            <ChevronLeft size={18} />
          </button>
          <div className="text-center min-w-0">
            {view === 'month' ? (
              <>
                <h3 className="hidden sm:block font-bold text-sm sm:text-base text-gray-900">
                  {cursorDate.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
                </h3>
                <label className="sm:hidden block">
                  <span className="sr-only">Select month and year</span>
                  <input
                    type="month"
                    aria-label="Select month and year"
                    value={`${cursorDate.getFullYear()}-${String(cursorDate.getMonth() + 1).padStart(2, '0')}`}
                    onChange={e => chooseMonth(e.target.value)}
                    className="w-full min-w-0 border-0 bg-transparent p-1 text-center text-sm font-bold text-gray-900 focus:ring-2 focus:ring-indigo-500 rounded-md"
                  />
                </label>
              </>
            ) : (
              <h3 className="font-bold text-sm sm:text-base text-gray-900 truncate">
                {cursorDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
              </h3>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              const today = new Date();
              setCursorDate(today);
              setSelectedDate(toIsoDate(today));
              setDateFilter('');
            }}
            className="btn-secondary btn-sm !min-h-10 !px-2.5 sm:!px-3"
          >Today</button>
          <button type="button" aria-label="Next period" onClick={() => stepPeriod(1)} className="btn-secondary btn-sm !min-h-10 !w-10 !p-0 justify-center">
            <ChevronRight size={18} />
          </button>
        </div>
      )}

      {isLoading ? (
        <LoadingSpinner />
      ) : view === 'month' ? (
        <div className="space-y-3 min-w-0">
        <div className="card !min-w-0 !p-2 sm:!p-4">
          <div className="w-full min-w-0">
            <div className="grid grid-cols-7 text-center text-[10px] sm:text-xs font-semibold text-gray-500 pb-2 border-b border-gray-100">
              {[
                ['S', 'Sunday'], ['M', 'Monday'], ['T', 'Tuesday'], ['W', 'Wednesday'],
                ['T', 'Thursday'], ['F', 'Friday'], ['S', 'Saturday'],
              ].map(([label, full]) => <div key={full} aria-label={full} title={full}>{label}</div>)}
            </div>
            <div className="grid grid-cols-7 gap-0.5 sm:gap-1 mt-1">
              {monthDays.map(cell => {
                const dayEvents = eventsByDate.get(cell.iso) || [];
                const isToday = cell.iso === toIsoDate(new Date());
                const isSelected = cell.iso === selectedDate;
                return (
                  <div
                    key={cell.iso}
                    className={`relative h-[66px] sm:h-[96px] lg:h-[112px] min-w-0 overflow-hidden p-0.5 sm:p-1.5 rounded-md sm:rounded-lg border ${
                      cell.inMonth ? 'bg-white border-gray-100' : 'bg-gray-50/70 border-gray-100 opacity-60'
                    } ${isToday ? 'ring-2 ring-indigo-500 ring-inset' : ''} ${isSelected ? 'bg-indigo-50/70 border-indigo-300' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-0.5">
                      <button
                        type="button"
                        aria-label={`${cell.date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}${dayEvents.length ? `, ${dayEvents.length} event${dayEvents.length === 1 ? '' : 's'}` : ''}`}
                        aria-pressed={isSelected}
                        onClick={() => setSelectedDate(cell.iso)}
                        className={`flex min-h-9 min-w-0 flex-1 items-center justify-center sm:justify-start sm:px-1 rounded-md text-xs sm:text-sm font-bold focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                          isToday ? 'text-indigo-700' : 'text-gray-700'
                        } ${isSelected ? 'bg-indigo-100 text-indigo-800' : 'hover:bg-gray-100'}`}
                      >
                        <span>{cell.date.getDate()}</span>
                        {dayEvents.length > 0 && (
                          <span className="ml-1 hidden sm:inline-flex rounded-full bg-indigo-100 px-1.5 text-[10px] leading-4 text-indigo-800" aria-hidden="true">
                            {dayEvents.length}
                          </span>
                        )}
                      </button>
                      {isAdmin && (
                        <button type="button" aria-label={`Add event on ${cell.iso}`} onClick={() => openCreate(cell.iso)} className="hidden lg:inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-gray-400 hover:bg-indigo-50 hover:text-indigo-600">+</button>
                      )}
                    </div>
                    {dayEvents.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedDate(cell.iso)}
                        className="mt-0.5 flex min-h-5 max-w-full items-center gap-0.5 overflow-hidden rounded px-0.5 text-[9px] font-semibold leading-4 text-indigo-800 hover:bg-indigo-50 sm:hidden"
                        aria-label={`View ${dayEvents.length} event${dayEvents.length === 1 ? '' : 's'} on ${cell.iso}`}
                      >
                        {dayEvents.slice(0, 3).map((item: any) => (
                          <span key={item.uid} className={`h-1.5 w-1.5 shrink-0 rounded-full ${typeDotStyles[item.event_type] || typeDotStyles.general}`} />
                        ))}
                        <span className="truncate">{dayEvents.length} event{dayEvents.length === 1 ? '' : 's'}</span>
                      </button>
                    )}
                    <div className="hidden sm:block lg:hidden mt-0.5 space-y-0.5 overflow-hidden">
                      {dayEvents.slice(0, 2).map((item: any) => (
                        <button key={item.uid} type="button" onClick={() => setSelectedDate(cell.iso)} className="block w-full truncate rounded bg-indigo-50 px-1 py-0.5 text-left text-[10px] font-medium leading-4 text-indigo-900">
                          {item.start_time ? `${item.start_time} · ` : ''}{item.title}
                        </button>
                      ))}
                      {dayEvents.length > 2 && <button type="button" onClick={() => setSelectedDate(cell.iso)} className="text-[10px] font-semibold text-indigo-700">+{dayEvents.length - 2} more</button>}
                    </div>
                    <div className="hidden lg:block mt-1 max-h-[72px] space-y-1 overflow-y-auto">
                      {dayEvents.map(renderEventPill)}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
        <section className="card !p-4 sm:!p-5 space-y-3 lg:hidden" aria-labelledby="selected-calendar-day">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 id="selected-calendar-day" className="font-bold text-gray-900">{selectedDateLabel}</h3>
              <p className="text-xs text-gray-500 mt-0.5">
                {selectedDayEvents.length === 0 ? 'No events scheduled' : `${selectedDayEvents.length} event${selectedDayEvents.length === 1 ? '' : 's'}`}
              </p>
            </div>
            {isAdmin && (
              <button type="button" onClick={() => openCreate(selectedDate)} className="btn-primary btn-sm shrink-0">
                <Plus size={15} /> Add Event
              </button>
            )}
          </div>
          {selectedDayEvents.length === 0 ? (
            <p className="rounded-lg border border-dashed border-gray-200 px-3 py-4 text-center text-sm text-gray-500">
              Choose another date or add an event to this day.
            </p>
          ) : (
            <div className="space-y-2">
              {selectedDayEvents.map((item: any) => {
                const st = typeStyles[item.event_type] || typeStyles.general;
                const isCancelled = item.status === 'cancelled';
                return (
                  <article key={item.uid} className={`min-w-0 rounded-xl border p-3 ${isCancelled ? 'border-red-200 bg-red-50/60' : 'border-gray-200 bg-white'}`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`badge ${st.badge}`}>{st.label}</span>
                          {item.department_code && <span className="badge badge-blue">{item.department_code}</span>}
                          {isCancelled && <span className="badge badge-red">Cancelled</span>}
                        </div>
                        <h4 className={`break-words font-semibold text-gray-900 ${isCancelled ? 'line-through' : ''}`}>{item.title}</h4>
                        {(item.start_time || item.venue) && (
                          <div className="flex flex-col gap-1 text-xs text-gray-600 sm:flex-row sm:flex-wrap sm:gap-x-4">
                            {item.start_time && <span className="inline-flex items-center gap-1"><Clock size={13} className="shrink-0" />{item.start_time}{item.end_time ? ` – ${item.end_time}` : ''}</span>}
                            {item.venue && <span className="inline-flex min-w-0 items-center gap-1 break-words"><MapPin size={13} className="shrink-0" /><span className="break-words">{item.venue}</span></span>}
                          </div>
                        )}
                        {item.description && <p className="break-words whitespace-pre-wrap text-sm text-gray-600">{item.description}</p>}
                      </div>
                      {isAdmin && item.editable && (
                        <div className="flex shrink-0 gap-1">
                          <button type="button" onClick={() => openEdit(item)} aria-label={`Edit ${item.title}`} className="btn-secondary btn-sm !h-10 !w-10 !p-0"><Edit3 size={15} /></button>
                          <button type="button" onClick={() => setConfirmDelete(item)} aria-label={`Delete ${item.title}`} className="btn-danger btn-sm !h-10 !w-10 !p-0"><Trash2 size={15} /></button>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
        </div>
      ) : view === 'week' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3 min-w-0">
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
                <div key={item.uid} className={`card min-w-0 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${isCancelled ? 'border-red-200 bg-red-50/40 opacity-85' : ''}`}>
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`badge ${st.badge}`}>{st.label}</span>
                      {isCancelled && <span className="badge badge-red">Cancelled</span>}
                      {item.department_code && <span className="badge badge-blue">{item.department_code}</span>}
                      <span className="text-xs font-mono text-gray-500">{item.date}</span>
                    </div>
                    <h3 className={`break-words font-bold text-gray-900 ${isCancelled ? 'line-through' : ''}`}>{item.title}</h3>
                    {item.description && <p className="break-words whitespace-pre-wrap text-xs text-gray-600">{item.description}</p>}
                    <div className="flex flex-wrap gap-4 text-xs text-gray-500 pt-1">
                      {item.start_time && <span className="inline-flex items-center gap-1"><Clock size={12} /> {item.start_time}{item.end_time ? ` - ${item.end_time}` : ''}</span>}
                      {item.venue && <span className="inline-flex min-w-0 items-center gap-1 break-words"><MapPin size={12} className="shrink-0" /> <span className="break-words">{item.venue}</span></span>}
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
