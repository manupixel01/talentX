ALTER TABLE users
  ADD COLUMN student_approval_requested_at TIMESTAMPTZ(6),
  ADD COLUMN student_approval_decided_by INTEGER,
  ADD COLUMN student_approval_decided_at TIMESTAMPTZ(6),
  ADD COLUMN student_rejection_reason TEXT;

-- Pending and rejected accounts are self-registration requests. Recover decisions
-- for approved accounts from the existing audit trail where available.
UPDATE users SET student_approval_requested_at = created_at
WHERE role = 'student' AND approval_status IN ('pending', 'rejected');

UPDATE users u SET student_approval_requested_at = u.created_at,
  student_approval_decided_by = a.user_id, student_approval_decided_at = a.created_at,
  student_rejection_reason = CASE WHEN u.approval_status = 'rejected' THEN a.correction_reason END
FROM (
  SELECT DISTINCT ON (entity_id) entity_id, user_id, created_at, correction_reason
  FROM audit_logs WHERE entity_type = 'user'
    AND action IN ('APPROVE_STUDENT_ACCOUNT', 'REJECT_STUDENT_ACCOUNT')
  ORDER BY entity_id, created_at DESC, id DESC
) a WHERE u.role = 'student' AND u.id::text = a.entity_id;

CREATE TABLE withdrawal_requests (
  id SERIAL PRIMARY KEY,
  registration_id INTEGER NOT NULL REFERENCES event_registrations(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
  reason TEXT,
  requested_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  decided_by INTEGER,
  decided_at TIMESTAMPTZ(6),
  rejection_reason TEXT
);
CREATE UNIQUE INDEX uq_withdrawal_requests_pending ON withdrawal_requests(registration_id) WHERE status = 'pending';
CREATE INDEX idx_withdrawal_requests_status ON withdrawal_requests(status, requested_at);
CREATE INDEX idx_withdrawal_requests_registration ON withdrawal_requests(registration_id);

INSERT INTO withdrawal_requests (registration_id, status, reason, requested_at, decided_by, decided_at, rejection_reason)
SELECT id, CASE WHEN status = 'withdrawal_pending' THEN 'pending'
                WHEN rejection_reason IS NOT NULL THEN 'rejected' ELSE 'approved' END,
       withdrawal_reason, COALESCE(withdrawal_requested_at, updated_at, created_at),
       withdrawal_decided_by, withdrawal_decided_at, rejection_reason
FROM event_registrations
WHERE status = 'withdrawal_pending' OR withdrawal_decided_at IS NOT NULL;
