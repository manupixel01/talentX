-- Let anonymization clear notes on finalized registrations without changing
-- roster identity or status, which remain protected by the existing lock.
BEGIN;

CREATE OR REPLACE FUNCTION prevent_locked_roster_change()
RETURNS TRIGGER AS $$
DECLARE
  target_event_id INTEGER;
BEGIN
  target_event_id := COALESCE(NEW.event_id, OLD.event_id);

  IF TG_OP = 'UPDATE' THEN
    IF TG_TABLE_NAME = 'event_registrations' THEN
      IF NEW.event_id = OLD.event_id
         AND NEW.student_id = OLD.student_id
         AND NEW.group_reg_id IS NOT DISTINCT FROM OLD.group_reg_id
         AND NEW.status = OLD.status
         AND NEW.approval_status = OLD.approval_status
         AND NEW.registered_at = OLD.registered_at
         AND NEW.withdrawal_requested_at IS NOT DISTINCT FROM OLD.withdrawal_requested_at
         AND NEW.withdrawal_decided_by IS NOT DISTINCT FROM OLD.withdrawal_decided_by
         AND NEW.withdrawal_decided_at IS NOT DISTINCT FROM OLD.withdrawal_decided_at
         AND NEW.created_at = OLD.created_at THEN
        RETURN NEW;
      END IF;
    END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM scores WHERE event_id = target_event_id)
     OR EXISTS (SELECT 1 FROM events WHERE id = target_event_id AND results_finalized = true) THEN
    RAISE EXCEPTION 'Competition roster is locked after scoring begins';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Tombstones keep their historical foreign keys but cannot be restored to a
-- named profile by stale or later updates.
CREATE OR REPLACE FUNCTION prevent_anonymized_student_update()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.student_id LIKE 'DELETED-%' THEN
    RAISE EXCEPTION 'Anonymized student records are immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_prevent_anonymized_student_update
  BEFORE UPDATE ON students
  FOR EACH ROW EXECUTE FUNCTION prevent_anonymized_student_update();

CREATE OR REPLACE FUNCTION prevent_deleted_student_account_reactivation()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.is_active = true
     AND OLD.is_active = false
     AND EXISTS (
       SELECT 1 FROM students
       WHERE user_id = OLD.id AND student_id LIKE 'DELETED-%'
     ) THEN
    RAISE EXCEPTION 'Permanently deleted student accounts cannot be reactivated';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_prevent_deleted_student_account_reactivation
  BEFORE UPDATE OF is_active ON users
  FOR EACH ROW EXECUTE FUNCTION prevent_deleted_student_account_reactivation();

COMMIT;
