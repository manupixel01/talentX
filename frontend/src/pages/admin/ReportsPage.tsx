import React, { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuthStore } from '../../store/authStore';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';
import { exportToCSV, exportToExcel, exportToPDF } from '../../lib/exportUtils';
import { Download, Printer, FileSpreadsheet, FileText, Search } from 'lucide-react';
import toast from 'react-hot-toast';
import { VirtualTableBody } from '../../components/ui/VirtualTableBody';

const allReportTypes = [
  { id: 'department-participation', label: 'Department Participation', roles: ['owner', 'superadmin', 'admin', 'tutor'] },
  { id: 'team-stats', label: 'Sports Team Stats', roles: ['owner', 'superadmin', 'admin', 'tutor'] },
  { id: 'tournament-results', label: 'Tournament Results', roles: ['owner', 'superadmin', 'admin', 'tutor'] },
  { id: 'student-performance', label: 'Student Performance', roles: ['owner', 'superadmin', 'admin', 'tutor'] },
  { id: 'points', label: 'Points Leaderboard', roles: ['owner', 'superadmin', 'admin', 'tutor'] },
  { id: 'students', label: 'Students', roles: ['owner', 'superadmin', 'admin'] },
  { id: 'events', label: 'Events', roles: ['owner', 'superadmin', 'admin'] },
  { id: 'results', label: 'Event Results', roles: ['owner', 'superadmin', 'admin'] },
  { id: 'certificates', label: 'Certificates', roles: ['owner', 'superadmin', 'admin'] },
  { id: 'judges', label: 'Judges', roles: ['owner', 'superadmin', 'admin'] },
];

export function ReportsPage() {
  const { user } = useAuthStore();
  const availableReports = useMemo(
    () => allReportTypes.filter(r => r.roles.includes(user?.role || '')),
    [user?.role]
  );

  const [activeTab, setActiveTab] = useState(availableReports[0]?.id || 'department-participation');
  const [search, setSearch] = useState('');

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['report', activeTab],
    queryFn: async () => (await api.get(`/reports/${activeTab}`)).data,
  });

  const filteredData = useMemo(() => {
    const rows = Array.isArray(data) ? data : [];
    if (!search.trim()) return rows;
    const q = search.trim().toLowerCase();
    return rows.filter(row =>
      Object.values(row).some(v => String(v ?? '').toLowerCase().includes(q))
    );
  }, [data, search]);

  const columns = useMemo(() => {
    if (!filteredData.length) return [];
    return Object.keys(filteredData[0]).map(k => ({
      header: k.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()),
      key: k,
    }));
  }, [filteredData]);

  const activeTitle = availableReports.find(r => r.id === activeTab)?.label || 'Report';

  const handleExportExcel = async () => {
    if (!filteredData.length) return;
    try {
      await exportToExcel(filteredData, columns, `${activeTab}_report`);
    } catch {
      toast.error('Failed to export Excel report');
    }
  };

  const handleExportPDF = async () => {
    if (!filteredData.length) return;
    try {
      await exportToPDF(filteredData, columns, `${activeTab}_report`, `TalentX - ${activeTitle}`, search ? `Search: ${search}` : '');
    } catch {
      toast.error('Failed to export PDF report');
    }
  };

  const handleExportCSV = () => {
    if (filteredData.length) exportToCSV(filteredData, columns, `${activeTab}_report`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h2 className="text-2xl font-bold text-gray-900">Reports & Analytics</h2>
          <p className="text-sm text-gray-500 mt-0.5">Export participation, team, tournament, and leaderboard analytics.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => window.print()} className="btn-secondary btn-sm"><Printer size={15} /> Print</button>
          <button type="button" onClick={handleExportCSV} className="btn-secondary btn-sm" disabled={!filteredData.length}><Download size={15} /> CSV</button>
          <button type="button" onClick={handleExportExcel} className="btn-secondary btn-sm" disabled={!filteredData.length}><FileSpreadsheet size={15} /> Excel</button>
          <button type="button" onClick={handleExportPDF} className="btn-primary btn-sm" disabled={!filteredData.length}><FileText size={15} /> PDF</button>
        </div>
      </div>

      <div className="flex gap-2 border-b border-gray-200 overflow-x-auto pb-px">
        {availableReports.map(t => (
          <button
            key={t.id}
            type="button"
            onClick={() => { setActiveTab(t.id); setSearch(''); }}
            className={`px-4 py-2 border-b-2 font-medium text-sm whitespace-nowrap transition-colors ${
              activeTab === t.id ? 'border-indigo-600 text-indigo-600' : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="card !p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative max-w-sm w-full">
          <label htmlFor="report-filter-search" className="sr-only">Filter report records</label>
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
          <input id="report-filter-search" value={search} onChange={e => setSearch(e.target.value)} placeholder={`Filter ${activeTitle.toLowerCase()}...`} className="form-input pl-9" />
        </div>
        <span className="text-xs font-medium text-gray-500">{filteredData.length} record(s)</span>
      </div>

      <div className="card !p-0">
        {isLoading ? <LoadingSpinner /> : isError ? (
          <div className="text-center py-8 space-y-3">
            <p className="text-red-600 font-medium">Failed to load report data.</p>
            <button type="button" onClick={() => refetch()} className="btn-secondary btn-sm">Retry</button>
          </div>
        ) : (
          <div className="table-container border-0 rounded-none print:shadow-none print:border-none">
            <table className="table print:text-xs">
              <thead>
                <tr>
                  {columns.map(c => <th key={c.key}>{c.header}</th>)}
                </tr>
              </thead>
              <VirtualTableBody
                items={filteredData}
                colSpan={Math.max(1, columns.length)}
                rowHeight={48}
                emptyState={<tr><td colSpan={Math.max(1, columns.length)} className="text-center py-8 text-gray-500">No data available</td></tr>}
                renderRow={(row: any, i: number) => (
                  <tr key={i}>
                    {columns.map(c => <td key={c.key}>{String(row[c.key] ?? '-')}</td>)}
                  </tr>
                )}
              />
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
