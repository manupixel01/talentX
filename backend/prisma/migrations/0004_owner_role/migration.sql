-- Non-destructive migration allowing privileged 'owner' role on users table
ALTER TABLE "users"
  DROP CONSTRAINT IF EXISTS "chk_users_role";

ALTER TABLE "users"
  ADD CONSTRAINT "chk_users_role"
  CHECK ("role" IN ('owner', 'superadmin', 'admin', 'judge', 'student'));
