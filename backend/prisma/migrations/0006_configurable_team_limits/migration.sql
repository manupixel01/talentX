-- Team caps now come from the persistent system setting team_max_members_by_sport.
-- The previous sport-specific CHECK encoded immutable values and would reject
-- teams created after an administrator raised a limit. Keep the general
-- max_members range constraint from 0001_init (2..50).
ALTER TABLE sports_teams
  DROP CONSTRAINT IF EXISTS sports_teams_roster_cap_check;
