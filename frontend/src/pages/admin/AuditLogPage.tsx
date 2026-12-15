import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search, Shield } from 'lucide-react';
import api from '../../lib/api';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';
import { Pagination } from '../../components/ui/Pagination';
import { AuditLog } from '../../types';
import { formatDateTime } from '../../lib/utils';
import { ExportMenu } from '../../components/ui/ExportMenu';
import { exportToExcel, exportToPDF } from '../../lib/exportUtils';
import toast from 'react-hot-toast';

interface AuditResponse {
  logs: AuditLog[];
  total: number;
  page: number;
  limit: number;
  actions?: string[];
  entityTypes?: string[];
  actorRoles?: string[];
}

export function AuditLogPage() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('');
  const [entityType, setEntityType] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [actorRole, setActorRole] = useState('');
  const [actorId, setActorId] = useState('');
  const [eventId, setEventId] = useState('');

  const filters = {
    search: search || undefined,
    action: action || undefined,
    entity_type: entityType || undefined,
    date_from: dateFrom || undefined,
    date_to: dateTo || undefined,
    role: actorRole || undefined,
    user_id: actorId || undefined,
    event_id: eventId || undefined,
  };

  const { data, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ['audit', page, filters],
    queryFn: async () => (await api.get('/audit', {
      params: { ...filters, page, limit: 25 }
    })).data as AuditResponse
  });

  const fetchAllFiltered = async () => {
    const all: AuditLog[] = [];
    let nextPage = 1;
    while (true) {
      const response = await api.get('/audit', { params: { ...filters, page: nextPage, limit: 100 } });
      const pageRows = Array.isArray(response.data?.logs) ? response.data.logs as AuditLog[] : [];
      all.push(...pageRows);
      if (all.length >= Number(response.data?.total || 0) || pageRows.length === 0) return all;
      nextPage += 1;
    }
  };
  const exportColumns = [
    { header: 'Timestamp', key: 'created_at' }, { header: 'User', key: 'username' },
    { header: 'Role', key: 'actor_role' }, { header: 'Action', key: 'action' },
    { header: 'Event ID', key: 'event_id' }, { header: 'Record', key: 'entity_type' },
    { header: 'Record ID', key: 'entity_id' }, { header: 'Details', key: 'details' },
    { header: 'Correction Reason', key: 'correction_reason' },
  ];

  if (isLoading) return <LoadingSpinner />;

  if (isError) return (
    <div className="space-y-4">
      <h2 className="text-2xl font-bold">Activity & Audit Logs</h2>
      <div className="card">
        <p className="text-red-600">Unable to load audit logs. Please check your connection and permissions.</p>
        <button type="button" className="btn-primary mt-3" onClick={() => refetch()}>Try again</button>
      </div>
    </div>
  );

  const logs = Array.isArray(data?.logs) ? data.logs : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold flex items-center gap-2">
            Activity & Audit Logs
            <span className="badge badge-indigo inline-flex items-center gap-1"><Shield size={11} /> Immutable</span>
          </h2>
          <p className="text-sm text-gray-500 mt-1">Read-only trail of administrative, team, tournament, score, and certificate actions.</p>
        </div>
        <button type="button" className="btn-secondary" onClick={() => refetch()} disabled={isFetching}>
          {isFetching ? 'Refreshing...' : 'Refresh'}
        </button>
        <ExportMenu
          onExportExcel={async () => { try { await exportToExcel(await fetchAllFiltered(), exportColumns, 'TalentX_Audit_History'); } catch { toast.error('Failed to export audit history'); } }}
          onExportPDF={async () => { try { await exportToPDF(await fetchAllFiltered(), exportColumns, 'TalentX_Audit_History', 'TalentX Activity & Audit History'); } catch { toast.error('Failed to export audit history'); } }}
        />
      </div>

      <div className="card !p-4 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="lg:col-span-2">
          <label htmlFor="audit-search" className="block text-xs font-semibold text-gray-600 mb-1">Search Logs</label>
          <div className="relative">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
            <input id="audit-search" value={search} onChange={e => { setPage(1); setSearch(e.target.value); }} placeholder="Search user, details, record ID..." className="form-input pl-9" />
          </div>
        </div>
        <div>
          <label htmlFor="audit-action" className="block text-xs font-semibold text-gray-600 mb-1">Action</label>
          <select id="audit-action" value={action} onChange={e => { setPage(1); setAction(e.target.value); }} className="form-input">
            <option value="">All Actions</option>
            {(data?.actions || []).map(a => <option key={a} value={a}>{a}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="audit-role" className="block text-xs font-semibold text-gray-600 mb-1">Actor Role</label>
          <select id="audit-role" value={actorRole} onChange={e => { setPage(1); setActorRole(e.target.value); }} className="form-input">
            <option value="">All Roles</option>
            {(data?.actorRoles || []).map(role => <option key={role} value={role}>{role}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="audit-user-id" className="block text-xs font-semibold text-gray-600 mb-1">Actor User ID</label>
          <input id="audit-user-id" inputMode="numeric" value={actorId} onChange={e => { setPage(1); setActorId(e.target.value.replace(/\D/g, '')); }} className="form-input" placeholder="Any user" />
        </div>
        <div>
          <label htmlFor="audit-event-id" className="block text-xs font-semibold text-gray-600 mb-1">Event ID</label>
          <input id="audit-event-id" inputMode="numeric" value={eventId} onChange={e => { setPage(1); setEventId(e.target.value.replace(/\D/g, '')); }} className="form-input" placeholder="Any event" />
        </div>
        <div>
          <label htmlFor="audit-entity" className="block text-xs font-semibold text-gray-600 mb-1">Entity Type</label>
          <select id="audit-entity" value={entityType} onChange={e => { setPage(1); setEntityType(e.target.value); }} className="form-input">
            <option value="">All Entities</option>
            {(data?.entityTypes || []).map(et => <option key={et} value={et}>{et}</option>)}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label htmlFor="audit-from" className="block text-xs font-semibold text-gray-600 mb-1">From Date</label>
            <input id="audit-from" type="date" value={dateFrom} onChange={e => { setPage(1); setDateFrom(e.target.value); }} className="form-input !px-2 text-base sm:text-xs" />
          </div>
          <div>
            <label htmlFor="audit-to" className="block text-xs font-semibold text-gray-600 mb-1">To Date</label>
            <input id="audit-to" type="date" value={dateTo} onChange={e => { setPage(1); setDateTo(e.target.value); }} className="form-input !px-2 text-base sm:text-xs" />
          </div>
        </div>
      </div>

      <div className="card !p-0">
        <div className="md:hidden divide-y divide-gray-100">
          {logs.map(log => (
            <div key={log.id} className="p-4 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="badge badge-indigo">{log.action}</span>
                <span className="text-[11px] text-gray-400">{formatDateTime(log.created_at)}</span>
              </div>
              <p className="text-sm font-semibold text-gray-900">{log.username || 'System'} · {log.entity_type || '-'}{log.entity_id ? ` #${log.entity_id}` : ''}</p>
              <p className="text-xs text-gray-600">{log.details || '-'}</p>
            </div>
          ))}
          {!logs.length && <p className="text-center py-6 text-sm text-gray-500">No audit logs found.</p>}
        </div>

        <div className="hidden md:block table-container border-0 rounded-none">
          <table className="table">
          <thead><tr><th>Timestamp</th><th>User / Role</th><th>Action</th><th>Affected Record</th><th>Details</th></tr></thead>
            <tbody>
              {logs.map(log => (
                <tr key={log.id}>
                  <td className="whitespace-nowrap text-gray-500 text-xs">{formatDateTime(log.created_at)}</td>
                  <td className="font-medium">{log.username || 'System'}<div className="text-xs text-gray-500">{log.actor_role || 'unknown role'}</div></td>
                  <td><span className="badge badge-gray">{log.action}</span></td>
                  <td className="text-xs">{log.entity_type || '-'} {log.entity_id ? `(#${log.entity_id})` : ''}</td>
                  <td className="text-xs text-gray-600 max-w-md" title={log.details}>{log.details || '-'}</td>
                </tr>
              ))}
              {!logs.length && <tr><td colSpan={5} className="text-center py-6 text-gray-500">No audit logs found.</td></tr>}
            </tbody>
          </table>
        </div>
        <Pagination page={page} total={data?.total ?? 0} limit={25} onChange={setPage} />
      </div>
    </div>
  );
}
