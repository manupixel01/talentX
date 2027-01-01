import React, { useState, useEffect } from 'react';
import { Database } from 'lucide-react';
import api from '../../lib/api';
import toast from 'react-hot-toast';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';

const EVENT_TYPE_SWITCHES = [
  { key: 'arts_events_enabled', label: 'Arts events' },
  { key: 'sports_events_enabled', label: 'Sports events, teams and tournaments' },
  { key: 'track_events_enabled', label: 'Track & Field events and relay teams' },
];

export function SettingsPage() {
  const [settings, setSettings] = useState<Record<string, string>>({
    institution_name: '',
    academic_year: '2026-2027',
    default_team_max_members: '15',
    allow_team_leave: 'true',
    allow_student_self_register: 'true',
    competition_tie_rule: 'competition',
    schedule_buffer_minutes: '0',
    arts_events_enabled: 'true',
    sports_events_enabled: 'true',
    track_events_enabled: 'true',
  });
  const [initialLoading, setInitialLoading] = useState(true);
  const [loading, setLoading] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [lastBackup, setLastBackup] = useState('');

  useEffect(() => {
    api.get('/settings').then(res => {
      if (res.data) {
        setSettings(prev => ({
          institution_name: res.data.institution_name ?? prev.institution_name,
          academic_year: res.data.academic_year ?? prev.academic_year,
          default_team_max_members: res.data.default_team_max_members ?? prev.default_team_max_members,
          allow_team_leave: res.data.allow_team_leave ?? prev.allow_team_leave,
          allow_student_self_register: res.data.allow_student_self_register ?? prev.allow_student_self_register,
          competition_tie_rule: res.data.competition_tie_rule ?? prev.competition_tie_rule,
          schedule_buffer_minutes: res.data.schedule_buffer_minutes ?? prev.schedule_buffer_minutes,
          arts_events_enabled: res.data.arts_events_enabled ?? prev.arts_events_enabled,
          sports_events_enabled: res.data.sports_events_enabled ?? prev.sports_events_enabled,
          track_events_enabled: res.data.track_events_enabled ?? prev.track_events_enabled,
        }));
      }
    }).catch(() => toast.error('Failed to load settings'))
      .finally(() => setInitialLoading(false));
  }, []);

  if (initialLoading) return <LoadingSpinner />;

  const handleSave = async () => {
    setLoading(true);
    try {
      await api.put('/settings', {
        institution_name: settings.institution_name,
        academic_year: settings.academic_year,
        default_team_max_members: settings.default_team_max_members,
        allow_team_leave: settings.allow_team_leave,
        allow_student_self_register: settings.allow_student_self_register,
        competition_tie_rule: settings.competition_tie_rule,
        schedule_buffer_minutes: settings.schedule_buffer_minutes,
        arts_events_enabled: settings.arts_events_enabled,
        sports_events_enabled: settings.sports_events_enabled,
        track_events_enabled: settings.track_events_enabled,
      });
      toast.success('Settings saved');
    } catch {
      toast.error('Failed to save settings');
    } finally {
      setLoading(false);
    }
  };

  const handleBackup = async () => {
    setBackingUp(true);
    try {
      const res = await api.post('/settings/backup');
      setLastBackup(res.data.filename);
      toast.success(`Backup created: ${res.data.filename}`);
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Database backup failed');
    } finally {
      setBackingUp(false);
    }
  };

  return (
    <div className="space-y-6 max-w-2xl">
      <h2 className="text-2xl font-bold">System Settings</h2>

      <div className="card space-y-5">
        <div>
          <label htmlFor="setting-institution-name" className="form-label">Institution Name</label>
          <input id="setting-institution-name" value={settings.institution_name || ''} onChange={e => setSettings({ ...settings, institution_name: e.target.value })} className="form-input" />
        </div>
        <div>
          <label htmlFor="setting-schedule-buffer" className="form-label">Minimum Schedule Buffer (minutes)</label>
          <input id="setting-schedule-buffer" type="number" min={0} max={240} value={settings.schedule_buffer_minutes || '0'} onChange={e => setSettings({ ...settings, schedule_buffer_minutes: e.target.value })} className="form-input" />
          <p className="mt-1 text-xs text-gray-500">Used by venue and participant conflict checks.</p>
        </div>

        <div>
          <label htmlFor="setting-tie-rule" className="form-label">Competition Tie Ranking</label>
          <select id="setting-tie-rule" value={settings.competition_tie_rule || 'competition'} onChange={e => setSettings({ ...settings, competition_tie_rule: e.target.value })} className="form-input">
            <option value="competition">Competition ranking (1, 1, 3)</option>
            <option value="dense">Dense ranking (1, 1, 2)</option>
            <option value="ordinal">Separate tied places by student ID</option>
          </select>
          <p className="mt-1 text-xs text-gray-500">Applies to future event finalizations and points standings.</p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="setting-academic-year" className="form-label">Academic Year</label>
            <input id="setting-academic-year" value={settings.academic_year || ''} onChange={e => setSettings({ ...settings, academic_year: e.target.value })} className="form-input" />
          </div>
          <div>
            <label htmlFor="setting-team-size" className="form-label">Default Sports Team Size Limit</label>
            <input id="setting-team-size" type="number" min={2} max={50} value={settings.default_team_max_members || '15'} onChange={e => setSettings({ ...settings, default_team_max_members: e.target.value })} className="form-input" />
          </div>
        </div>

        <fieldset className="space-y-2.5 pt-2">
          <legend className="form-label">Enabled Events</legend>
          {EVENT_TYPE_SWITCHES.map(({ key, label }) => (
            <label key={key} htmlFor={`setting-${key}`} className="flex items-center gap-2 text-sm text-gray-700">
              <input
                id={`setting-${key}`}
                type="checkbox"
                checked={settings[key] !== 'false'}
                onChange={e => setSettings({ ...settings, [key]: e.target.checked ? 'true' : 'false' })}
                className="rounded"
              />
              {label}
            </label>
          ))}
          <p className="text-xs text-gray-500">
            When switched off, students no longer see these events and nobody can add or join them.
            Existing registrations, scores, results and certificates are kept.
          </p>
        </fieldset>

        <div className="space-y-2.5 pt-2">
          <label htmlFor="setting-allow-leave" className="flex items-center gap-2 text-sm text-gray-700">
            <input
              id="setting-allow-leave"
              type="checkbox"
              checked={settings.allow_team_leave !== 'false'}
              onChange={e => setSettings({ ...settings, allow_team_leave: e.target.checked ? 'true' : 'false' })}
              className="rounded"
            />
            Allow students to leave sports teams
          </label>
          <label htmlFor="setting-self-register" className="flex items-center gap-2 text-sm text-gray-700">
            <input
              id="setting-self-register"
              type="checkbox"
              checked={settings.allow_student_self_register !== 'false'}
              onChange={e => setSettings({ ...settings, allow_student_self_register: e.target.checked ? 'true' : 'false' })}
              className="rounded"
            />
            Allow student self-registration
          </label>
        </div>

        <button type="button" onClick={handleSave} disabled={loading} className="btn-primary">{loading ? 'Saving...' : 'Save Settings'}</button>
      </div>

      <div className="card space-y-3">
        <h3 className="font-bold text-lg flex items-center gap-2"><Database size={18} /> Database Backup</h3>
        <p className="text-sm text-gray-600">Create a safe database backup snapshot inside <code>backend/data/backups/</code>.</p>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={handleBackup} disabled={backingUp} className="btn-secondary">
            {backingUp ? 'Backing up...' : 'Create Backup Now'}
          </button>
          {lastBackup && <span className="text-xs text-emerald-700 font-medium">Saved: {lastBackup}</span>}
        </div>
      </div>
    </div>
  );
}
