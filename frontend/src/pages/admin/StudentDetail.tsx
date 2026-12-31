import React, { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, RotateCcw, Edit2, X, Trash2 } from 'lucide-react';
import api from '../../lib/api';
import { Student } from '../../types';
import { DEPARTMENTS, SEMESTERS } from '../../lib/constants';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { Modal } from '../../components/ui/Modal';
import { formatChestNumber, getMedalEmoji } from '../../lib/utils';
import toast from 'react-hot-toast';
import { useAuthStore } from '../../store/authStore';
import { useDialogA11y } from '../../hooks/useDialogA11y';
import { StudentPhotoEditor } from '../../components/StudentPhotoEditor';
import { PasswordResetDialog } from '../../components/PasswordResetDialog';

const ACTIVE_STATUSES = ['registered', 'confirmed', 'pending_group', 'withdrawal_pending'];
const CANCELLED_STATUSES = ['withdrawn', 'cancelled'];

function EditStudentModal({ student, onClose }: { student: Student; onClose: () => void }) {
  useDialogA11y(true, onClose);
  const queryClient = useQueryClient();
  const { user } = useAuthStore();
  const [form, setForm] = useState({
    name: student.name || '', prn: student.prn || '', admission_number: student.admission_number || '',
    class_course: student.department_code || '', division: student.division || '', gender: student.gender || '', semester: student.semester || 1,
    phone: student.phone || '', email: student.email || '', chest_number: student.chest_number || ''
  });

  const mut = useMutation({
    mutationFn: () => api.put(`/students/${student.id}`, form),
    onSuccess: () => { toast.success('Student updated!'); queryClient.invalidateQueries({ queryKey: ['student', String(student.id)] }); queryClient.invalidateQueries({ queryKey: ['students'] }); onClose(); },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed')
  });

  const f = (key: string) => ({ value: (form as any)[key], onChange: (e: any) => setForm({ ...form, [key]: e.target.value }) });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2.5 sm:p-4 animate-fade-in" role="dialog" aria-modal="true" aria-label="Edit Student" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[90dvh] flex flex-col animate-modal-in overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3.5 sm:px-6 sm:py-5 border-b shrink-0">
          <h2 className="text-lg sm:text-xl font-bold">Edit Student</h2>
          <button type="button" aria-label="Close modal" onClick={onClose} className="p-2 hover:bg-gray-100 rounded-lg"><X size={20} /></button>
        </div>
        <div className="p-4 sm:p-6 mobile-modal-scroll flex-1 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2"><label className="form-label">Full Name *</label><input className="form-input" {...f('name')} /></div>
          <div><label className="form-label">PRN *</label><input className="form-input" {...f('prn')} /></div>
          <div><label className="form-label">Admission Number</label><input className="form-input" {...f('admission_number')} /></div>
          <div>
            <label className="form-label">Department</label>
            <select disabled={user?.role === 'tutor'} className="form-input bg-white" {...f('class_course')}>
              <option value="" disabled>-- Select Department --</option>
              {DEPARTMENTS.map(d => (
                <option key={d.code} value={d.code}>{d.name} ({d.code})</option>
              ))}
            </select>
          </div>
          <div><label className="form-label">Division</label><input className="form-input" {...f('division')} /></div>
          <div>
            <label className="form-label">Semester</label>
            <select className="form-input bg-white" {...f('semester')}>
              {SEMESTERS.map(s => (
                <option key={s} value={s.toString()}>Semester {s}</option>
              ))}
            </select>
          </div>
          <div><label className="form-label">Gender</label>
            <select className="form-input" {...f('gender')}>
              <option value="">-- Select --</option><option value="male">Male</option><option value="female">Female</option><option value="other">Other</option>
            </select>
          </div>

          <div><label className="form-label">Chest # (kept when department or semester changes)</label><input className="form-input bg-gray-50" readOnly value={formatChestNumber(student.chest_number)} /></div>
          <div><label className="form-label">Phone</label><input className="form-input" {...f('phone')} /></div>
          <div><label className="form-label">Email</label><input type="email" className="form-input" {...f('email')} /></div>
        </div>
        <div className="flex gap-3 px-4 py-3.5 sm:px-6 sm:py-5 border-t shrink-0">
          <button onClick={onClose} className="flex-1 btn-secondary">Cancel</button>
          <button onClick={() => mut.mutate()} disabled={!form.name || !form.prn || mut.isPending} className="flex-1 btn-primary">{mut.isPending ? 'Saving...' : 'Save Changes'}</button>
        </div>
      </div>
    </div>
  );
}

export function StudentDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [showEdit, setShowEdit] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteConfirmationText, setDeleteConfirmationText] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  const { user } = useAuthStore();
  const canDeleteStudent = user?.role === 'admin' || user?.role === 'superadmin';

  const { data: student, isLoading, isError, refetch } = useQuery({
    queryKey: ['student', id],
    queryFn: async () => (await api.get(`/students/${id}`)).data as Student
  });

  const { data: registrations } = useQuery({
    queryKey: ['student-regs', id],
    queryFn: async () => (await api.get(`/registrations/student/${id}`)).data
  });

  const resetPasswordMut = useMutation({
    mutationFn: (password: string) => api.post(`/students/${id}/reset-password`, { password }),
    onSuccess: () => {
      setConfirmReset(false);
      toast.success('Password reset successfully');
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed')
  });

  const deleteStudentMut = useMutation({
    mutationFn: () => api.post(`/students/${id}/permanent-delete`, { confirmation: 'DELETE' }),
    onSuccess: (res) => {
      if (res.data?.photoCleanupPending) {
        toast.error('Student was deleted, but profile photo storage cleanup needs attention');
      } else {
        toast.success('Student deleted');
      }
      setConfirmDelete(false);
      setDeleteConfirmationText('');
      queryClient.invalidateQueries({ queryKey: ['students'] });
      queryClient.invalidateQueries({ queryKey: ['student', id] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['tutor-dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['dept-leaderboard'] });
      navigate('..', { relative: 'path' });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.error || 'Failed to delete student');
    }
  });

  if (isLoading) return <LoadingSpinner />;
  if (isError) return (
    <div className="card text-center py-8 space-y-3">
      <p className="text-red-600 font-medium">Failed to load student details.</p>
      <button type="button" onClick={() => refetch()} className="btn-secondary btn-sm">Retry</button>
    </div>
  );
  if (!student) return <div className="p-8 text-center text-red-500">Student not found</div>;

  const activeRegs = registrations?.filter((r: any) => ACTIVE_STATUSES.includes(r.status)) || [];
  const cancelledRegs = registrations?.filter((r: any) => CANCELLED_STATUSES.includes(r.status)) || [];

  const results = (student as any).results || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3 sm:gap-4">
        <button onClick={() => navigate('..', { relative: 'path' })} className="p-2 bg-white rounded-lg border shadow-sm hover:bg-gray-50"><ArrowLeft size={20} /></button>
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <h2 className="text-2xl font-bold truncate">Student Profile</h2>
          {!student.is_active && <span className="badge badge-red">Inactive</span>}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setConfirmReset(true)} className="btn-secondary flex items-center gap-2"><RotateCcw size={16} /> Reset Password</button>
          <button type="button" onClick={() => setShowEdit(true)} className="btn-primary flex items-center gap-2"><Edit2 size={16} /> Edit</button>
          {canDeleteStudent && (
            <button
              onClick={() => { setDeleteConfirmationText(''); setConfirmDelete(true); }}
              disabled={deleteStudentMut.isPending}
              className="btn-danger flex items-center gap-2"
            >
              <Trash2 size={16} /> Delete
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Profile card */}
        <div className="card flex flex-col items-center py-8 gap-4">
          <StudentPhotoEditor
            studentName={student.name}
            photoUrl={student.photo_url}
            uploadPath={`/students/${student.id}/photo`}
            invalidateQueryKey={['student', id]}
          />
          <div className="text-center">
            <h3 className="text-xl font-bold">{student.name}</h3>
            <p className="text-gray-500 text-sm">{(student as any).username}</p>
            {student.chest_number && <span className="badge badge-amber mt-2 text-sm px-3 py-1">Chest: {formatChestNumber(student.chest_number)}</span>}
          </div>
          <div className="w-full border-t pt-4 space-y-2 text-sm">
            <div className="flex justify-between gap-3"><span className="text-gray-500 shrink-0">PRN</span><span className="font-mono font-medium text-right break-all">{student.prn || '-'}</span></div>
            <div className="flex justify-between gap-3"><span className="text-gray-500 shrink-0">Department</span><span className="font-medium text-right break-words">{student.department_name || student.department_code} {student.division} {student.branch_code ? `(${student.branch_code})` : ''}</span></div>
            <div className="flex justify-between gap-3"><span className="text-gray-500 shrink-0">Semester</span><span className="font-medium text-right">Semester {student.semester}</span></div>
            <div className="flex justify-between gap-3"><span className="text-gray-500 shrink-0">Gender</span><span className="font-medium capitalize text-right">{student.gender || '-'}</span></div>

            <div className="flex justify-between gap-3"><span className="text-gray-500 shrink-0">Phone</span><span className="font-medium text-right break-all">{student.phone || '-'}</span></div>
            <div className="flex justify-between gap-3"><span className="text-gray-500 shrink-0">Email</span><span className="font-medium text-right break-all">{student.email || '-'}</span></div>
            <div className="flex justify-between gap-3 border-t pt-2"><span className="text-gray-500 shrink-0">Total Points</span><span className="font-bold text-indigo-600 text-lg">{(student as any).total_points || 0}</span></div>
            {(student as any).rank && <div className="flex justify-between gap-3"><span className="text-gray-500 shrink-0">Rank</span><span className="font-bold">#{(student as any).rank}</span></div>}
          </div>
        </div>

        <div className="lg:col-span-2 space-y-6">
          {/* Active Registrations */}
          <div className="card">
            <h3 className="font-bold text-lg mb-4">Registrations</h3>
            {activeRegs.length ? (
              <div className="table-container">
                <table className="table">
                  <thead><tr><th>Event</th><th>Category</th><th>Date</th><th>Status</th></tr></thead>
                  <tbody>
                    {activeRegs.map((r: any) => (
                      <tr key={r.id}>
                        <td className="font-medium">{r.event_name}</td>
                        <td><span className="badge badge-gray">{r.category_name}</span></td>
                        <td className="text-sm text-gray-500">{r.date ? new Date(r.date).toLocaleDateString() : '-'}</td>
                        <td><StatusBadge status={r.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="text-gray-500 text-sm">No active registrations.</p>}
          </div>

          {/* Cancelled/Withdrawn Registrations */}
          {cancelledRegs.length > 0 && (
            <div className="card">
              <h3 className="font-bold text-lg mb-4 text-gray-500">Cancelled / Withdrawn</h3>
              <div className="table-container">
                <table className="table">
                  <thead><tr><th>Event</th><th>Category</th><th>Date</th><th>Status</th></tr></thead>
                  <tbody>
                    {cancelledRegs.map((r: any) => (
                      <tr key={r.id} className="text-gray-400">
                        <td className="font-medium">{r.event_name}</td>
                        <td><span className="badge badge-gray">{r.category_name}</span></td>
                        <td className="text-sm">{r.date ? new Date(r.date).toLocaleDateString() : '-'}</td>
                        <td><StatusBadge status={r.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Results */}
          <div className="card">
            <h3 className="font-bold text-lg mb-4">Results</h3>
            {results.length ? (
              <div className="space-y-2">
                {results.map((r: any, i: number) => (
                  <div key={i} className="flex items-center justify-between gap-3 p-3 bg-gray-50 rounded-lg border">
                    <div className="min-w-0">
                      <p className="font-medium break-words">{r.event_name}</p>
                      <p className="text-xs text-gray-500">Score: {r.score != null ? Number(r.score).toFixed(2) : '-'}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-bold text-lg">{r.position} {getMedalEmoji(r.position)}</p>
                      <p className="text-xs font-bold text-indigo-600">+{r.points} pts</p>
                    </div>
                  </div>
                ))}
              </div>
            ) : <p className="text-gray-500 text-sm">No results yet.</p>}
          </div>
        </div>
      </div>

      {showEdit && <EditStudentModal student={student} onClose={() => setShowEdit(false)} />}

      {confirmReset && <PasswordResetDialog name={student.name} onClose={() => setConfirmReset(false)}
        onReset={password => resetPasswordMut.mutate(password)} pending={resetPasswordMut.isPending} />}

      <Modal
        isOpen={confirmDelete}
        onClose={() => {
          if (deleteStudentMut.isPending) return;
          setConfirmDelete(false);
          setDeleteConfirmationText('');
        }}
        title="Delete Student"
        size="sm"
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
            <p className="font-semibold">This permanently removes the selected student’s identifying information and login access.</p>
            <p className="mt-2">Historical results, certificates, registrations, attendance, and championship records will be preserved with the student anonymized.</p>
            <p className="mt-2 font-semibold">{student.name} · PRN {student.prn || '—'}</p>
          </div>
          <div>
            <label htmlFor="student-detail-delete-confirmation" className="form-label">Type DELETE to confirm</label>
            <input
              id="student-detail-delete-confirmation"
              className="form-input"
              value={deleteConfirmationText}
              onChange={event => setDeleteConfirmationText(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              disabled={deleteStudentMut.isPending}
            />
          </div>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => { setConfirmDelete(false); setDeleteConfirmationText(''); }}
              disabled={deleteStudentMut.isPending}
              className="btn-secondary flex-1"
            >Cancel</button>
            <button
              type="button"
              onClick={() => {
                if (deleteConfirmationText === 'DELETE' && !deleteStudentMut.isPending) deleteStudentMut.mutate();
              }}
              disabled={deleteConfirmationText !== 'DELETE' || deleteStudentMut.isPending}
              className="btn-danger flex-1"
            >{deleteStudentMut.isPending ? 'Deleting...' : 'Delete Student'}</button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
