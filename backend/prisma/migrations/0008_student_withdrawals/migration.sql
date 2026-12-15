ALTER TABLE event_registrations
  ADD COLUMN withdrawal_reason TEXT,
  ADD COLUMN withdrawal_requested_at TIMESTAMPTZ(6),
  ADD COLUMN withdrawal_decided_by INTEGER,
  ADD COLUMN withdrawal_decided_at TIMESTAMPTZ(6),
  ADD COLUMN rejection_reason TEXT;

CREATE INDEX idx_event_regs_withdrawal_pending
  ON event_registrations (status, withdrawal_requested_at);
