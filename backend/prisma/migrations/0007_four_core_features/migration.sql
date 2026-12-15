-- Additive event duration and audit/notification metadata. Existing records remain intact.
ALTER TABLE events
  ADD COLUMN duration_minutes INTEGER NOT NULL DEFAULT 60,
  ADD CONSTRAINT events_duration_minutes_check CHECK (duration_minutes BETWEEN 1 AND 1440);

ALTER TABLE audit_logs
  ADD COLUMN actor_role TEXT,
  ADD COLUMN event_id INTEGER,
  ADD COLUMN change_data JSONB,
  ADD COLUMN correction_reason TEXT;

-- Preserve historical rows and populate actor role only where the current account is resolvable.
UPDATE audit_logs a
SET actor_role = CASE WHEN t.user_id IS NOT NULL THEN 'tutor' ELSE u.role END
FROM users u
LEFT JOIN tutors t ON t.user_id = u.id
WHERE a.user_id = u.id AND a.actor_role IS NULL;

CREATE INDEX idx_audit_logs_actor_role_created ON audit_logs (actor_role, created_at DESC);
CREATE INDEX idx_audit_logs_event_created ON audit_logs (event_id, created_at DESC);
CREATE INDEX idx_audit_logs_user_created ON audit_logs (user_id, created_at DESC);

ALTER TABLE notifications ADD COLUMN dedupe_key TEXT;
CREATE UNIQUE INDEX notifications_dedupe_key_key ON notifications (dedupe_key);
