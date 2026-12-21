import { StaggerGroup } from '../motion/Transitions';
import { useReducedMotion } from 'framer-motion';
import React, { useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  Users,
  UserCheck,
  Building2,
  Music,
  Trophy,
  ClipboardList,
  Shield,
  Award,
  TrendingUp,
  TrendingDown,
  Minus,
  Filter,
  RotateCcw,
  Download,
  FileText,
  BarChart3,
  AlertCircle,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import api from '../../lib/api';
import { exportToCSV, exportToPDF } from '../../lib/exportUtils';
import toast from 'react-hot-toast';

const CHART_COLORS = ['var(--tx-chart-indigo)', 'var(--tx-chart-emerald)', 'var(--tx-chart-amber)', 'var(--tx-chart-violet)', 'var(--tx-chart-cyan)', 'var(--tx-chart-pink)', 'var(--tx-chart-red)', 'var(--tx-chart-orange)'];

export interface AnalyticsFiltersState {
  academic_year: string;
  month: string;
  department: string;
  category: 'all' | 'arts' | 'sports';
}

interface ComparisonMetric {
  value: number;
  currentMonth: number;
  previousMonth: number;
  delta: number;
  changePercent: number;
}

type AnalyticsTab = 'all' | 'students' | 'arts' | 'sports' | 'tutors' | 'reports';

function AnalyticsSkeleton() {
  return (
    <div className="space-y-6 animate-pulse" aria-label="Loading analytics">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="card h-28 bg-gray-100/80 border border-gray-200/70" />
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="card h-72 bg-gray-100/80 border border-gray-200/70" />
        <div className="card h-72 bg-gray-100/80 border border-gray-200/70" />
      </div>
    </div>
  );
}

function EmptyChartState({ message }: { message: string }) {
  return (
    <div className="h-full flex flex-col items-center justify-center text-center text-gray-400 px-4">
      <BarChart3 size={28} className="mb-2 opacity-40" />
      <p className="text-sm">{message}</p>
    </div>
  );
}

function OverviewMetricCard({
  label,
  metric,
  icon: Icon,
  accent,
  subtitle,
  showMoM = true,
}: {
  label: string;
  metric?: ComparisonMetric;
  icon: any;
  accent: string;
  subtitle?: string;
  showMoM?: boolean;
}) {
  const val = metric?.value ?? 0;
  const delta = metric?.delta ?? 0;
  const pct = metric?.changePercent ?? 0;

  return (
    <div className="card flex flex-col justify-between gap-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-medium text-gray-500 truncate">{label}</p>
          <p className="text-2xl sm:text-3xl font-bold text-gray-900 mt-1">{val}</p>
        </div>
        <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${accent}`}>
          <Icon size={20} />
        </div>
      </div>

      {showMoM && metric ? (
        <div className="flex items-center justify-between gap-2 text-xs pt-2 border-t border-gray-100">
          <span
            className={`inline-flex items-center gap-1 font-semibold ${
              delta > 0 ? 'text-emerald-600' : delta < 0 ? 'text-red-600' : 'text-gray-500'
            }`}
          >
            {delta > 0 ? <TrendingUp size={13} /> : delta < 0 ? <TrendingDown size={13} /> : <Minus size={13} />}
            {delta > 0 ? `+${delta}` : delta} this mo ({delta >= 0 && pct > 0 ? `+${pct}%` : `${pct}%`})
          </span>
          <span className="text-gray-400 shrink-0">prev: {metric.previousMonth}</span>
        </div>
      ) : (
        <div className="text-xs text-gray-400 pt-2 border-t border-gray-100">{subtitle || 'Active count'}</div>
      )}
    </div>
  );
}

export function AdminAnalyticsSection() {
  const reducedMotion = useReducedMotion();
  const [filters, setFilters] = useState<AnalyticsFiltersState>({
    academic_year: '',
    month: '',
    department: '',
    category: 'all',
  });
  const [activeTab, setActiveTab] = useState<AnalyticsTab>('all');

  const { data: filterOptions } = useQuery({
    queryKey: ['adminAnalyticsFilters'],
    queryFn: async () => (await api.get('/dashboard/admin-analytics/filters')).data,
  });

  const cleanParams = useMemo(() => {
    const out: Record<string, string> = {};
    if (filters.academic_year) out.academic_year = filters.academic_year;
    if (filters.month) out.month = filters.month;
    if (filters.department) out.department = filters.department;
    if (filters.category && filters.category !== 'all') out.category = filters.category;
    return out;
  }, [filters]);

  const {
    data,
    isLoading,
    isFetching,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['adminAnalytics', cleanParams],
    queryFn: async () => (await api.get('/dashboard/admin-analytics', { params: cleanParams })).data,
    placeholderData: keepPreviousData,
  });

  const filterSummaryText = useMemo(() => {
    const parts: string[] = [];
    if (filters.academic_year) parts.push(`Year: ${filters.academic_year}`);
    if (filters.month) parts.push(`Month: ${filters.month}`);
    if (filters.department) parts.push(`Dept: ${filters.department}`);
    if (filters.category !== 'all') parts.push(`Category: ${filters.category}`);
    return parts.length ? parts.join(' | ') : 'All records';
  }, [filters]);

  const hasActiveFilters = Boolean(
    filters.academic_year || filters.month || filters.department || filters.category !== 'all'
  );

  const resetFilters = () => {
    setFilters({ academic_year: '', month: '', department: '', category: 'all' });
  };

  const handleExportDeptCSV = () => {
    const rows = data?.reports?.departmentParticipation || [];
    if (!rows.length) {
      toast.error('No department participation data to export');
      return;
    }
    exportToCSV(
      rows,
      [
        { header: 'Rank', key: 'rank' },
        { header: 'Department Code', key: 'department_code' },
        { header: 'Department Name', key: 'department_name' },
        { header: 'Total Students', key: 'total_students' },
        { header: 'Active Students', key: 'active_students' },
        { header: 'Participating Students', key: 'participating_students' },
        { header: 'Participation Rate (%)', key: 'participation_rate' },
        { header: 'Event Registrations', key: 'registrations_count' },
        { header: 'Arts Registrations', key: 'arts_registrations' },
        { header: 'Sports Registrations', key: 'sports_registrations' },
        { header: 'Sports Teams', key: 'sports_teams' },
        { header: 'Active Tutors', key: 'active_tutors' },
        { header: 'Finalized Points', key: 'total_points' },
      ],
      'Department_Analytics_Report'
    );
    toast.success('Department analytics CSV exported');
  };

  const handleExportDeptPDF = () => {
    const rows = data?.reports?.departmentParticipation || [];
    if (!rows.length) {
      toast.error('No department participation data to export');
      return;
    }
    exportToPDF(
      rows,
      [
        { header: 'Rank', key: 'rank' },
        { header: 'Dept', key: 'department_code' },
        { header: 'Students', key: 'total_students' },
        { header: 'Participants', key: 'participating_students' },
        { header: 'Rate %', key: 'participation_rate' },
        { header: 'Regs', key: 'registrations_count' },
        { header: 'Teams', key: 'sports_teams' },
        { header: 'Points', key: 'total_points' },
      ],
      'Department_Analytics_Report',
      'Department Participation Analytics Report',
      filterSummaryText
    );
    toast.success('Department analytics PDF downloaded');
  };

  const handleExportEventCSV = () => {
    const rows = data?.reports?.eventRegistrations || [];
    if (!rows.length) {
      toast.error('No event registration data to export');
      return;
    }
    exportToCSV(
      rows,
      [
        { header: 'Event Name', key: 'event_name' },
        { header: 'Category', key: 'category_name' },
        { header: 'Academic Year', key: 'academic_year' },
        { header: 'Date', key: 'date' },
        { header: 'Status', key: 'status' },
        { header: 'Registrations', key: 'registrations_count' },
        { header: 'Unique Participants', key: 'unique_participants' },
        { header: 'Max Capacity', key: 'max_participants' },
        { header: 'Fill Rate (%)', key: 'fill_rate' },
      ],
      'Event_Registration_Analytics'
    );
    toast.success('Event registration analytics CSV exported');
  };

  const handleExportEventPDF = () => {
    const rows = data?.reports?.eventRegistrations || [];
    if (!rows.length) {
      toast.error('No event registration data to export');
      return;
    }
    exportToPDF(
      rows,
      [
        { header: 'Event', key: 'event_name' },
        { header: 'Category', key: 'category_name' },
        { header: 'Year', key: 'academic_year' },
        { header: 'Status', key: 'status' },
        { header: 'Regs', key: 'registrations_count' },
        { header: 'Unique', key: 'unique_participants' },
        { header: 'Capacity', key: 'max_participants' },
        { header: 'Fill %', key: 'fill_rate' },
      ],
      'Event_Registration_Analytics',
      'Event-Wise Registration Analytics Report',
      filterSummaryText
    );
    toast.success('Event registration analytics PDF downloaded');
  };

  const accountPieData = useMemo(() => {
    const st = data?.studentAnalytics?.accountStatus;
    if (!st) return [];
    return [
      { name: 'Active Accounts', value: Number(st.active || 0) },
      { name: 'Inactive Accounts', value: Number(st.inactive || 0) },
    ].filter((d) => d.value > 0);
  }, [data]);

  const sportsActivityPieData = useMemo(() => {
    return (data?.sportsAnalytics?.popularActivities || []).slice(0, 8).map((a: any) => ({
      name: a.activity_name,
      value: Number(a.participants_count || a.team_count || 0),
    })).filter((d: any) => d.value > 0);
  }, [data]);

  const overview = data?.overview;
  const showSection = (tab: AnalyticsTab) => activeTab === 'all' || activeTab === tab;

  return (
    <section className="space-y-6 animate-fade-in" aria-label="Admin Analytics Section">
      {/* Header & Exports */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h3 className="text-xl font-bold text-gray-900">Analytics &amp; Insights</h3>
          <p className="text-sm text-gray-500">
            Real-time metrics across students, arts events, sports teams, tournaments, and tutors
            {overview?.referenceMonth ? ` · Comparing ${overview.referenceMonth} vs ${overview.previousMonth}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportDeptCSV}
            disabled={!data}
            className="btn-secondary btn-sm flex items-center gap-1.5 disabled:opacity-50"
          >
            <Download size={14} /> Dept CSV
          </button>
          <button
            type="button"
            onClick={handleExportDeptPDF}
            disabled={!data}
            className="btn-secondary btn-sm flex items-center gap-1.5 disabled:opacity-50"
          >
            <FileText size={14} /> Dept PDF
          </button>
          <button
            type="button"
            onClick={handleExportEventCSV}
            disabled={!data}
            className="btn-secondary btn-sm flex items-center gap-1.5 disabled:opacity-50"
          >
            <Download size={14} /> Events CSV
          </button>
          <button
            type="button"
            onClick={handleExportEventPDF}
            disabled={!data}
            className="btn-primary btn-sm flex items-center gap-1.5 disabled:opacity-50"
          >
            <FileText size={14} /> Events PDF
          </button>
        </div>
      </div>

      {/* Filters Bar */}
      <div className="card animate-sheet-up">
        <div className="flex items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-gray-700">
            <Filter size={15} className="text-indigo-600" />
            Analytics Filters
            {isFetching && !isLoading && (
              <span className="text-xs font-normal text-indigo-600 ml-2">Updating…</span>
            )}
          </div>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 inline-flex items-center gap-1"
            >
              <RotateCcw size={12} /> Reset Filters
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label htmlFor="analytics-filter-year" className="form-label">Academic Year</label>
            <select
              id="analytics-filter-year"
              value={filters.academic_year}
              onChange={(e) => setFilters((prev) => ({ ...prev, academic_year: e.target.value }))}
              className="form-input bg-white"
            >
              <option value="">All Academic Years</option>
              {(filterOptions?.academicYears || []).map((yr: string) => (
                <option key={yr} value={yr}>{yr}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="analytics-filter-month" className="form-label">Month</label>
            <select
              id="analytics-filter-month"
              value={filters.month}
              onChange={(e) => setFilters((prev) => ({ ...prev, month: e.target.value }))}
              className="form-input bg-white"
            >
              <option value="">All Months</option>
              {(filterOptions?.months || []).map((m: any) => (
                <option key={m.value} value={m.value}>{m.label}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="analytics-filter-dept" className="form-label">Department</label>
            <select
              id="analytics-filter-dept"
              value={filters.department}
              onChange={(e) => setFilters((prev) => ({ ...prev, department: e.target.value }))}
              className="form-input bg-white"
            >
              <option value="">All Departments</option>
              {(filterOptions?.departments || []).map((d: any) => (
                <option key={d.code} value={d.code}>{d.code} — {d.name}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="analytics-filter-category" className="form-label">Category</label>
            <select
              id="analytics-filter-category"
              value={filters.category}
              onChange={(e) =>
                setFilters((prev) => ({ ...prev, category: e.target.value as AnalyticsFiltersState['category'] }))
              }
              className="form-input bg-white"
            >
              <option value="all">All Categories (Arts &amp; Sports)</option>
              <option value="arts">Arts Only</option>
              <option value="sports">Sports &amp; Teams Only</option>
            </select>
          </div>
        </div>
      </div>

      {/* Section Tabs */}
      <div className="flex gap-2 overflow-x-auto touch-scroll pb-1">
        {(
          [
            { id: 'all', label: 'All Sections' },
            { id: 'students', label: 'Student Analytics' },
            { id: 'arts', label: 'Arts Analytics' },
            { id: 'sports', label: 'Sports Analytics' },
            { id: 'tutors', label: 'Tutor Analytics' },
            { id: 'reports', label: 'Reports & Tables' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`shrink-0 px-3.5 py-2 rounded-lg text-sm font-medium border transition-colors ${
              activeTab === tab.id
                ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {isLoading ? (
        <AnalyticsSkeleton />
      ) : isError || !data ? (
        <div className="card text-center py-10 space-y-3">
          <AlertCircle size={30} className="mx-auto text-red-500" />
          <p className="font-semibold text-gray-900">Unable to load analytics</p>
          <p className="text-sm text-gray-500">
            {(error as any)?.response?.data?.error || 'An error occurred while loading analytics metrics.'}
          </p>
          <button type="button" onClick={() => refetch()} className="btn-primary btn-sm">
            Retry
          </button>
        </div>
      ) : (
        <div className="space-y-8">
          {/* 1. Dashboard Overview Cards */}
          <StaggerGroup className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <OverviewMetricCard
              label="Registered Students"
              metric={overview?.totalRegisteredStudents}
              icon={Users}
              accent="bg-indigo-50 text-indigo-600"
            />
            <OverviewMetricCard
              label="Active Tutors"
              metric={overview?.totalActiveTutors}
              icon={UserCheck}
              accent="bg-blue-50 text-blue-600"
            />
            <OverviewMetricCard
              label="Departments"
              metric={overview?.totalDepartments}
              icon={Building2}
              accent="bg-emerald-50 text-emerald-600"
              showMoM={false}
              subtitle={filters.department ? `Filtered: ${filters.department}` : 'Active departments'}
            />
            <OverviewMetricCard
              label="Total Participants"
              metric={overview?.totalParticipants}
              icon={Award}
              accent="bg-violet-50 text-violet-600"
            />
            <OverviewMetricCard
              label="Arts Events"
              metric={overview?.totalArtsEvents}
              icon={Music}
              accent="bg-purple-50 text-purple-600"
            />
            <OverviewMetricCard
              label="Sports Events"
              metric={overview?.totalSportsEvents}
              icon={Trophy}
              accent="bg-amber-50 text-amber-600"
            />
            <OverviewMetricCard
              label="Event Registrations"
              metric={overview?.totalEventRegistrations}
              icon={ClipboardList}
              accent="bg-cyan-50 text-cyan-600"
            />
            <OverviewMetricCard
              label="Sports Teams"
              metric={overview?.totalSportsTeams}
              icon={Shield}
              accent="bg-emerald-50 text-emerald-700"
            />
          </StaggerGroup>

          {/* 2. Student Analytics */}
          {showSection('students') && (
            <div className="space-y-4">
              <h4 className="text-lg font-bold text-gray-900">Student Analytics</h4>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="card lg:col-span-2">
                  <h5 className="font-semibold text-gray-800 mb-4">Total vs Participating Students by Department</h5>
                  <div className="h-72">
                    {data.studentAnalytics?.byDepartment?.length ? (
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={data.studentAnalytics.byDepartment} margin={{ top: 10, right: 12, left: -12, bottom: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} />
                          <XAxis dataKey="department_code" tick={{ fontSize: 12 }} />
                          <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                          <Tooltip />
                          <Legend />
                          <Bar isAnimationActive={!reducedMotion} dataKey="total_students" name="Total Students" fill="var(--tx-chart-indigo)" radius={[4, 4, 0, 0]} />
                          <Bar isAnimationActive={!reducedMotion} dataKey="participating_students" name="Participating Students" fill="var(--tx-chart-emerald)" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    ) : (
                      <EmptyChartState message="No student department records match the selected filters." />
                    )}
                  </div>
                </div>

                <div className="card">
                  <h5 className="font-semibold text-gray-800 mb-4">Student Account Status</h5>
                  <div className="h-56">
                    {accountPieData.length ? (
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            isAnimationActive={!reducedMotion}
                            data={accountPieData}
                            dataKey="value"
                            nameKey="name"
                            cx="50%"
                            cy="50%"
                            innerRadius={48}
                            outerRadius={78}
                            paddingAngle={3}
                            label
                          >
                            <Cell fill="var(--tx-chart-emerald)" />
                            <Cell fill="var(--tx-chart-red)" />
                          </Pie>
                          <Tooltip />
                        </PieChart>
                      </ResponsiveContainer>
                    ) : (
                      <EmptyChartState message="No student accounts match the current filters." />
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-3 border-t border-gray-100 text-xs">
                    <div className="bg-emerald-50 text-emerald-700 rounded-lg p-2 text-center">
                      <p className="font-bold text-base">{data.studentAnalytics?.accountStatus?.active ?? 0}</p>
                      <p>Active</p>
                    </div>
                    <div className="bg-red-50 text-red-700 rounded-lg p-2 text-center">
                      <p className="font-bold text-base">{data.studentAnalytics?.accountStatus?.inactive ?? 0}</p>
                      <p>Inactive</p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="card">
                  <h5 className="font-semibold text-gray-800 mb-4">Student &amp; Registration Trends Over Time</h5>
                  <div className="h-64">
                    {data.studentAnalytics?.registrationTrends?.length ? (
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={data.studentAnalytics.registrationTrends} margin={{ top: 10, right: 12, left: -12, bottom: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} />
                          <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                          <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                          <Tooltip />
                          <Legend />
                          <Line isAnimationActive={!reducedMotion} type="monotone" dataKey="student_signups" name="Student Signups" stroke="var(--tx-chart-indigo)" strokeWidth={2.5} dot={{ r: 3 }} />
                          <Line isAnimationActive={!reducedMotion} type="monotone" dataKey="event_registrations" name="Event Registrations" stroke="var(--tx-chart-emerald)" strokeWidth={2.5} dot={{ r: 3 }} />
                        </LineChart>
                      </ResponsiveContainer>
                    ) : (
                      <EmptyChartState message="No registration trend data available yet." />
                    )}
                  </div>
                </div>

                <div className="card">
                  <h5 className="font-semibold text-gray-800 mb-4">Most Active Departments</h5>
                  {data.studentAnalytics?.mostActiveDepartments?.length ? (
                    <div className="space-y-3">
                      {data.studentAnalytics.mostActiveDepartments.slice(0, 6).map((dept: any) => (
                        <div key={dept.department_code} className="space-y-1">
                          <div className="flex items-center justify-between text-sm">
                            <span className="font-medium text-gray-900">
                              <span className="badge badge-amber mr-2">#{dept.rank}</span>
                              {dept.department_code} · {dept.department_name}
                            </span>
                            <span className="text-xs font-semibold text-indigo-600">
                              {dept.participating_students}/{dept.total_students} ({dept.participation_rate}%)
                            </span>
                          </div>
                          <div className="w-full h-2 bg-gray-100 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-indigo-600 rounded-full transition-all duration-500"
                              style={{ width: `${Math.min(100, dept.participation_rate || 0)}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-gray-500 py-6 text-center">No active department data.</p>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 3. Arts Analytics */}
          {showSection('arts') && (
            <div className="space-y-4">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <h4 className="text-lg font-bold text-gray-900">Arts Analytics</h4>
                <span className="text-xs text-gray-500">
                  {data.artsAnalytics?.totalEvents ?? 0} Arts Events · {data.artsAnalytics?.totalRegistrations ?? 0} Registrations
                </span>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="card">
                  <h5 className="font-semibold text-gray-800 mb-4">Department-Wise Arts Participation</h5>
                  <div className="h-64">
                    {data.artsAnalytics?.departmentParticipation?.length ? (
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={data.artsAnalytics.departmentParticipation} margin={{ top: 10, right: 12, left: -12, bottom: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} />
                          <XAxis dataKey="department_code" tick={{ fontSize: 12 }} />
                          <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                          <Tooltip />
                          <Legend />
                          <Bar isAnimationActive={!reducedMotion} dataKey="registrations_count" name="Arts Registrations" fill="var(--tx-chart-violet)" radius={[4, 4, 0, 0]} />
                          <Bar isAnimationActive={!reducedMotion} dataKey="unique_participants" name="Unique Participants" fill="var(--tx-chart-pink)" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    ) : (
                      <EmptyChartState message="No Arts participation data for selected filters." />
                    )}
                  </div>
                </div>

                <div className="card">
                  <h5 className="font-semibold text-gray-800 mb-4">Monthly Arts Participation Trends</h5>
                  <div className="h-64">
                    {data.artsAnalytics?.monthlyTrends?.length ? (
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={data.artsAnalytics.monthlyTrends} margin={{ top: 10, right: 12, left: -12, bottom: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} />
                          <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                          <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                          <Tooltip />
                          <Legend />
                          <Line isAnimationActive={!reducedMotion} type="monotone" dataKey="registrations_count" name="Registrations" stroke="var(--tx-chart-violet)" strokeWidth={2.5} />
                          <Line isAnimationActive={!reducedMotion} type="monotone" dataKey="participants_count" name="Unique Students" stroke="var(--tx-chart-pink)" strokeWidth={2.5} />
                        </LineChart>
                      </ResponsiveContainer>
                    ) : (
                      <EmptyChartState message="No monthly Arts trend data for selected filters." />
                    )}
                  </div>
                </div>
              </div>

              <div className="card">
                <h5 className="font-semibold text-gray-800 mb-4">Most Popular Arts Events</h5>
                {data.artsAnalytics?.mostPopularEvents?.length ? (
                  <div className="space-y-3">
                    {data.artsAnalytics.mostPopularEvents.map((ev: any) => (
                      <div key={ev.event_id} className="space-y-1">
                        <div className="flex items-center justify-between text-sm">
                          <span className="font-medium text-gray-900">{ev.event_name}</span>
                          <span className="text-xs font-semibold text-purple-700">
                            {ev.registrations_count} / {ev.max_participants} ({ev.fill_rate}%)
                          </span>
                        </div>
                        <div className="w-full h-2 bg-purple-100 rounded-full overflow-hidden">
                          <div className="h-full bg-purple-600 rounded-full transition-all duration-500" style={{ width: `${ev.fill_rate}%` }} />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-gray-500 py-4 text-center">No Arts events match the selected filters.</p>
                )}
              </div>
            </div>
          )}

          {/* 4. Sports Analytics */}
          {showSection('sports') && (
            <div className="space-y-4">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <h4 className="text-lg font-bold text-gray-900">Sports Analytics</h4>
                <span className="text-xs text-gray-500">
                  {data.sportsAnalytics?.totalTeams ?? 0} Active Teams · {data.sportsAnalytics?.totalParticipants ?? 0} Unique Sports Participants
                </span>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="card">
                  <h5 className="font-semibold text-gray-800 mb-4">Department-Wise Sports Team Distribution</h5>
                  <div className="h-64">
                    {data.sportsAnalytics?.departmentTeamDistribution?.length ? (
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={data.sportsAnalytics.departmentTeamDistribution} margin={{ top: 10, right: 12, left: -12, bottom: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} />
                          <XAxis dataKey="department_code" tick={{ fontSize: 12 }} />
                          <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                          <Tooltip />
                          <Legend />
                          <Bar isAnimationActive={!reducedMotion} dataKey="team_count" name="Active Teams" fill="var(--tx-chart-emerald)" radius={[4, 4, 0, 0]} />
                          <Bar isAnimationActive={!reducedMotion} dataKey="player_count" name="Accepted Players" fill="var(--tx-chart-cyan)" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    ) : (
                      <EmptyChartState message="No sports team distribution data for selected filters." />
                    )}
                  </div>
                </div>

                <div className="card">
                  <h5 className="font-semibold text-gray-800 mb-4">Most Popular Sports Activities</h5>
                  <div className="h-64">
                    {sportsActivityPieData.length ? (
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            isAnimationActive={!reducedMotion}
                            data={sportsActivityPieData}
                            dataKey="value"
                            nameKey="name"
                            cx="50%"
                            cy="50%"
                            innerRadius={45}
                            outerRadius={80}
                            label
                          >
                            {sportsActivityPieData.map((_: any, i: number) => (
                              <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                            ))}
                          </Pie>
                          <Tooltip />
                        </PieChart>
                      </ResponsiveContainer>
                    ) : (
                      <EmptyChartState message="No popular sports activity data for selected filters." />
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="card">
                  <h5 className="font-semibold text-gray-800 mb-4">Sports Event Participation</h5>
                  <div className="table-container">
                    <table className="table">
                      <thead>
                        <tr><th>Event</th><th>Category</th><th>Registrations</th><th>Capacity</th></tr>
                      </thead>
                      <tbody>
                        {(data.sportsAnalytics?.eventParticipation || []).slice(0, 8).map((ev: any) => (
                          <tr key={ev.event_id}>
                            <td className="font-medium">{ev.event_name}</td>
                            <td><span className="badge badge-gray">{ev.category_name}</span></td>
                            <td className="font-semibold text-emerald-700">{ev.registrations_count}</td>
                            <td>{ev.max_participants}</td>
                          </tr>
                        ))}
                        {!data.sportsAnalytics?.eventParticipation?.length && (
                          <tr><td colSpan={4} className="text-center py-4 text-gray-500">No sports events found</td></tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="card">
                  <h5 className="font-semibold text-gray-800 mb-4">Department Tournament Rankings &amp; Results</h5>
                  <div className="table-container">
                    <table className="table">
                      <thead>
                        <tr><th>Dept</th><th>Tournaments</th><th>Titles</th><th>W-D-L</th><th>Points</th></tr>
                      </thead>
                      <tbody>
                        {(data.sportsAnalytics?.departmentRankings || []).map((r: any, idx: number) => (
                          <tr key={r.department_code}>
                            <td className="font-semibold">
                              <span className="badge badge-amber mr-1.5">#{idx + 1}</span>
                              {r.department_code}
                            </td>
                            <td>{r.tournaments_played}</td>
                            <td className="font-semibold text-amber-600">{r.titles_won}</td>
                            <td className="text-xs">{r.match_wins}-{r.match_draws}-{r.match_losses}</td>
                            <td className="font-bold text-indigo-600">{r.tournament_points}</td>
                          </tr>
                        ))}
                        {!data.sportsAnalytics?.departmentRankings?.length && (
                          <tr><td colSpan={5} className="text-center py-4 text-gray-500">No tournament rankings available</td></tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 5. Tutor Analytics */}
          {showSection('tutors') && (
            <div className="space-y-4">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <h4 className="text-lg font-bold text-gray-900">Tutor Analytics</h4>
                <span className="text-xs text-gray-500">
                  {data.tutorAnalytics?.activeTutors ?? 0} Active / {data.tutorAnalytics?.totalTutors ?? 0} Total Tutors
                </span>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="card">
                  <h5 className="font-semibold text-gray-800 mb-4">Tutors by Department</h5>
                  <div className="h-64">
                    {data.tutorAnalytics?.tutorsByDepartment?.length ? (
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={data.tutorAnalytics.tutorsByDepartment} margin={{ top: 10, right: 10, left: -15, bottom: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} />
                          <XAxis dataKey="department_code" tick={{ fontSize: 12 }} />
                          <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                          <Tooltip />
                          <Bar isAnimationActive={!reducedMotion} dataKey="tutor_count" name="Tutors" fill="var(--tx-chart-blue)" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    ) : (
                      <EmptyChartState message="No tutors match the selected filters." />
                    )}
                  </div>
                </div>

                <div className="card lg:col-span-2">
                  <h5 className="font-semibold text-gray-800 mb-4">Tutor Department Coverage &amp; Activity</h5>
                  <div className="table-container">
                    <table className="table">
                      <thead>
                        <tr><th>Tutor</th><th>Dept</th><th>Students</th><th>Dept Teams</th><th>Dept Regs</th><th>Actions Logged</th></tr>
                      </thead>
                      <tbody>
                        {(data.tutorAnalytics?.tutors || []).map((t: any) => (
                          <tr key={t.id}>
                            <td className="font-medium">
                              {t.name}
                              {!t.is_active && <span className="ml-2 badge badge-red">Inactive</span>}
                            </td>
                            <td><span className="badge badge-indigo">{t.department_code}</span></td>
                            <td>{t.department_students}</td>
                            <td>{t.teams_managed}</td>
                            <td>{t.department_registrations}</td>
                            <td className="font-semibold text-indigo-600">{t.activity_count}</td>
                          </tr>
                        ))}
                        {!data.tutorAnalytics?.tutors?.length && (
                          <tr><td colSpan={6} className="text-center py-4 text-gray-500">No tutors found</td></tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 6. Reports & Export Section */}
          {showSection('reports') && (
            <div className="space-y-4">
              <h4 className="text-lg font-bold text-gray-900">Detailed Participation &amp; Registration Reports</h4>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="card">
                  <div className="flex items-center justify-between gap-2 mb-4 flex-wrap">
                    <h5 className="font-semibold text-gray-800">Department-Wise Participation Report</h5>
                    <div className="flex gap-2">
                      <button type="button" onClick={handleExportDeptCSV} className="btn-secondary btn-sm flex items-center gap-1">
                        <Download size={12} /> CSV
                      </button>
                      <button type="button" onClick={handleExportDeptPDF} className="btn-primary btn-sm flex items-center gap-1">
                        <FileText size={12} /> PDF
                      </button>
                    </div>
                  </div>
                  <div className="table-container">
                    <table className="table">
                      <thead>
                        <tr><th>Rank</th><th>Dept</th><th>Students</th><th>Participants</th><th>Regs</th><th>Teams</th><th>Pts</th></tr>
                      </thead>
                      <tbody>
                        {(data.reports?.departmentParticipation || []).map((d: any) => (
                          <tr key={d.department_code}>
                            <td><span className="badge badge-amber">#{d.rank}</span></td>
                            <td className="font-semibold">{d.department_code}</td>
                            <td>{d.total_students}</td>
                            <td>{d.participating_students} ({d.participation_rate}%)</td>
                            <td>{d.registrations_count}</td>
                            <td>{d.sports_teams}</td>
                            <td className="font-bold text-indigo-600">{d.total_points}</td>
                          </tr>
                        ))}
                        {!data.reports?.departmentParticipation?.length && (
                          <tr><td colSpan={7} className="text-center py-4 text-gray-500">No department data</td></tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="card">
                  <div className="flex items-center justify-between gap-2 mb-4 flex-wrap">
                    <h5 className="font-semibold text-gray-800">Event-Wise Registration Report</h5>
                    <div className="flex gap-2">
                      <button type="button" onClick={handleExportEventCSV} className="btn-secondary btn-sm flex items-center gap-1">
                        <Download size={12} /> CSV
                      </button>
                      <button type="button" onClick={handleExportEventPDF} className="btn-primary btn-sm flex items-center gap-1">
                        <FileText size={12} /> PDF
                      </button>
                    </div>
                  </div>
                  <div className="table-container">
                    <table className="table">
                      <thead>
                        <tr><th>Event</th><th>Category</th><th>Regs</th><th>Capacity</th><th>Fill %</th></tr>
                      </thead>
                      <tbody>
                        {(data.reports?.eventRegistrations || []).slice(0, 12).map((ev: any) => (
                          <tr key={ev.event_id}>
                            <td className="font-medium">{ev.event_name}</td>
                            <td><span className="badge badge-gray">{ev.category_name}</span></td>
                            <td className="font-semibold text-indigo-600">{ev.registrations_count}</td>
                            <td>{ev.max_participants}</td>
                            <td>{ev.fill_rate}%</td>
                          </tr>
                        ))}
                        {!data.reports?.eventRegistrations?.length && (
                          <tr><td colSpan={5} className="text-center py-4 text-gray-500">No events match current filters</td></tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
