import React, { useState } from 'react';
import { STUDENT_IMPORT_MAX_BYTES, STUDENT_IMPORT_MAX_ROWS, validateWorkbookArchive } from '../../lib/studentImportFile';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';
import { Pagination } from '../../components/ui/Pagination';
import { Modal } from '../../components/ui/Modal';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import api from '../../lib/api';
import { Student } from '../../types';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { X, Download, UserPlus, RotateCcw, Trash2, FileText as PdfIcon, FileSpreadsheet, Eye, Upload, Edit3, AlertTriangle, CheckCircle } from 'lucide-react';
import { DEPARTMENTS, SEMESTERS } from '../../lib/constants';
import { exportToExcel, exportToPDF } from '../../lib/exportUtils';
import { fetchAllPaginated } from '../../lib/eventExport';
import { FilterPanel, FilterConfig } from '../../components/ui/FilterPanel';
import { ExportMenu } from '../../components/ui/ExportMenu';
import { useDialogA11y } from '../../hooks/useDialogA11y';
import { useAuthStore } from '../../store/authStore';
import { formatChestNumber } from '../../lib/utils';
import { PasswordResetDialog } from '../../components/PasswordResetDialog';

function AddStudentModal({
  onClose,
  departmentCode,
}: {
  onClose: () => void;
  departmentCode?: string;
}) {
  useDialogA11y(true, onClose);
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ name: '', prn: '', admission_number: '', class_course: departmentCode || '', division: '', semester: '1', gender: '', phone: '', email: '', password: '' });

  const mut = useMutation({
    mutationFn: () => api.post('/students', form),
    onSuccess: (res) => {
      toast.success(`Student created. Username: ${res.data.username}`);
      queryClient.invalidateQueries({ queryKey: ['students'] });
      onClose();
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to add student')
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2.5 sm:p-4 animate-fade-in" role="dialog" aria-modal="true" aria-label="Add Student" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[90dvh] flex flex-col animate-modal-in overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3.5 sm:px-6 sm:py-5 border-b shrink-0">
          <h2 className="text-lg sm:text-xl font-bold flex items-center gap-2"><UserPlus size={20} /> Add Student</h2>
          <button type="button" onClick={onClose} aria-label="Close modal" className="p-2 hover:bg-gray-100 rounded-lg"><X size={20} /></button>
        </div>
        <div className="p-4 sm:p-6 mobile-modal-scroll flex-1 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2"><label htmlFor="add-student-name" className="form-label">Full Name *</label><input id="add-student-name" className="form-input" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="JOHN DOE" /></div>
          <div><label htmlFor="add-student-prn" className="form-label">PRN *</label><input id="add-student-prn" className="form-input" value={form.prn} onChange={e => setForm({ ...form, prn: e.target.value })} /></div>
          <div><label htmlFor="add-student-adm" className="form-label">Admission Number</label><input id="add-student-adm" className="form-input" value={form.admission_number} onChange={e => setForm({ ...form, admission_number: e.target.value })} /></div>
          <div>
            <label htmlFor="add-student-dept" className="form-label">Department *</label>
            <select id="add-student-dept" disabled={!!departmentCode} className="form-input bg-white" value={form.class_course} onChange={e => setForm({ ...form, class_course: e.target.value })} required>
              <option value="" disabled>-- Select Department --</option>
              {DEPARTMENTS.map(d => (
                <option key={d.code} value={d.code}>{d.name} ({d.code})</option>
              ))}
            </select>
          </div>
          <div><label htmlFor="add-student-div" className="form-label">Division</label><input id="add-student-div" className="form-input" value={form.division} onChange={e => setForm({ ...form, division: e.target.value })} placeholder="e.g. A" /></div>
          <div>
            <label htmlFor="add-student-sem" className="form-label">Semester *</label>
            <select id="add-student-sem" className="form-input bg-white" value={form.semester} onChange={e => setForm({ ...form, semester: e.target.value })}>
              {SEMESTERS.map(s => (
                <option key={s} value={s.toString()}>Semester {s}</option>
              ))}
            </select>
          </div>
          <div><label htmlFor="add-student-gender" className="form-label">Gender</label>
            <select id="add-student-gender" className="form-input" value={form.gender} onChange={e => setForm({ ...form, gender: e.target.value })}>
              <option value="">-- Select --</option><option value="male">Male</option><option value="female">Female</option><option value="other">Other</option>
            </select>
          </div>
          <div><label htmlFor="add-student-phone" className="form-label">Phone</label><input id="add-student-phone" className="form-input" value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} /></div>
          <div><label htmlFor="add-student-email" className="form-label">Email</label><input id="add-student-email" type="email" className="form-input" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} /></div>
          <div><label htmlFor="add-student-password" className="form-label">Password *</label><input id="add-student-password" type="password" autoComplete="new-password" className="form-input" value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} /></div>
        </div>
        <div className="flex gap-3 px-4 py-3.5 sm:px-6 sm:py-5 border-t shrink-0">
          <button type="button" onClick={onClose} className="flex-1 btn-secondary">Cancel</button>
          <button type="button" onClick={() => mut.mutate()} disabled={!form.name || !form.prn || !form.class_course || form.password.length < 6 || mut.isPending} className="flex-1 btn-primary">{mut.isPending ? 'Creating...' : 'Create Student'}</button>
        </div>
      </div>
    </div>
  );
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') { cur += '"'; i++; }
      else inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function BulkImportModal({ onClose, departmentCode }: { onClose: () => void; departmentCode?: string }) {
  const queryClient = useQueryClient();
  const [rawRows, setRawRows] = useState<any[]>([]);
  const [preview, setPreview] = useState<any>(null);
  const [updateExisting, setUpdateExisting] = useState(false);
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importSummary, setImportSummary] = useState<any>(null);

  const handleFile = async (file?: File) => {
    if (!file) return;
    setLoadingPreview(true);
    setImportSummary(null);
    setPreview(null);
    setRawRows([]);
    setConfirmOverwrite(false);
    try {
      if (file.size > STUDENT_IMPORT_MAX_BYTES) throw new Error('Import file must be 5 MB or smaller');
      if (!/\.(csv|xlsx)$/i.test(file.name)) throw new Error('Choose a CSV or Excel workbook');
      let parsed: any[] = [];
      if (file.name.toLowerCase().endsWith('.csv')) {
        const text = await file.text();
        const lines = text.split(/\r?\n/).filter(l => l.trim());
        if (lines.length < 2) throw new Error('CSV must contain a header row and at least one student row');
        if (lines.length - 1 > STUDENT_IMPORT_MAX_ROWS) throw new Error('Maximum 1000 rows per import batch');
        const headers = parseCsvLine(lines[0]).map(h => h.toLowerCase().replace(/\s+/g, '_'));
        for (let i = 1; i < lines.length; i++) {
          const vals = parseCsvLine(lines[i]);
          const obj: Record<string, any> = {};
          headers.forEach((h, idx) => { obj[h] = vals[idx] ?? ''; });
          parsed.push(obj);
        }
      } else {
        const [{ default: ExcelJS }, buf] = await Promise.all([import('exceljs'), file.arrayBuffer()]);
        validateWorkbookArchive(buf);
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(buf);
        const ws = wb.getWorksheet(1);
        if (!ws) throw new Error('Worksheet is empty');
        const headerRow = ws.getRow(1);
        const headers: string[] = [];
        headerRow.eachCell((cell, col) => {
          headers[col] = String(cell.value || '').trim().toLowerCase().replace(/\s+/g, '_');
        });
        ws.eachRow((row, rowNumber) => {
          if (rowNumber === 1) return;
          if (parsed.length >= STUDENT_IMPORT_MAX_ROWS) throw new Error('Maximum 1000 rows per import batch');
          const obj: Record<string, any> = {};
          let hasData = false;
          headers.forEach((h, col) => {
            if (!h) return;
            const val = row.getCell(col).value;
            const str = val && typeof val === 'object' && 'text' in (val as any) ? String((val as any).text) : String(val ?? '');
            if (str.trim()) hasData = true;
            obj[h] = str.trim();
          });
          if (hasData) parsed.push(obj);
        });
      }

      if (parsed.length === 0) throw new Error('No student rows detected in file');
      setRawRows(parsed);
      const res = await api.post('/students/import/preview', { students: parsed });
      setPreview(res.data);
    } catch (err: any) {
      toast.error(err.response?.data?.error || err.message || 'Could not parse file');
    } finally {
      setLoadingPreview(false);
    }
  };

  const downloadTemplate = async () => {
    const sample = [{
      name: 'ARJUN NAIR',
      prn: 'PRN2026001',
      department_code: departmentCode || 'CHE',
      semester: 1,
      division: 'A',
      gender: 'male',
      admission_number: 'ADM101',
      phone: '9876543210',
      email: 'arjun@example.edu',
      password: '',
    }];
    await exportToExcel(sample, Object.keys(sample[0]).map(k => ({ header: k, key: k })), 'student_import_template');
  };

  const downloadErrors = async () => {
    const badRows = (preview?.rows || [])
      .filter((r: any) => r.status === 'invalid' || (r.status === 'existing_prn' && !updateExisting))
      .map((r: any) => ({
        row: r.rowNumber,
        name: r.name,
        prn: r.prn,
        department: r.department_code,
        status: r.status,
        reason: r.reasons?.join('; ') || 'PRN already exists in database',
      }));
    if (!badRows.length) return;
    await exportToExcel(badRows, [
      { header: 'Row #', key: 'row' },
      { header: 'Name', key: 'name' },
      { header: 'PRN', key: 'prn' },
      { header: 'Department', key: 'department' },
      { header: 'Status', key: 'status' },
      { header: 'Reason', key: 'reason' },
    ], 'student_import_errors');
  };

  const handleImport = async () => {
    if (!rawRows.length) return;
    if (updateExisting && !confirmOverwrite) {
      toast.error('Confirm overwriting existing student records before importing');
      return;
    }
    setImporting(true);
    try {
      const res = await api.post('/students/import', {
        students: rawRows,
        updateExisting,
        confirmOverwrite,
      });
      setImportSummary(res.data);
      toast.success(`Imported ${res.data.created} new, ${res.data.updated} updated`);
      queryClient.invalidateQueries({ queryKey: ['students'] });
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Import failed');
    } finally {
      setImporting(false);
    }
  };

  return (
    <Modal isOpen onClose={onClose} title="Bulk Student Import (CSV / Excel)" size="xl">
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-gray-50 border border-gray-200">
          <div>
            <p className="text-sm font-semibold text-gray-900">Upload CSV or Excel (.xlsx) File</p>
            <p className="text-xs text-gray-500 mt-0.5">
              Required columns: <code>name</code>, <code>prn</code>, <code>department_code</code>{departmentCode ? ` (locked to ${departmentCode})` : ''}.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={downloadTemplate} className="btn-secondary btn-sm">
              <Download size={14} /> Sample Excel
            </button>
            <label className="btn-primary btn-sm cursor-pointer">
              <Upload size={14} /> Choose File
              <input type="file" accept=".csv,.xlsx" className="hidden" onChange={e => { void handleFile(e.target.files?.[0]); e.currentTarget.value = ''; }} />
            </label>
          </div>
        </div>

        {loadingPreview && <LoadingSpinner />}

        {preview && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
              <div className="p-3 rounded-lg bg-gray-50 border"><p className="text-xs text-gray-500">Total Rows</p><p className="text-xl font-bold">{preview.total}</p></div>
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200"><p className="text-xs text-emerald-700">Valid New</p><p className="text-xl font-bold text-emerald-800">{preview.validCount}</p></div>
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200"><p className="text-xs text-amber-700">Existing PRNs</p><p className="text-xl font-bold text-amber-800">{preview.existingCount}</p></div>
              <div className="p-3 rounded-lg bg-red-50 border border-red-200"><p className="text-xs text-red-700">Invalid</p><p className="text-xl font-bold text-red-800">{preview.invalidCount}</p></div>
            </div>

            {preview.existingCount > 0 && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-2 text-xs text-amber-900">
                <label className="flex items-center gap-2 font-semibold">
                  <input type="checkbox" checked={updateExisting} onChange={e => { setUpdateExisting(e.target.checked); if (!e.target.checked) setConfirmOverwrite(false); }} />
                  Update existing students matching PRN ({preview.existingCount} found)
                </label>
                {updateExisting && (
                  <label className="flex items-center gap-2 text-red-700 font-semibold pl-5">
                    <input type="checkbox" checked={confirmOverwrite} onChange={e => setConfirmOverwrite(e.target.checked)} />
                    I confirm overwriting existing student fields (name, semester, division, contact) for matching PRNs.
                  </label>
                )}
              </div>
            )}

            <div className="table-container max-h-64">
              <table className="table">
                <thead><tr><th>Row</th><th>Status</th><th>PRN</th><th>Name</th><th>Dept</th><th>Sem</th><th>Validation Notes</th></tr></thead>
                <tbody>
                  {preview.rows.map((r: any) => (
                    <tr key={r.rowNumber}>
                      <td>{r.rowNumber}</td>
                      <td>
                        <span className={`badge ${r.status === 'valid_new' ? 'badge-green' : r.status === 'existing_prn' ? 'badge-amber' : 'badge-red'}`}>
                          {r.status.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="font-mono text-xs">{r.prn || '-'}</td>
                      <td>{r.name || '-'}</td>
                      <td>{r.department_code || '-'}</td>
                      <td>{r.semester}</td>
                      <td className="text-xs text-red-600">{r.reasons?.join('; ') || (r.status === 'existing_prn' ? `Matches ${r.existing_name}` : 'Ready')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {importSummary && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CheckCircle size={18} />
                  <span>Import complete: <strong>{importSummary.created}</strong> created, <strong>{importSummary.updated}</strong> updated, <strong>{importSummary.skipped}</strong> skipped.</span>
                </div>
                {Array.isArray(importSummary.createdStudents) && importSummary.createdStudents.length > 0 && (
                  <button
                    type="button"
                    onClick={() => exportToExcel(importSummary.createdStudents, [
                      { header: 'PRN / Username', key: 'username' },
                      { header: 'Name', key: 'name' },
                      { header: 'Chest Number', key: 'chest_number' },
                    ], 'imported_students')}
                    className="btn-secondary btn-sm shrink-0"
                  >
                    <Download size={14} /> Download Imported List ({importSummary.createdStudents.length})
                  </button>
                )}
              </div>
            )}

            <div className="flex flex-wrap justify-between gap-2 pt-2">
              {(preview.invalidCount > 0 || (preview.existingCount > 0 && !updateExisting)) ? (
                <button type="button" onClick={downloadErrors} className="btn-secondary btn-sm">
                  <AlertTriangle size={14} /> Download Error Report
                </button>
              ) : <span />}
              <div className="flex gap-2">
                <button type="button" onClick={onClose} className="btn-secondary">Close</button>
                <button
                  type="button"
                  onClick={handleImport}
                  disabled={importing || (preview.validCount === 0 && !(updateExisting && confirmOverwrite && preview.existingCount > 0))}
                  className="btn-primary"
                >
                  {importing ? 'Importing...' : 'Commit Import'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

export function StudentsPage() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [activeFilters, setActiveFilters] = useState<Record<string, string>>({ status: 'active' });
  const [showAdd, setShowAdd] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showBulkUpdate, setShowBulkUpdate] = useState(false);
  const [bulkSemester, setBulkSemester] = useState('');
  const [bulkDivision, setBulkDivision] = useState('');
  const [bulkActive, setBulkActive] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [confirmResetId, setConfirmResetId] = useState<Student | null>(null);
  const [confirmDeactivate, setConfirmDeactivate] = useState<Student | null>(null);
  const [confirmPermanentDelete, setConfirmPermanentDelete] = useState<Student | null>(null);
  const [permanentDeleteText, setPermanentDeleteText] = useState('');
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);

  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuthStore();

  const filterConfig: FilterConfig[] = [
    { key: 'department', label: 'Department', options: DEPARTMENTS.map(d => ({ label: d.name, value: d.code })) },
    { key: 'semester', label: 'Semester', options: SEMESTERS.map(s => ({ label: `Semester ${s}`, value: s.toString() })) },
    { key: 'gender', label: 'Gender', options: [{ label: 'Male', value: 'male' }, { label: 'Female', value: 'female' }] },
    { key: 'status', label: 'Status', options: [{ label: 'Active', value: 'active' }, { label: 'Inactive', value: 'inactive' }, { label: 'All Students', value: 'all' }] }
  ];

  const queryParams = {
    page, limit: 20, search,
    department: activeFilters.department,
    semester: activeFilters.semester,
    gender: activeFilters.gender,
    status: activeFilters.status || 'active'
  };

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['students', queryParams],
    queryFn: async () => (await api.get('/students', { params: queryParams })).data
  });

  const resetPasswordMut = useMutation({
    mutationFn: ({ id, password }: { id: number; password: string }) => api.post(`/students/${id}/reset-password`, { password }),
    onSuccess: () => {
      toast.success('Password reset successfully');
      setConfirmResetId(null);
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed')
  });

  const deactivateMut = useMutation({
    mutationFn: (id: number) => api.delete(`/students/${id}`),
    onSuccess: (res, id) => {
      toast.success(res.data?.message || 'Student deactivated');
      setConfirmDeactivate(null);
      setSelectedIds(prev => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      queryClient.invalidateQueries({ queryKey: ['students'] });
      queryClient.invalidateQueries({ queryKey: ['student', String(id)] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['tutor-dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['dept-leaderboard'] });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.error || 'Failed to deactivate student');
      setConfirmDeactivate(null);
    }
  });

  const canPermanentlyDelete = user?.role === 'admin' || user?.role === 'superadmin';
  const permanentDeleteMut = useMutation({
    mutationFn: (id: number) => api.post(`/students/${id}/permanent-delete`, { confirmation: 'DELETE' }),
    onSuccess: (res, id) => {
      if (res.data?.photoCleanupPending) {
        toast.error('Student was deleted, but profile photo storage cleanup needs attention');
      } else {
        toast.success('Student identifying information permanently removed');
      }
      setConfirmPermanentDelete(null);
      setPermanentDeleteText('');
      setSelectedIds(prev => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      queryClient.invalidateQueries({ queryKey: ['students'] });
      queryClient.invalidateQueries({ queryKey: ['student', String(id)] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['tutor-dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['dept-leaderboard'] });
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to permanently delete student')
  });

  const bulkDeleteMut = useMutation({
    mutationFn: (ids: number[]) => api.post('/students/bulk-delete', { studentIds: ids }),
    onSuccess: (res) => {
      toast.success(res.data?.message || `Deactivated ${res.data.count} students`);
      setSelectedIds(new Set());
      setConfirmBulkDelete(false);
      queryClient.invalidateQueries({ queryKey: ['students'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['tutor-dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['dept-leaderboard'] });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.error || 'Failed to deactivate students');
      setConfirmBulkDelete(false);
    }
  });

  const bulkUpdateMut = useMutation({
    mutationFn: () => api.post('/students/bulk-update', {
      studentIds: Array.from(selectedIds),
      semester: bulkSemester ? Number(bulkSemester) : undefined,
      division: bulkDivision !== '' ? bulkDivision : undefined,
      is_active: bulkActive === 'true' ? true : bulkActive === 'false' ? false : undefined,
    }),
    onSuccess: (res) => {
      toast.success(`Updated ${res.data.count} student(s)`);
      setShowBulkUpdate(false);
      setBulkSemester('');
      setBulkDivision('');
      setBulkActive('');
      setSelectedIds(new Set());
      queryClient.invalidateQueries({ queryKey: ['students'] });
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Bulk update failed')
  });

  const toggleSelectAll = () => {
    if (data?.data) {
      const pageIds = data.data.map((s: Student) => s.id);
      const allSelected = pageIds.every((id: number) => selectedIds.has(id));
      const newSelected = new Set(selectedIds);
      if (allSelected) pageIds.forEach((id: number) => newSelected.delete(id));
      else pageIds.forEach((id: number) => newSelected.add(id));
      setSelectedIds(newSelected);
    }
  };

  const toggleSelect = (id: number) => {
    const newSelected = new Set(selectedIds);
    if (newSelected.has(id)) newSelected.delete(id);
    else newSelected.add(id);
    setSelectedIds(newSelected);
  };

  const fetchAllFiltered = async () => {
    const { page: _p, limit: _l, ...rest } = queryParams;
    return fetchAllPaginated<Student>('/students', rest);
  };

  const fetchSelectedStudents = async () => {
    const currentMatches = (data?.data || []).filter((s: Student) => selectedIds.has(s.id));
    if (currentMatches.length === selectedIds.size) return currentMatches;
    const allFiltered = await fetchAllFiltered();
    return allFiltered.filter((s: Student) => selectedIds.has(s.id));
  };

  const exportColumns = [
    { header: 'ID', key: 'id' },
    { header: 'Student Name', key: 'name' },
    { header: 'PRN', key: 'prn' },
    { header: 'Chest #', key: 'chest_number' },
    { header: 'Username', key: 'username' },
    { header: 'Department', key: 'department_code' },
    { header: 'Branch', key: 'branch_code' },
    { header: 'Semester', key: 'semester' },
    { header: 'Gender', key: 'gender' },
    { header: 'Points', key: 'total_points' }
  ];

  const getFilterSubtitle = () => {
    const parts = [];
    if (search) parts.push(`Search: ${search}`);
    if (activeFilters.department) parts.push(`Dept: ${activeFilters.department}`);
    if (activeFilters.semester) parts.push(`Sem: ${activeFilters.semester}`);
    if (activeFilters.status) parts.push(`Status: ${activeFilters.status}`);
    return parts.join(' | ') || 'All Students';
  };

  if (isLoading) return <LoadingSpinner />;
  if (isError) return (
    <div className="card text-center py-8 space-y-3">
      <p className="text-red-600 font-medium">Failed to load students. Please try again.</p>
      <button onClick={() => refetch()} className="btn-secondary btn-sm">Retry</button>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <h2 className="text-2xl font-bold">Students</h2>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setShowImport(true)} className="btn-secondary flex items-center gap-2">
            <Upload size={16} /> Bulk Import
          </button>
          <ExportMenu
            label="Export"
            onExportExcel={async () => { try { await exportToExcel(await fetchAllFiltered(), exportColumns, 'Filtered_Students'); } catch (err: any) { toast.error(err?.response?.data?.error || 'Failed to export Excel'); } }}
            onExportPDF={async () => { try { await exportToPDF(await fetchAllFiltered(), exportColumns, 'Filtered_Students', 'Students Report', getFilterSubtitle()); } catch (err: any) { toast.error(err?.response?.data?.error || 'Failed to export PDF'); } }}
          />
          <button onClick={() => setShowAdd(true)} className="btn-primary flex items-center gap-2"><UserPlus size={16} /> Add Student</button>
        </div>
      </div>

      <FilterPanel
        search={search}
        onSearchChange={v => { setSearch(v); setPage(1); }}
        filters={filterConfig}
        activeFilters={activeFilters}
        onFilterChange={(k, v) => { setActiveFilters(prev => ({ ...prev, [k]: v })); setPage(1); }}
        onClearFilters={() => { setActiveFilters({ status: 'active' }); setSearch(''); setPage(1); }}
        totalResults={data?.total}
        searchPlaceholder="Search name, PRN, chest #..."
      />

      <div className="card !p-0">
        <div className="p-4 border-b flex flex-col sm:flex-row gap-4 justify-between items-center bg-gray-50/50">
          {selectedIds.size > 0 ? (
            <div className="flex flex-wrap items-center gap-2 bg-emerald-50 text-emerald-700 px-3 py-1.5 rounded-lg border border-emerald-100 w-full sm:w-auto">
              <span className="font-semibold text-sm">{selectedIds.size} selected</span>
              <button
                onClick={() => setShowBulkUpdate(true)}
                className="btn-secondary flex items-center gap-1.5 py-1 px-2 text-xs bg-white text-gray-700 border-gray-200"
              >
                <Edit3 size={12} /> Bulk Update
              </button>
              <button
                onClick={async () => { try { exportToExcel(await fetchSelectedStudents(), exportColumns, 'Selected_Students'); } catch (err: any) { toast.error(err?.response?.data?.error || 'Failed to export selected students'); } }}
                className="btn-secondary flex items-center gap-1.5 py-1 px-2 text-xs bg-white text-gray-700 border-gray-200"
              >
                <FileSpreadsheet size={12} /> Excel
              </button>
              <button
                onClick={async () => { try { exportToPDF(await fetchSelectedStudents(), exportColumns, 'Selected_Students', 'Selected Students Report', getFilterSubtitle()); } catch (err: any) { toast.error(err?.response?.data?.error || 'Failed to export selected students'); } }}
                className="btn-secondary flex items-center gap-1.5 py-1 px-2 text-xs bg-white text-gray-700 border-gray-200"
              >
                <PdfIcon size={12} /> PDF
              </button>
              <button
                onClick={() => setConfirmBulkDelete(true)}
                disabled={bulkDeleteMut.isPending}
                className="btn-danger flex items-center gap-1.5 py-1 px-2 text-xs"
              >
                <Trash2 size={12} /> Deactivate
              </button>
            </div>
          ) : (
            <div className="text-sm text-gray-500">Select students to perform bulk updates, exports, or deactivation</div>
          )}
        </div>

        {/* Mobile Card Layout for both Admin & Tutor */}
        <div className="md:hidden divide-y divide-gray-100">
          {data?.data?.map((s: Student) => (
            <article key={s.id} className="p-4 space-y-3 touch-manipulation">
              <div className="flex items-start gap-3">
                <input type="checkbox" aria-label={`Select ${s.name}`} className="mt-1 rounded border-gray-300" checked={selectedIds.has(s.id)} onChange={() => toggleSelect(s.id)} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="font-semibold text-gray-900 break-words">{s.name}</p>
                    {!s.is_active && <span className="badge badge-red">Inactive</span>}
                  </div>
                  <p className="text-xs text-gray-500">{s.username}</p>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1 mt-2 text-xs text-gray-600">
                    <span>Chest: <strong>{formatChestNumber(s.chest_number) || '-'}</strong></span><span>PRN: <strong>{s.prn || '-'}</strong></span>
                    <span>Semester: <strong>{s.semester || 1}</strong></span><span>Points: <strong>{(s as any).total_points || 0}</strong></span>
                    <span className="col-span-2">Dept: <strong>{s.department_code}{s.branch_code ? ` (${s.branch_code})` : ''} {s.division || ''}</strong></span>
                  </div>
                </div>
              </div>
              <div className={`grid ${canPermanentlyDelete ? 'grid-cols-4' : 'grid-cols-3'} gap-2`}>
                <button onClick={() => navigate(s.id.toString())} className="min-h-11 rounded-lg border border-gray-200 bg-white text-gray-700 flex items-center justify-center gap-1.5 text-sm font-medium"><Eye size={16} /> View</button>
                <button onClick={() => setConfirmResetId(s)} className="min-h-11 rounded-lg border border-amber-200 bg-amber-50 text-amber-800 flex items-center justify-center gap-1.5 text-sm font-medium"><RotateCcw size={16} /> Reset</button>
                <button
                  onClick={() => setConfirmDeactivate(s)}
                  disabled={!s.is_active || deactivateMut.isPending}
                  className="min-h-11 rounded-lg border border-red-200 bg-red-50 text-red-700 flex items-center justify-center gap-1.5 text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Trash2 size={16} /> {s.is_active ? 'Deactivate' : 'Inactive'}
                </button>
                {canPermanentlyDelete && <button
                  onClick={() => { setPermanentDeleteText(''); setConfirmPermanentDelete(s); }}
                  disabled={permanentDeleteMut.isPending}
                  className="min-h-11 rounded-lg border border-red-300 bg-red-100 text-red-800 flex items-center justify-center gap-1.5 text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Trash2 size={15} /> Delete forever
                </button>}
              </div>
            </article>
          ))}
          {!data?.data?.length && <p className="text-center py-8 text-sm text-gray-500">No students found</p>}
        </div>

        <div className="hidden md:block table-container border-0 rounded-none">
          <table className="table">
            <thead>
              <tr>
                <th className="w-10">
                  <input
                    type="checkbox"
                    aria-label="Select all students on this page"
                    className="rounded border-gray-300 text-emerald-600 focus:ring-emerald-500"
                    checked={data?.data?.length > 0 && data.data.every((s: Student) => selectedIds.has(s.id))}
                    onChange={toggleSelectAll}
                  />
                </th>
                <th>Student</th><th>Chest #</th><th>PRN</th><th>Class</th><th>Sem</th><th>Points</th><th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {data?.data?.map((s: Student) => (
                <tr key={s.id} className={selectedIds.has(s.id) ? 'bg-emerald-50/50' : ''}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Select ${s.name}`}
                      className="rounded border-gray-300 text-emerald-600 focus:ring-emerald-500"
                      checked={selectedIds.has(s.id)}
                      onChange={() => toggleSelect(s.id)}
                    />
                  </td>
                  <td>
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-full bg-indigo-100 flex items-center justify-center font-bold text-xs text-indigo-600">{s.name.charAt(0)}</div>
                      <div>
                        <div className="font-medium flex items-center gap-2">
                          <span>{s.name}</span>
                          {!s.is_active && <span className="badge badge-red">Inactive</span>}
                        </div>
                        <div className="text-xs text-gray-400">{s.username}</div>
                      </div>
                    </div>
                  </td>
                  <td className="font-mono font-bold">{formatChestNumber(s.chest_number) || '-'}</td>
                  <td className="font-mono text-xs">{s.prn || '-'}</td>
                  <td>{s.department_code} {s.branch_code ? `(${s.branch_code})` : ''} {s.division}</td>
                  <td>{s.semester || 1}</td>
                  <td className="font-bold text-indigo-600">{(s as any).total_points || 0}</td>
                  <td>
                    <div className="flex gap-1.5">
                      <button onClick={() => navigate(s.id.toString())} className="btn-sm btn-secondary">View</button>
                      <button onClick={() => setConfirmResetId(s)} className="btn-sm btn-warning flex items-center gap-1" title="Reset Password"><RotateCcw size={12} /></button>
                      <button
                        onClick={() => setConfirmDeactivate(s)}
                        disabled={!s.is_active || deactivateMut.isPending}
                        className="btn-sm btn-danger flex items-center gap-1"
                        title={s.is_active ? 'Deactivate Student' : 'Already Inactive'}
                      >
                        <Trash2 size={12} />
                      </button>
                      {canPermanentlyDelete && <button
                        onClick={() => { setPermanentDeleteText(''); setConfirmPermanentDelete(s); }}
                        disabled={permanentDeleteMut.isPending}
                        className="btn-sm btn-danger flex items-center gap-1 border-2 border-red-700"
                        title="Permanently Delete Student"
                        aria-label={`Permanently delete ${s.name}`}
                      >
                        <Trash2 size={12} />
                      </button>}
                    </div>
                  </td>
                </tr>
              ))}
              {!data?.data?.length && <tr><td colSpan={8} className="text-center py-8 text-gray-500">No students found</td></tr>}
            </tbody>
          </table>
        </div>
        <Pagination page={page} total={data?.total || 0} limit={20} onChange={setPage} />
      </div>

      {showAdd && (
        <AddStudentModal
          onClose={() => setShowAdd(false)}
          departmentCode={user?.role === 'tutor' ? user.departmentCode : undefined}
        />
      )}
      {showImport && <BulkImportModal onClose={() => setShowImport(false)} departmentCode={user?.role === 'tutor' ? user.departmentCode : undefined} />}

      <Modal isOpen={showBulkUpdate} onClose={() => setShowBulkUpdate(false)} title={`Bulk Update (${selectedIds.size} Students)`} size="sm">
        <form onSubmit={e => { e.preventDefault(); bulkUpdateMut.mutate(); }} className="space-y-4">
          <div>
            <label htmlFor="bulk-update-semester" className="form-label">Update Semester (leave blank to keep)</label>
            <select id="bulk-update-semester" value={bulkSemester} onChange={e => setBulkSemester(e.target.value)} className="form-input">
              <option value="">-- Unchanged --</option>
              {SEMESTERS.map(s => <option key={s} value={s}>Semester {s}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="bulk-update-division" className="form-label">Update Division (leave blank to keep)</label>
            <input id="bulk-update-division" value={bulkDivision} onChange={e => setBulkDivision(e.target.value)} className="form-input" placeholder="e.g. A" />
          </div>
          <div>
            <label htmlFor="bulk-update-active" className="form-label">Account Status</label>
            <select id="bulk-update-active" value={bulkActive} onChange={e => setBulkActive(e.target.value)} className="form-input">
              <option value="">-- Unchanged --</option>
              <option value="true">Active</option>
              <option value="false">Inactive</option>
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowBulkUpdate(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={bulkUpdateMut.isPending} className="btn-primary">Apply Updates</button>
          </div>
        </form>
      </Modal>

      {confirmResetId && <PasswordResetDialog name={confirmResetId.name} onClose={() => setConfirmResetId(null)}
        onReset={password => resetPasswordMut.mutate({ id: confirmResetId.id, password })} pending={resetPasswordMut.isPending} />}

      <ConfirmDialog
        isOpen={!!confirmDeactivate}
        onClose={() => setConfirmDeactivate(null)}
        onConfirm={() => {
          if (confirmDeactivate && !deactivateMut.isPending) {
            deactivateMut.mutate(confirmDeactivate.id);
          }
        }}
        title="Deactivate Student"
        message={`Deactivate ${confirmDeactivate?.name} (PRN: ${confirmDeactivate?.prn || '-'})? Their login access will be revoked while preserving all historical registrations, results, points, and certificates.`}
        confirmLabel="Deactivate"
        isLoading={deactivateMut.isPending}
      />

      <ConfirmDialog
        isOpen={confirmBulkDelete}
        onClose={() => setConfirmBulkDelete(false)}
        onConfirm={() => {
          if (selectedIds.size > 0 && !bulkDeleteMut.isPending) {
            bulkDeleteMut.mutate(Array.from(selectedIds));
          }
        }}
        title="Bulk Deactivate Students"
        message={`Deactivate ${selectedIds.size} selected student account(s)? Their historical registrations, results, points, and certificates will be preserved.`}
        confirmLabel="Deactivate Selected"
        isLoading={bulkDeleteMut.isPending}
      />

      <Modal
        isOpen={!!confirmPermanentDelete}
        onClose={() => {
          if (permanentDeleteMut.isPending) return;
          setConfirmPermanentDelete(null);
          setPermanentDeleteText('');
        }}
        title="Permanently Delete Student"
        size="sm"
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
            <p className="font-semibold">This permanently removes the selected student’s identifying information and login access.</p>
            <p className="mt-2">Historical results, certificates, registrations, attendance, and championship records will remain anonymized.</p>
            <p className="mt-2 font-semibold">{confirmPermanentDelete?.name} · PRN {confirmPermanentDelete?.prn || '—'}</p>
          </div>
          <div>
            <label htmlFor="permanent-delete-confirmation" className="form-label">Type DELETE to confirm</label>
            <input
              id="permanent-delete-confirmation"
              className="form-input"
              value={permanentDeleteText}
              onChange={event => setPermanentDeleteText(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              disabled={permanentDeleteMut.isPending}
            />
          </div>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => { setConfirmPermanentDelete(null); setPermanentDeleteText(''); }}
              disabled={permanentDeleteMut.isPending}
              className="btn-secondary flex-1"
            >Cancel</button>
            <button
              type="button"
              onClick={() => {
                if (confirmPermanentDelete && permanentDeleteText === 'DELETE' && !permanentDeleteMut.isPending) {
                  permanentDeleteMut.mutate(confirmPermanentDelete.id);
                }
              }}
              disabled={permanentDeleteText !== 'DELETE' || permanentDeleteMut.isPending}
              className="btn-danger flex-1"
            >{permanentDeleteMut.isPending ? 'Deleting...' : 'Permanently Delete'}</button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
