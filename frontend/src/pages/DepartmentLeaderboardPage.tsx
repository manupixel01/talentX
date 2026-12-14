import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Trophy, Award, Users, ArrowLeft, Medal, Shield, FileSpreadsheet, Download } from 'lucide-react';
import api from '../lib/api';
import { LoadingSpinner } from '../components/ui/LoadingSpinner';
import { exportToExcel, exportToPDF } from '../lib/exportUtils';
import { getMedalEmoji, formatDate, formatChestNumber } from '../lib/utils';

export function DepartmentLeaderboardPage() {
  const [academicYear, setAcademicYear] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [eventId, setEventId] = useState('');
  const [selectedDept, setSelectedDept] = useState<string | null>(null);

  const { data: filters } = useQuery({
    queryKey: ['dept-leaderboard-filters'],
    queryFn: async () => (await api.get('/points/departments/filters')).data,
  });

  const { data: leaderboard, isLoading, isError, refetch } = useQuery({
    queryKey: ['dept-leaderboard', academicYear, categoryId, eventId],
    queryFn: async () => (await api.get('/points/departments', {
      params: {
        academic_year: academicYear || undefined,
        category_id: categoryId || undefined,
        event_id: eventId || undefined,
      }
    })).data as any[],
  });

  const { data: deptDetail, isLoading: detailLoading, isError: detailError, refetch: refetchDetail } = useQuery({
    queryKey: ['dept-detail', selectedDept, academicYear],
    queryFn: async () => (await api.get(`/points/departments/${selectedDept}`, {
      params: { academic_year: academicYear || undefined }
    })).data,
    enabled: !!selectedDept,
  });

  if (selectedDept) {
    if (detailLoading) return <LoadingSpinner />;
    if (detailError || !deptDetail) return (
      <div className="card text-center py-8 space-y-3">
        <p className="text-red-600 font-medium">Unable to load department details.</p>
        <div className="flex justify-center gap-2">
          <button type="button" onClick={() => setSelectedDept(null)} className="btn-secondary btn-sm">Back</button>
          <button type="button" onClick={() => refetchDetail()} className="btn-primary btn-sm">Retry</button>
        </div>
      </div>
    );
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" aria-label="Back to leaderboard" onClick={() => setSelectedDept(null)} className="p-2 bg-white border rounded-lg hover:bg-gray-50 shrink-0">
            <ArrowLeft size={18} />
          </button>
          <div className="min-w-0 flex-1">
            <h2 className="text-xl sm:text-2xl font-bold text-gray-900 break-words">{deptDetail.department_name} ({deptDetail.department_code})</h2>
            <p className="text-sm text-gray-500">Detailed department Arts & Sports performance{academicYear ? ` · ${academicYear}` : ''}</p>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="card">
            <p className="text-xs font-medium text-gray-500">Total Points</p>
            <p className="text-3xl font-bold text-indigo-600 mt-1">{deptDetail.total_points}</p>
          </div>
          <div className="card">
            <p className="text-xs font-medium text-gray-500">Arts Points</p>
            <p className="text-3xl font-bold text-purple-600 mt-1">{deptDetail.arts_points}</p>
          </div>
          <div className="card">
            <p className="text-xs font-medium text-gray-500">Sports Points</p>
            <p className="text-3xl font-bold text-emerald-600 mt-1">{deptDetail.sports_points}</p>
            <p className="text-xs text-gray-400 mt-1">Events: {deptDetail.sports_event_points} · Tournaments: {deptDetail.tournament_points}</p>
          </div>
          <div className="card">
            <p className="text-xs font-medium text-gray-500">Medals Won</p>
            <p className="text-xl font-bold text-amber-600 mt-1">
              🥇 {deptDetail.first_places} · 🥈 {deptDetail.second_places} · 🥉 {deptDetail.third_places}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="card space-y-3">
            <h3 className="font-bold text-lg text-gray-900">Top Students</h3>
            <div className="table-container">
              <table className="table">
                <thead><tr><th>#</th><th>Student</th><th>Chest #</th><th>Arts</th><th>Sports</th><th>Total</th></tr></thead>
                <tbody>
                  {deptDetail.topStudents?.map((s: any, idx: number) => (
                    <tr key={s.student_id}>
                      <td className="font-bold">#{idx + 1}</td>
                      <td className="font-medium">{s.student_name}</td>
                      <td className="font-mono text-xs">{formatChestNumber(s.chest_number) || '-'}</td>
                      <td className="text-purple-700">{s.arts_points}</td>
                      <td className="text-emerald-700">{s.sports_points}</td>
                      <td className="font-bold text-indigo-700">{s.total_points}</td>
                    </tr>
                  ))}
                  {!deptDetail.topStudents?.length && <tr><td colSpan={6} className="text-center py-4 text-gray-500">No students found.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card space-y-3">
            <h3 className="font-bold text-lg text-gray-900">Department Sports Teams</h3>
            <div className="table-container">
              <table className="table">
                <thead><tr><th>Team</th><th>Sport</th><th>Captain</th><th>Players</th><th>Pts / Wins</th></tr></thead>
                <tbody>
                  {deptDetail.teams?.map((t: any) => (
                    <tr key={t.id}>
                      <td className="font-medium">{t.name}</td>
                      <td><span className="badge badge-indigo">{t.sport}</span></td>
                      <td>{t.captain_name}</td>
                      <td>{t.member_count}</td>
                      <td className="font-semibold">{t.tournament_points} pts ({t.tournament_wins}W)</td>
                    </tr>
                  ))}
                  {!deptDetail.teams?.length && <tr><td colSpan={5} className="text-center py-4 text-gray-500">No active teams yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div className="card space-y-3">
          <h3 className="font-bold text-lg text-gray-900">Finalized Achievements & Podium Finishes</h3>
          <div className="table-container">
            <table className="table">
              <thead><tr><th>Pos</th><th>Student</th><th>Event</th><th>Category</th><th>Points</th><th>Finalized</th></tr></thead>
              <tbody>
                {deptDetail.achievements?.map((a: any) => (
                  <tr key={a.id}>
                    <td className="font-bold">{getMedalEmoji(a.position)} #{a.position}</td>
                    <td className="font-medium">{a.student_name} <span className="text-xs text-gray-400">({formatChestNumber(a.chest_number) || '-'})</span></td>
                    <td>{a.event_name}</td>
                    <td><span className="badge badge-gray">{a.category_name}</span></td>
                    <td className="font-bold text-indigo-600">+{a.points_awarded}</td>
                    <td className="text-xs text-gray-500">{formatDate(a.finalized_at)}</td>
                  </tr>
                ))}
                {!deptDetail.achievements?.length && <tr><td colSpan={6} className="text-center py-6 text-gray-500">No finalized podium results yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  const rows = leaderboard || [];
  const topThree = rows.slice(0, 3);
  const exportCols = [
    { header: 'Rank', key: 'rank' },
    { header: 'Code', key: 'department_code' },
    { header: 'Department', key: 'department_name' },
    { header: 'Arts Pts', key: 'arts_points' },
    { header: 'Sports Pts', key: 'sports_points' },
    { header: 'Total Pts', key: 'total_points' },
    { header: 'Participation', key: 'participation_count' },
    { header: 'Achievements', key: 'achievements_count' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-gray-900">Department Leaderboard</h2>
          <p className="text-sm text-gray-500 mt-0.5">Live college-wide rankings separated by Arts and Sports points.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => exportToExcel(rows, exportCols, 'department_leaderboard')} disabled={!rows.length} className="btn-secondary btn-sm">
            <FileSpreadsheet size={15} /> Excel
          </button>
          <button type="button" onClick={() => exportToPDF(rows, exportCols, 'department_leaderboard', 'College Department Leaderboard')} disabled={!rows.length} className="btn-primary btn-sm">
            <Download size={15} /> PDF
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="card !p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label htmlFor="leaderboard-year" className="block text-xs font-semibold text-gray-600 mb-1">Academic Year</label>
          <select id="leaderboard-year" value={academicYear} onChange={e => setAcademicYear(e.target.value)} className="form-input">
            <option value="">All Academic Years</option>
            {(filters?.years || []).map((y: string) => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="leaderboard-category" className="block text-xs font-semibold text-gray-600 mb-1">Category</label>
          <select id="leaderboard-category" value={categoryId} onChange={e => { setCategoryId(e.target.value); setEventId(''); }} className="form-input">
            <option value="">All Categories (Arts + Sports)</option>
            {(filters?.categories || []).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="leaderboard-event" className="block text-xs font-semibold text-gray-600 mb-1">Event</label>
          <select id="leaderboard-event" value={eventId} onChange={e => setEventId(e.target.value)} className="form-input">
            <option value="">All Events</option>
            {(filters?.events || [])
              .filter((ev: any) => !categoryId || String(ev.category_id) === String(categoryId))
              .map((ev: any) => <option key={ev.id} value={ev.id}>{ev.name} ({ev.category_name})</option>)}
          </select>
        </div>
      </div>

      {isLoading ? (
        <LoadingSpinner />
      ) : isError ? (
        <div className="card text-center py-8">
          <p className="text-red-600 mb-3">Unable to load department leaderboard.</p>
          <button type="button" onClick={() => refetch()} className="btn-primary">Retry</button>
        </div>
      ) : (
        <>
          {/* Top-Performing Departments */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {topThree.map((dept) => (
              <button
                key={dept.department_code}
                type="button"
                onClick={() => setSelectedDept(dept.department_code)}
                className={`card text-left hover:border-indigo-300 transition-all ${
                  dept.rank === 1 ? 'border-amber-300 bg-amber-50/40' : dept.rank === 2 ? 'border-slate-300 bg-slate-50/40' : 'border-orange-200 bg-orange-50/30'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-2xl">{getMedalEmoji(dept.rank) || '🥉'}</span>
                  <span className="badge badge-indigo font-bold">Rank #{dept.rank}</span>
                </div>
                <h3 className="font-bold text-lg text-gray-900 mt-2">{dept.department_code}</h3>
                <p className="text-xs text-gray-500 truncate">{dept.department_name}</p>
                <div className="mt-4 flex items-baseline justify-between">
                  <span className="text-2xl font-bold text-indigo-700">{dept.total_points} pts</span>
                  <span className="text-xs text-gray-600">Arts {dept.arts_points} · Sports {dept.sports_points}</span>
                </div>
              </button>
            ))}
          </div>

          {/* Mobile cards */}
          <div className="md:hidden space-y-3">
            {rows.map(d => (
              <div
                key={d.department_code}
                role="button"
                tabIndex={0}
                onClick={() => setSelectedDept(d.department_code)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedDept(d.department_code); } }}
                className="card space-y-2 cursor-pointer hover:border-indigo-300 transition-colors"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-gray-900">#{d.rank} · {d.department_code}</span>
                  <span className="text-lg font-bold text-indigo-600">{d.total_points} pts</span>
                </div>
                <p className="text-xs text-gray-500">{d.department_name}</p>
                <div className="grid grid-cols-2 gap-2 text-xs text-gray-600 pt-2 border-t border-gray-100">
                  <span>Arts Points: <strong className="text-purple-700">{d.arts_points}</strong></span>
                  <span>Sports Points: <strong className="text-emerald-700">{d.sports_points}</strong></span>
                  <span>Participation: <strong>{d.participation_count}</strong></span>
                  <span>Achievements: <strong>{d.achievements_count}</strong></span>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop table */}
          <div className="hidden md:block card !p-0">
            <div className="table-container border-0 rounded-none">
              <table className="table">
                <thead>
                  <tr>
                    <th>Rank</th><th>Department</th><th>Students</th><th>Participation</th>
                    <th>Arts Points</th><th>Sports Points</th><th>Achievements</th><th className="bg-indigo-50 text-indigo-900">Total Points</th><th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(d => (
                    <tr key={d.department_code} className={d.rank === 1 ? 'bg-amber-50/40' : ''}>
                      <td className="font-bold">#{d.rank}</td>
                      <td>
                        <div className="font-semibold text-gray-900">{d.department_code}</div>
                        <div className="text-xs text-gray-500">{d.department_name}</div>
                      </td>
                      <td><span className="inline-flex items-center gap-1"><Users size={13} /> {d.student_count}</span></td>
                      <td>{d.participation_count} <span className="text-xs text-gray-400">({d.event_registrations} regs, {d.team_count} teams)</span></td>
                      <td className="font-semibold text-purple-700">{d.arts_points}</td>
                      <td className="font-semibold text-emerald-700">
                        {d.sports_points}
                        {d.tournament_points > 0 && <span className="block text-[11px] text-gray-400">Incl. {d.tournament_points} tourney pts</span>}
                      </td>
                      <td>
                        <span className="inline-flex items-center gap-1 text-xs">
                          <Medal size={13} className="text-amber-600" /> {d.medals_count}
                          {d.tournament_wins > 0 && <span className="ml-1 inline-flex items-center gap-0.5 text-amber-700 font-semibold"><Trophy size={12} /> {d.tournament_wins}</span>}
                        </span>
                      </td>
                      <td className="font-bold text-lg text-indigo-700">{d.total_points}</td>
                      <td>
                        <button type="button" onClick={() => setSelectedDept(d.department_code)} className="btn-secondary btn-sm">
                          <Award size={13} /> View
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
