-- Normalize legacy active teams before enforcing one active team per department/sport.
-- Team/member history is retained; extra legacy teams are only made inactive.
WITH ranked_active_teams AS (
  SELECT id,
         ROW_NUMBER() OVER (
           PARTITION BY department_code, LOWER(BTRIM(sport))
           ORDER BY created_at ASC, id ASC
         ) AS team_rank
  FROM sports_teams
  WHERE status = 'active'
)
UPDATE sports_teams t
SET status = 'inactive', updated_at = CURRENT_TIMESTAMP
FROM ranked_active_teams r
WHERE t.id = r.id AND r.team_rank > 1;

-- Apply the fixed roster caps to existing canonical sports without changing membership rows.
UPDATE sports_teams
SET max_members = CASE LOWER(BTRIM(sport))
  WHEN 'football' THEN LEAST(max_members, 18)
  WHEN 'cricket' THEN LEAST(max_members, 16)
  WHEN 'volleyball' THEN LEAST(max_members, 12)
  ELSE max_members
END,
updated_at = CURRENT_TIMESTAMP
WHERE LOWER(BTRIM(sport)) IN ('football', 'cricket', 'volleyball');

DROP INDEX IF EXISTS sports_teams_department_code_sport_name_key;
CREATE UNIQUE INDEX sports_teams_one_active_department_sport_key
  ON sports_teams (department_code, LOWER(BTRIM(sport)))
  WHERE status = 'active';

ALTER TABLE sports_teams
  ADD CONSTRAINT sports_teams_roster_cap_check CHECK (
    LOWER(BTRIM(sport)) NOT IN ('football', 'cricket', 'volleyball')
    OR max_members <= CASE LOWER(BTRIM(sport))
      WHEN 'football' THEN 18
      WHEN 'cricket' THEN 16
      WHEN 'volleyball' THEN 12
    END
  );

-- Separate badminton event categories and track/field gender divisions.
-- Existing installs already have the three standard categories. Fresh installs add
-- these after the standard categories in seed.ts so legacy IDs 1-3 stay stable.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM categories WHERE name IN ('Arts', 'Sports', 'Track & Field')) THEN
    INSERT INTO categories (name, description, color, icon, is_active)
    VALUES
      ('Badminton Boys Singles', 'Badminton · Boys Singles · 1 player per entry', '#10B981', 'trophy', true),
      ('Badminton Girls Singles', 'Badminton · Girls Singles · 1 player per entry', '#EC4899', 'trophy', true),
      ('Badminton Boys Doubles', 'Badminton · Boys Doubles · 2 players per entry', '#059669', 'users', true),
      ('Badminton Girls Doubles', 'Badminton · Girls Doubles · 2 players per entry', '#DB2777', 'users', true),
      ('Track & Field Boys', 'Track & Field · Boys division', '#2563EB', 'activity', true),
      ('Track & Field Girls', 'Track & Field · Girls division', '#7C3AED', 'activity', true),
      ('Athletics Boys', 'Athletics · Boys division', '#2563EB', 'activity', true),
      ('Athletics Girls', 'Athletics · Girls division', '#7C3AED', 'activity', true)
    ON CONFLICT (name) DO NOTHING;
  END IF;
END $$;
