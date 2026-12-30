BEGIN;

CREATE TABLE chest_number_ranges (
  department_code TEXT PRIMARY KEY REFERENCES departments(code) ON UPDATE CASCADE ON DELETE RESTRICT,
  start_number INTEGER NOT NULL,
  end_number INTEGER NOT NULL,
  CONSTRAINT chest_range_bounds CHECK (start_number >= 1 AND end_number <= 999999 AND end_number >= start_number),
  CONSTRAINT chest_ranges_no_overlap EXCLUDE USING gist (int4range(start_number, end_number, '[]') WITH &&)
    DEFERRABLE INITIALLY IMMEDIATE
);

INSERT INTO departments (code, name) VALUES
  ('CHE', 'COMPUTER HARDWARE ENGINEERING'), ('ME', 'MECHANICAL ENGINEERING'),
  ('CE', 'CIVIL ENGINEERING'), ('ELE', 'ELECTRICAL ENGINEERING'),
  ('EEE', 'ELECTRONICS ENGINEERING'), ('IE', 'INSTRUMENTATION ENGINEERING')
ON CONFLICT (code) DO NOTHING;

INSERT INTO chest_number_ranges (department_code, start_number, end_number)
SELECT d.code, r.first_number, r.last_number FROM departments d JOIN (VALUES
  ('CHE', 100, 200), ('ME', 201, 300), ('CE', 301, 400),
  ('ELE', 401, 500), ('EEE', 501, 600), ('IE', 601, 700)
) AS r(code, first_number, last_number) ON d.code = r.code;

CREATE TABLE chest_number_allocations (
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  academic_year TEXT NOT NULL,
  department_code TEXT REFERENCES departments(code) ON UPDATE CASCADE ON DELETE RESTRICT,
  chest_number TEXT NOT NULL,
  number_value INTEGER,
  PRIMARY KEY (student_id, academic_year),
  UNIQUE (academic_year, chest_number),
  UNIQUE (academic_year, number_value)
);

-- Preserve every assigned label in the configured current year. Numeric aliases
-- such as 00100 and 100 must not be silently merged or renumbered.
DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM students WHERE chest_number ~ '^[0-9]{1,9}$'
    GROUP BY chest_number::integer HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Existing numeric chest aliases conflict; reconcile them before applying this migration';
  END IF;
END $$;

INSERT INTO chest_number_allocations (student_id, academic_year, department_code, chest_number, number_value)
SELECT s.id, y.year, s.department_code, s.chest_number,
  CASE WHEN s.chest_number ~ '^[0-9]{1,9}$' THEN s.chest_number::integer END
FROM students s CROSS JOIN (
  SELECT COALESCE(NULLIF(btrim((SELECT value FROM system_settings WHERE key = 'academic_year')), ''),
    (EXTRACT(YEAR FROM CURRENT_DATE)::int - CASE WHEN EXTRACT(MONTH FROM CURRENT_DATE) < 6 THEN 1 ELSE 0 END)::text || '-' ||
    (EXTRACT(YEAR FROM CURRENT_DATE)::int - CASE WHEN EXTRACT(MONTH FROM CURRENT_DATE) < 6 THEN 0 ELSE 1 END)::text) AS year
) y WHERE s.chest_number IS NOT NULL AND btrim(s.chest_number) <> '';

-- Labels can recur in different seasons. The allocation table enforces uniqueness per season.
DROP INDEX students_chest_number_key;
CREATE INDEX idx_students_chest_number ON students(chest_number);

COMMIT;
