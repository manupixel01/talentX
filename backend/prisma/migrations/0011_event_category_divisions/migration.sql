BEGIN;

INSERT INTO categories (name, description, color, icon, is_active) VALUES
  ('Arts – Boys', 'Arts, boys division', '#8B5CF6', 'palette', true),
  ('Arts – Girls', 'Arts, girls division', '#A855F7', 'palette', true),
  ('Sports – Boys', 'Sports, boys division', '#10B981', 'trophy', true),
  ('Sports – Girls', 'Sports, girls division', '#059669', 'trophy', true),
  ('Track & Field – Boys', 'Track & Field, boys division', '#F59E0B', 'activity', true),
  ('Track & Field – Girls', 'Track & Field, girls division', '#D97706', 'activity', true)
ON CONFLICT (name) DO UPDATE SET is_active = true;

-- Only move events whose division can be determined from their category or name.
-- Mixed and unspecified divisions retain their original category and event IDs.
WITH classified AS (
  SELECT e.id, c.name AS old_category,
    CASE
      WHEN c.name ~* '^(track & field|athletics)([[:space:]]|$)' THEN 'Track & Field'
      WHEN c.name ~* '^arts?([[:space:]]|$)' THEN 'Arts'
      WHEN c.name ~* '^(sports|badminton|football|cricket|volleyball|basketball|table tennis|kabaddi|throwball|chess)([[:space:]]|$)' THEN 'Sports'
    END AS event_type,
    CASE
      WHEN c.name ~* '\m(boys|girls)\M' AND c.name !~* '\mboys\M.*\mgirls\M|\mgirls\M.*\mboys\M'
        THEN CASE WHEN c.name ~* '\mboys\M' THEN 'Boys' ELSE 'Girls' END
      WHEN e.name ~* '\mboys\M' AND e.name !~* '\mgirls\M' THEN 'Boys'
      WHEN e.name ~* '\mgirls\M' AND e.name !~* '\mboys\M' THEN 'Girls'
    END AS division
  FROM events e JOIN categories c ON c.id = e.category_id
), targets AS (
  SELECT x.*, c.id AS target_id FROM classified x
  JOIN categories c ON c.name = x.event_type || ' – ' || x.division
)
UPDATE events e SET category_id = t.target_id,
  name = CASE
    WHEN t.old_category ~* '^badminton[[:space:]]' AND e.name !~* '\mbadminton\M'
      THEN t.old_category || ' · ' || e.name
    WHEN t.old_category ~* '^badminton[[:space:]].*singles' AND e.name !~* '\msingles\M'
      THEN e.name || ' · Singles'
    WHEN t.old_category ~* '^badminton[[:space:]].*doubles' AND e.name !~* '\mdoubles\M'
      THEN e.name || ' · Doubles'
    ELSE e.name END
FROM targets t WHERE e.id = t.id AND e.category_id <> t.target_id;

-- Keep categories referenced by ambiguous historical events available for filtering.
UPDATE categories c SET is_active = false
WHERE c.name NOT IN ('Arts – Boys', 'Arts – Girls', 'Sports – Boys', 'Sports – Girls',
                     'Track & Field – Boys', 'Track & Field – Girls')
  AND NOT EXISTS (SELECT 1 FROM events e WHERE e.category_id = c.id);

COMMIT;
