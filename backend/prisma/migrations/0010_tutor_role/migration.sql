-- Permit explicit tutor roles. Legacy admin accounts with tutor profiles retain
-- their existing stored roles and are resolved as tutors by authentication.
BEGIN;
ALTER TABLE "users" DROP CONSTRAINT "chk_users_role";
ALTER TABLE "users" ADD CONSTRAINT "chk_users_role"
  CHECK ("role" IN ('owner', 'superadmin', 'admin', 'tutor', 'judge', 'student'));
COMMIT;
