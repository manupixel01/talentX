-- Electrical Engineering: ELE -> EE. Electronics Engineering: EEE -> EL.
-- Tutors, students, teams, chest ranges and allocations follow through their
-- foreign keys (ON UPDATE CASCADE). Chest numbers already given out are kept.
BEGIN;

-- Permanently deleted students are protected from every update, including this one.
ALTER TABLE students DISABLE TRIGGER trg_prevent_anonymized_student_update;

UPDATE departments SET code = CASE code WHEN 'ELE' THEN 'EE' ELSE 'EL' END, updated_at = now()
WHERE code IN ('ELE', 'EEE');

UPDATE students SET class_course = CASE class_course WHEN 'ELE' THEN 'EE' ELSE 'EL' END
WHERE class_course IN ('ELE', 'EEE');

ALTER TABLE students ENABLE TRIGGER trg_prevent_anonymized_student_update;

UPDATE calendar_events SET department_code = CASE department_code WHEN 'ELE' THEN 'EE' ELSE 'EL' END
WHERE department_code IN ('ELE', 'EEE');

-- Stored as JSON text, for example ["CHE","ELE"].
UPDATE events SET allowed_departments = replace(replace(allowed_departments, '"ELE"', '"EE"'), '"EEE"', '"EL"')
WHERE allowed_departments ~ '"(ELE|EEE)"';
UPDATE tournaments SET department_scope = replace(replace(department_scope, '"ELE"', '"EE"'), '"EEE"', '"EL"')
WHERE department_scope ~ '"(ELE|EEE)"';

COMMIT;
