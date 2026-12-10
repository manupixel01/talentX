import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Bell, Check, CheckCheck, Megaphone } from 'lucide-react';
import api from '../lib/api';
import { useAuthStore } from '../store/authStore';
import { AppNotification } from '../types';
import { LoadingSpinner } from '../components/ui/LoadingSpinner';
import { EmptyState } from '../components/ui/EmptyState';
import { Pagination } from '../components/ui/Pagination';
import { Modal } from '../components/ui/Modal';
import { formatDateTime } from '../lib/utils';
import toast from 'react-hot-toast';

export function NotificationsPage() {
  const { user } = useAuthStore();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [announceOpen, setAnnounceOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [targetRole, setTargetRole] = useState('all');
  const [departmentCode, setDepartmentCode] = useState('');

  const isAdmin = user?.role === 'admin' || user?.role === 'superadmin' || user?.role === 'owner';

  const { data, isLoading } = useQuery({
    queryKey: ['notifications-list', page, unreadOnly],
    queryFn: async () => (await api.get('/notifications', { params: { page, limit: 20, unread: unreadOnly ? 'true' : undefined } })).data,
  });

  const markReadMut = useMutation({
    mutationFn: (id: number) => api.put(`/notifications/${id}/read`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications-list'] });
      queryClient.invalidateQueries({ queryKey: ['notifications-bell'] });
    },
  });

  const markAllMut = useMutation({
    mutationFn: () => api.put('/notifications/read-all'),
    onSuccess: () => {
      toast.success('All notifications marked as read');
      queryClient.invalidateQueries({ queryKey: ['notifications-list'] });
      queryClient.invalidateQueries({ queryKey: ['notifications-bell'] });
    },
  });

  const announceMut = useMutation({
    mutationFn: async () => api.post('/notifications/announce', {
      title,
      message,
      target_role: targetRole,
      department_code: departmentCode || undefined,
    }),
    onSuccess: (res) => {
      toast.success(`Announcement sent to ${res.data.recipients} user(s)`);
      setAnnounceOpen(false);
      setTitle('');
      setMessage('');
      setTargetRole('all');
      setDepartmentCode('');
      queryClient.invalidateQueries({ queryKey: ['notifications-list'] });
      queryClient.invalidateQueries({ queryKey: ['notifications-bell'] });
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to send announcement'),
  });

  const items: AppNotification[] = data?.data ?? [];
  const total: number = data?.total ?? 0;
  const unreadCount: number = data?.unreadCount ?? 0;

  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-gray-900">Notifications</h2>
          <p className="text-sm text-gray-500 mt-0.5">{unreadCount} unread notification{unreadCount === 1 ? '' : 's'}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => { setPage(1); setUnreadOnly(v => !v); }}
            className={unreadOnly ? 'btn-primary' : 'btn-secondary'}
          >
            {unreadOnly ? 'Showing Unread' : 'Unread Only'}
          </button>
          {unreadCount > 0 && (
            <button type="button" onClick={() => markAllMut.mutate()} disabled={markAllMut.isPending} className="btn-secondary">
              <CheckCheck size={16} /> Mark All Read
            </button>
          )}
          {isAdmin && (
            <button type="button" onClick={() => setAnnounceOpen(true)} className="btn-primary">
              <Megaphone size={16} /> Send Announcement
            </button>
          )}
        </div>
      </div>

      <div className="card !p-0 overflow-hidden">
        {isLoading ? (
          <LoadingSpinner />
        ) : items.length === 0 ? (
          <div className="p-8">
            <EmptyState icon={Bell} title="No notifications" description={unreadOnly ? 'You have no unread notifications.' : 'Updates about teams, events, tournaments, and certificates will appear here.'} />
          </div>
        ) : (
          <div className="divide-y divide-gray-100">
            {items.map(n => (
              <div key={n.id} className={`p-4 sm:p-5 flex items-start justify-between gap-4 ${n.is_read ? '' : 'bg-indigo-50/40'}`}>
                <div className="flex items-start gap-3 min-w-0">
                  <span className={`mt-2 w-2.5 h-2.5 rounded-full flex-shrink-0 ${n.is_read ? 'bg-gray-300' : 'bg-indigo-600'}`} />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-semibold text-gray-900">{n.title}</p>
                      <span className="badge badge-gray uppercase text-[10px]">{n.type.replace(/_/g, ' ')}</span>
                    </div>
                    <p className="text-sm text-gray-600 mt-1">{n.message}</p>
                    <p className="text-xs text-gray-400 mt-1.5">{formatDateTime(n.created_at)}</p>
                  </div>
                </div>
                {!n.is_read && (
                  <button
                    type="button"
                    onClick={() => markReadMut.mutate(n.id)}
                    className="btn-secondary btn-sm flex-shrink-0"
                    title="Mark as read"
                  >
                    <Check size={14} /> Read
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        <Pagination page={page} total={total} limit={20} onChange={setPage} />
      </div>

      <Modal isOpen={announceOpen} onClose={() => setAnnounceOpen(false)} title="Broadcast Announcement">
        <form
          onSubmit={e => { e.preventDefault(); announceMut.mutate(); }}
          className="space-y-4"
        >
          <div>
            <label className="form-label">Title</label>
            <input required value={title} onChange={e => setTitle(e.target.value)} className="form-input" placeholder="e.g. Sports Day Schedule Update" />
          </div>
          <div>
            <label className="form-label">Message</label>
            <textarea required rows={4} value={message} onChange={e => setMessage(e.target.value)} className="form-input" placeholder="Write announcement details..." />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="form-label">Target Audience</label>
              <select value={targetRole} onChange={e => setTargetRole(e.target.value)} className="form-input">
                <option value="all">All Users</option>
                <option value="student">Students</option>
                <option value="tutor">Department Tutors</option>
                <option value="judge">Judges / Officials</option>
              </select>
            </div>
            <div>
              <label className="form-label">Department (optional)</label>
              <select value={departmentCode} onChange={e => setDepartmentCode(e.target.value)} className="form-input" disabled={targetRole === 'judge'}>
                <option value="">All Departments</option>
                <option value="CHE">CHE - Computer Hardware</option>
                <option value="CE">CE - Civil</option>
                <option value="ME">ME - Mechanical</option>
                <option value="ELE">ELE - Electrical</option>
                <option value="EEE">EEE - Electronics</option>
                <option value="IE">IE - Instrumentation</option>
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setAnnounceOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={announceMut.isPending} className="btn-primary">
              {announceMut.isPending ? 'Sending...' : 'Send Announcement'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
