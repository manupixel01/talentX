-- Departments added by hand had no chest range, so no student could be added to them.
-- Give each one the next free block of 100 numbers. Existing ranges are not changed.
INSERT INTO chest_number_ranges (department_code, start_number, end_number)
SELECT d.code, h.highest + (d.n - 1) * 100 + 1, h.highest + d.n * 100
FROM (
  SELECT code, row_number() OVER (ORDER BY id)::int AS n FROM departments
  WHERE NOT EXISTS (SELECT 1 FROM chest_number_ranges r WHERE r.department_code = departments.code)
) d CROSS JOIN (SELECT COALESCE(max(end_number), 0) AS highest FROM chest_number_ranges) h
WHERE h.highest + d.n * 100 <= 999999;
