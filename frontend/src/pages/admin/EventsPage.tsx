import React, { useCallback, useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { SearchInput } from '../../components/ui/SearchInput';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';
import { StatusBadge } from '../../components/ui/StatusBadge';
import api from '../../lib/api';
import { Category, Event } from '../../types';
import { DEPARTMENTS, SEMESTERS } from '../../lib/constants';
import { formatDateTime } from '../../lib/utils';
import { MapPin, Users, Plus, X, Trash2, Download, FileText as PdfIcon, FileSpreadsheet } from 'lucide-react';
import toast from 'react-hot-toast';
import { exportToExcel } from '../../lib/exportUtils';
import { downloadEventRostersPDF } from '../../lib/eventExport';
import { FilterPanel, FilterConfig } from '../../components/ui/FilterPanel';
import { ExportMenu } from '../../components/ui/ExportMenu';
import { useDialogA11y } from '../../hooks/useDialogA11y';
import { useProgressiveList } from '../../hooks/useProgressiveList';

interface EventForm {
  name: string; category_id: string; date: string; time: string; venue: string;
  max_participants: string; group_size: string;
  allowed_semesters: number[]; allowed_departments: string[];
  first_place_points: string; second_place_points: string; third_place_points: string; participation_points: string;
}

const defaultForm: EventForm = { name: '', category_id: '', date: '', time: '', venue: '', max_participants: '50', group_size: '1', allowed_semesters: [], allowed_departments: [], first_place_points: '5', second_place_points: '3', third_place_points: '1', participation_points: '0' };

function EventModal({ onClose, existing }: { onClose: () => void; existing?: Event }) {
  const queryClient = useQueryClient();
  const [eventType, setEventType] = useState('Arts');
  const [gender, setGender] = useState('Boys');
  const [customize, setCustomize] = useState(false);
  const [girls, setGirls] = useState({ date: '', time: '', venue: '', max_participants: '50',
    first_place_points: '5', second_place_points: '3', third_place_points: '1', participation_points: '0' });
  const [form, setForm] = useState<EventForm>(existing ? {
    name: existing.name, category_id: String(existing.category_id), date: existing.date || '',
    time: existing.time || '', venue: existing.venue || '', max_participants: String(existing.max_participants),
    group_size: String(existing.group_size || 1), 
    allowed_semesters: existing.allowed_semesters || [],
    allowed_departments: existing.allowed_departments || [],
    first_place_points: String(existing.first_place_points),
    second_place_points: String(existing.second_place_points), third_place_points: String(existing.third_place_points),
    participation_points: String(existing.participation_points),
  } : defaultForm);

  const { data: categories } = useQuery({ queryKey: ['categories'], queryFn: async () => (await api.get('/categories')).data as Category[] });
  const selectedCategory = categories?.find(category => String(category.id) === form.category_id);
  const badmintonEntrySize = selectedCategory?.name.startsWith('Badminton ')
    ? (selectedCategory.name.endsWith(' Doubles') ? 2 : selectedCategory.name.endsWith(' Singles') ? 1 : null)
    : null;
  useDialogA11y(true, onClose);

  const f = (key: keyof EventForm) => ({ value: form[key] as string, onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [key]: e.target.value }) });

  const mut = useMutation({
    mutationFn: async () => {
      const payload = { ...form, category_id: Number(form.category_id), max_participants: Number(form.max_participants), group_size: Number(form.group_size), first_place_points: Number(form.first_place_points), second_place_points: Number(form.second_place_points), third_place_points: Number(form.third_place_points), participation_points: Number(form.participation_points) };
      if (existing) { await api.put(`/events/${existing.id}`, payload); return; }
      const overrides = customize && gender === 'Both' ? { Girls: {
        ...girls, max_participants: Number(girls.max_participants), first_place_points: Number(girls.first_place_points),
        second_place_points: Number(girls.second_place_points), third_place_points: Number(girls.third_place_points),
        participation_points: Number(girls.participation_points),
      } } : undefined;
      await api.post('/events/divisions', { ...payload, event_type: eventType, gender, division_overrides: overrides });
    },
    onSuccess: () => {
      toast.success(existing ? 'Event updated!' : gender === 'Both' ? 'Both events created!' : 'Event created!');
      queryClient.invalidateQueries({ queryKey: ['events'] });
      onClose();
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed')
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2.5 sm:p-4 animate-fade-in" role="dialog" aria-modal="true" aria-label={existing ? 'Edit Event' : 'Create Event'} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[90dvh] flex flex-col animate-modal-in overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3.5 sm:px-6 sm:py-5 border-b shrink-0">
          <h2 className="text-lg sm:text-xl font-bold">{existing ? 'Edit Event' : 'Create Event'}</h2>
          <button type="button" aria-label="Close modal" onClick={onClose} className="p-2 hover:bg-gray-100 rounded-lg"><X size={20} /></button>
        </div>
        <div className="p-4 sm:p-6 mobile-modal-scroll flex-1 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2"><label className="form-label">Event Name *</label><input className="form-input" {...f('name')} placeholder="e.g. 100m Sprint Boys" /></div>
          {!existing && <>
            <div><label htmlFor="event-type" className="form-label">Event Type *</label>
              <select id="event-type" className="form-input" value={eventType} onChange={e => setEventType(e.target.value)}>
                {['Arts', 'Sports', 'Track & Field'].map(type => <option key={type}>{type}</option>)}
              </select>
            </div>
            <div><label htmlFor="event-gender" className="form-label">Gender *</label>
              <select id="event-gender" className="form-input" value={gender} onChange={e => setGender(e.target.value)}>
                {['Boys', 'Girls', 'Both'].map(value => <option key={value}>{value}</option>)}
              </select>
              {gender === 'Both' && <p className="text-xs text-gray-500 mt-1">Creates a separate event for each division.</p>}
            </div>
          </>}
          {existing && <div><label className="form-label">Category *</label>
            <select className="form-input" value={form.category_id} onChange={e => {
              const nextCategory = categories?.find(category => String(category.id) === e.target.value);
              const isBadminton = nextCategory?.name.startsWith('Badminton ');
              const entrySize = isBadminton
                ? (nextCategory!.name.endsWith(' Doubles') ? 2 : nextCategory!.name.endsWith(' Singles') ? 1 : null)
                : null;
              setForm(current => ({ ...current, category_id: e.target.value, ...(entrySize ? { group_size: String(entrySize) } : {}) }));
            }}>
              <option value="">-- Select --</option>
              {categories?.filter(c => c.name !== 'Track & Field' || existing?.category_id === c.id).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>}
          <div><label className="form-label">Group Size</label>
            <input type="number" min={1} max={20} className="form-input" {...f('group_size')} disabled={badmintonEntrySize !== null} />
            <p className="text-xs text-gray-500 mt-1">
              {badmintonEntrySize ? `This category requires ${badmintonEntrySize} player${badmintonEntrySize === 1 ? '' : 's'} per entry.` : selectedCategory?.name.startsWith('Track & Field') ? 'Each Track & Field event is saved under its Boys or Girls division category.' : 'Set to 1 for individual events, 2+ for group events.'}
            </p>
          </div>
          <div><label className="form-label">Date</label><input type="date" className="form-input" {...f('date')} /></div>
          <div><label className="form-label">Time</label><input type="time" className="form-input" {...f('time')} /></div>
          <div className="sm:col-span-2"><label className="form-label">Venue</label><input className="form-input" {...f('venue')} placeholder="e.g. Main Ground" /></div>
          <div><label className="form-label">Max Participants</label><input type="number" min={1} className="form-input" {...f('max_participants')} /></div>
          
          <div className="sm:col-span-2">
            <label className="form-label">Allowed Semesters (Leave empty to allow all)</label>
            <div className="flex gap-4 flex-wrap mt-2">
              {[1, 2, 3, 4, 5, 6].map(sem => (
                <label key={sem} className="flex items-center gap-2 text-sm font-medium">
                  <input
                    type="checkbox"
                    checked={form.allowed_semesters.includes(sem)}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setForm(f => ({ ...f, allowed_semesters: [...f.allowed_semesters, sem] }));
                      } else {
                        setForm(f => ({ ...f, allowed_semesters: f.allowed_semesters.filter(s => s !== sem) }));
                      }
                    }}
                    className="rounded text-emerald-600 focus:ring-emerald-500"
                  />
                  Sem {sem}
                </label>
              ))}
            </div>
          </div>
          <div className="sm:col-span-2">
            <label className="form-label">Allowed Departments (Leave empty for all)</label>
            <div className="flex gap-4 flex-wrap mt-2">
              {DEPARTMENTS.map(dept => (
                <label key={dept.code} className="flex items-center gap-2 text-sm font-medium">
                  <input
                    type="checkbox"
                    checked={form.allowed_departments.includes(dept.code)}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setForm(f => ({ ...f, allowed_departments: [...f.allowed_departments, dept.code] }));
                      } else {
                        setForm(f => ({ ...f, allowed_departments: f.allowed_departments.filter(d => d !== dept.code) }));
                      }
                    }}
                    className="rounded text-emerald-600 focus:ring-emerald-500"
                  />
                  {dept.code}
                </label>
              ))}
            </div>
          </div>
          <div className="sm:col-span-2 border-t pt-4">
            <p className="font-medium text-sm text-gray-700 mb-3">Points Configuration</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div><label className="form-label">1st Place</label><input type="number" min={0} className="form-input" {...f('first_place_points')} /></div>
              <div><label className="form-label">2nd Place</label><input type="number" min={0} className="form-input" {...f('second_place_points')} /></div>
              <div><label className="form-label">3rd Place</label><input type="number" min={0} className="form-input" {...f('third_place_points')} /></div>
              <div><label className="form-label">Participation</label><input type="number" min={0} className="form-input" {...f('participation_points')} /></div>
            </div>
          </div>
          {!existing && gender === 'Both' && <div className="sm:col-span-2 border-t pt-4 space-y-3">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={customize} onChange={e => {
                setCustomize(e.target.checked);
                if (e.target.checked) setGirls({ date: form.date, time: form.time, venue: form.venue,
                  max_participants: form.max_participants, first_place_points: form.first_place_points,
                  second_place_points: form.second_place_points, third_place_points: form.third_place_points,
                  participation_points: form.participation_points });
              }} /> Customize Girls configuration
            </label>
            {customize && <>
              <p className="text-sm text-gray-500">The configuration above applies to Boys. Set the Girls values below.</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {([['date', 'Date', 'date'], ['time', 'Time', 'time'], ['venue', 'Venue', 'text'],
                  ['max_participants', 'Max Participants', 'number'], ['first_place_points', '1st Place', 'number'],
                  ['second_place_points', '2nd Place', 'number'], ['third_place_points', '3rd Place', 'number'],
                  ['participation_points', 'Participation', 'number']] as const).map(([key, label, type]) =>
                  <label key={key} className="form-label">{label}<input className="form-input" type={type}
                    min={key === 'max_participants' ? 1 : 0} value={girls[key]}
                    onChange={e => setGirls(current => ({ ...current, [key]: e.target.value }))} /></label>)}
              </div>
            </>}
          </div>}
        </div>
        <div className="flex gap-3 p-6 border-t">
          <button onClick={onClose} className="flex-1 btn-secondary">Cancel</button>
          <button onClick={() => mut.mutate()} disabled={!form.name.trim() || (existing && !form.category_id) || mut.isPending} className="flex-1 btn-primary">{mut.isPending ? 'Saving...' : existing ? 'Save Changes' : 'Create Event'}</button>
        </div>
      </div>
    </div>
  );
}

const EventCard = React.memo(function EventCard({
  event: e,
  selected,
  onToggleSelect,
  onOpen,
}: {
  event: Event;
  selected: boolean;
  onToggleSelect: (id: number) => void;
  onOpen: (id: number) => void;
}) {
  return (
    <div
      className={`card relative flex flex-col transition-shadow duration-150 ${selected ? 'ring-2 ring-emerald-500 bg-emerald-50/20' : ''}`}
      style={{ borderLeftWidth: 4, borderLeftColor: e.category_color || '#CBD5E1' }}
    >
      <div className="absolute top-4 right-4 z-10">
        <input
          type="checkbox"
          className="w-5 h-5 rounded border-gray-300 text-emerald-600 focus:ring-emerald-500"
          checked={selected}
          onChange={() => onToggleSelect(e.id)}
        />
      </div>
      <div className="flex justify-between items-start mb-2 pr-8">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">{e.category_name}</span>
          {(e.group_size || 1) > 1 && (
            <span className="inline-flex items-center gap-1 text-xs bg-violet-100 text-violet-700 font-semibold px-2 py-0.5 rounded-full">
              <Users size={11} /> Group of {e.group_size}
            </span>
          )}
        </div>
        <StatusBadge status={e.status} />
      </div>
      <h3 className="text-lg font-bold mb-2">{e.name}</h3>
      <div className="space-y-2 mb-6 flex-1">
        {e.allowed_departments?.length ? <div className="text-xs text-gray-500">Eligible departments: {e.allowed_departments.join(', ')}</div> : null}
        <div className="flex items-center gap-2 text-sm text-gray-600"><MapPin size={14} />{e.venue || 'TBA'}</div>
        <div className="flex items-center gap-2 text-sm text-gray-600"><Users size={14} />{e.participant_count || 0} / {e.max_participants} Participants</div>
        <div className="text-sm text-gray-600 font-medium">{e.date ? formatDateTime(e.date + 'T' + (e.time || '00:00')) : 'Date TBD'}</div>
      </div>
      <div className="flex gap-2 mt-auto">
        <button onClick={() => onOpen(e.id)} className="flex-1 btn-secondary">View Details</button>
      </div>
    </div>
  );
});

export function EventsPage() {
  const [search, setSearch] = useState('');
  const [activeFilters, setActiveFilters] = useState<Record<string, string>>({});
  const [showCreate, setShowCreate] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const { data: categories } = useQuery({ queryKey: ['categories'], queryFn: async () => (await api.get('/categories')).data as Category[] });

  const filterConfig: FilterConfig[] = useMemo(() => [
    { key: 'category_id', label: 'Category', options: categories?.map(c => ({ label: c.name, value: c.id.toString() })) || [] },
    { key: 'status', label: 'Status', options: [
      { label: 'Upcoming', value: 'upcoming' }, { label: 'Ongoing', value: 'ongoing' }, 
      { label: 'Completed', value: 'completed' }, { label: 'Cancelled', value: 'cancelled' }
    ]},
    { key: 'type', label: 'Type', options: [
      { label: 'Individual', value: 'individual' }, { label: 'Group', value: 'group' }
    ]},
    { key: 'department', label: 'Department Eligibility', options: DEPARTMENTS.map(d => ({ label: d.name, value: d.code })) },
    { key: 'semester', label: 'Semester Eligibility', options: SEMESTERS.map(s => ({ label: `Semester ${s}`, value: s.toString() })) }
  ], [categories]);

  const queryParams = useMemo(() => ({ search, ...activeFilters }), [search, activeFilters]);

  const { data: events, isLoading, isError, refetch } = useQuery({
    queryKey: ['events', queryParams],
    queryFn: async () => (await api.get('/events', { params: queryParams })).data
  });

  const filtered: Event[] = useMemo(() => (Array.isArray(events) ? events : []), [events]);
  const progressive = useProgressiveList(filtered, 24, 24);

  const bulkDeleteMut = useMutation({
    mutationFn: (ids: number[]) => api.post('/events/bulk-delete', { eventIds: ids }),
    onSuccess: (res) => {
      toast.success(`Deleted ${res.data.count} events`);
      setSelectedIds(new Set());
      queryClient.invalidateQueries({ queryKey: ['events'] });
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to delete events')
  });

  const toggleSelect = useCallback((id: number) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const openEvent = useCallback((id: number) => {
    navigate(id.toString());
  }, [navigate]);

  if (isLoading) return <LoadingSpinner />;
  if (isError) return (
    <div className="card text-center py-8 space-y-3">
      <p className="text-red-600 font-medium">Failed to load events. Please try again.</p>
      <button onClick={() => refetch()} className="btn-secondary btn-sm">Retry</button>
    </div>
  );

  const toggleSelectAll = () => {
    const pageIds = filtered.map((e: Event) => e.id);
    const allSelected = pageIds.length > 0 && pageIds.every((id: number) => selectedIds.has(id));
    const newSelected = new Set(selectedIds);
    if (allSelected) pageIds.forEach((id: number) => newSelected.delete(id));
    else pageIds.forEach((id: number) => newSelected.add(id));
    setSelectedIds(newSelected);
  };

  const handleBulkDelete = () => {
    if (selectedIds.size === 0) return;
    if (window.confirm(`Are you sure you want to delete the ${selectedIds.size} selected events? This action may affect registrations, participants, scores, and results.`)) {
      bulkDeleteMut.mutate(Array.from(selectedIds));
    }
  };

  const exportColumns = [
    { header: 'ID', key: 'id' },
    { header: 'Event Name', key: 'name' },
    { header: 'Category', key: 'category_name' },
    { header: 'Date', key: 'date' },
    { header: 'Time', key: 'time' },
    { header: 'Venue', key: 'venue' },
    { header: 'Status', key: 'status' },
    { header: 'Participants', key: 'participant_count' },
  ];

  const getFilterSubtitle = () => {
    const parts = [];
    if (search) parts.push(`Search: ${search}`);
    if (activeFilters.category_id) {
      const cat = categories?.find(c => c.id.toString() === activeFilters.category_id);
      if (cat) parts.push(`Cat: ${cat.name}`);
    }
    if (activeFilters.status) parts.push(`Status: ${activeFilters.status}`);
    if (activeFilters.type) parts.push(`Type: ${activeFilters.type}`);
    if (activeFilters.department) parts.push(`Dept: ${activeFilters.department}`);
    if (activeFilters.semester) parts.push(`Sem: ${activeFilters.semester}`);
    return parts.join(' | ') || 'All Events';
  };

  const handleExportPdf = async (targetEvents: Event[], filename: string, title: string) => {
    if (isExportingPdf) return;
    setIsExportingPdf(true);
    try {
      await downloadEventRostersPDF(targetEvents, {
        filename,
        title,
        filters: getFilterSubtitle(),
      });
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to fetch event participants for PDF export');
    } finally {
      setIsExportingPdf(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <h2 className="text-2xl font-bold">Events</h2>
        <div className="flex flex-wrap gap-2">
          <ExportMenu
            onExportExcel={() => exportToExcel(filtered, exportColumns, 'Filtered_Events')}
            onExportPDF={() => handleExportPdf(filtered, 'Filtered_Events', 'Event Participant Roster Report')}
            pdfDisabled={isExportingPdf}
            pdfLabel={isExportingPdf ? 'Exporting PDF...' : 'Export PDF'}
          />
          <button onClick={() => setShowCreate(true)} className="btn-primary flex items-center gap-2"><Plus size={16} /> Create Event</button>
        </div>
      </div>

      <FilterPanel 
        search={search}
        onSearchChange={setSearch}
        filters={filterConfig}
        activeFilters={activeFilters}
        onFilterChange={(k, v) => setActiveFilters(prev => ({...prev, [k]: v}))}
        onClearFilters={() => { setActiveFilters({}); setSearch(''); }}
        totalResults={filtered.length}
        searchPlaceholder="Search event name, venue..."
      />

      <div className="card !p-0">
        <div className="p-4 border-b flex flex-col sm:flex-row gap-4 justify-between items-center bg-gray-50/50">
          {selectedIds.size > 0 ? (
            <div className="flex flex-wrap items-center gap-2 bg-emerald-50 text-emerald-700 px-3 py-1.5 rounded-lg border border-emerald-100 w-full sm:w-auto">
              <span className="font-semibold text-sm">{selectedIds.size} selected</span>
              <button
                onClick={() => exportToExcel(filtered?.filter((e: Event) => selectedIds.has(e.id)) || [], exportColumns, 'Selected_Events')}
                className="btn-secondary flex items-center gap-1.5 py-1 px-2 text-xs bg-white text-gray-700 border-gray-200"
              >
                <FileSpreadsheet size={12} /> Excel
              </button>
              <button
                type="button"
                disabled={isExportingPdf}
                onClick={() => handleExportPdf(filtered?.filter((e: Event) => selectedIds.has(e.id)) || [], 'Selected_Events', 'Selected Events Participant Roster')}
                className="btn-secondary flex items-center gap-1.5 py-1 px-2 text-xs bg-white text-gray-700 border-gray-200 disabled:opacity-50"
              >
                <PdfIcon size={12} /> {isExportingPdf ? 'Exporting...' : 'PDF'}
              </button>
              <button
                onClick={handleBulkDelete}
                disabled={bulkDeleteMut.isPending}
                className="btn-danger flex items-center gap-1.5 py-1 px-2 text-xs"
              >
                {bulkDeleteMut.isPending ? 'Deleting...' : <><Trash2 size={12} /> Delete</>}
              </button>
            </div>
          ) : (
            <div className="text-sm text-gray-500">Select events to perform bulk actions</div>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 mb-2">
        <input
          type="checkbox"
          id="selectAll"
          className="rounded border-gray-300 text-emerald-600 focus:ring-emerald-500"
          checked={filtered?.length > 0 && filtered.every((e: Event) => selectedIds.has(e.id))}
          onChange={toggleSelectAll}
        />
        <label htmlFor="selectAll" className="text-sm font-medium text-gray-700 cursor-pointer">
          Select All {filtered?.length > 0 ? `(${filtered.length})` : ''}
        </label>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {progressive.visibleItems.map((e: Event) => (
          <EventCard
            key={e.id}
            event={e}
            selected={selectedIds.has(e.id)}
            onToggleSelect={toggleSelect}
            onOpen={openEvent}
          />
        ))}
        {!filtered.length && <div className="col-span-full card text-center py-12 text-gray-500">No events found.</div>}
      </div>

      {progressive.hasMore && (
        <div ref={progressive.sentinelRef} className="flex justify-center pt-2">
          <button type="button" onClick={progressive.showMore} className="btn-secondary">
            Load more events ({progressive.remainingCount} remaining)
          </button>
        </div>
      )}

      {showCreate && <EventModal onClose={() => setShowCreate(false)} />}
    </div>
  );
}
