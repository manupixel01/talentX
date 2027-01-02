const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');

const source = (file) => fs.readFileSync(path.join(__dirname, '../..', file), 'utf8');

test('migration 0014 renames ELE to EE and EEE to EL in every stored place', async () => {
  const pool = new Pool({ connectionString: await prepareTestDatabase('department_codes', { beforeMigration: '0014' }) });
  const q = async (sql, params) => (await pool.query({ text: sql, values: params, rowMode: 'array' })).rows;
  try {
    const add = async (name, dept, prn, chest) => {
      const [[user]] = await q("INSERT INTO users(username,password_hash,role,updated_at) VALUES ($1,'x','student',now()) RETURNING id", [name]);
      const [[id]] = await q(`INSERT INTO students(user_id,student_id,prn,name,department_code,class_course,chest_number,updated_at)
        VALUES ($1,$2,$3,$2,$4,$4,$5,now()) RETURNING id`, [user, name, prn, dept, chest]);
      await q("INSERT INTO chest_number_allocations VALUES ($1,'2026-2027',$2,$3,NULL)", [id, dept, chest]);
      return id;
    };
    const electrical = await add('electrical', 'ELE', 'P1', 'ELES1401');
    await add('electronics', 'EEE', 'P2', 'EEES1501');
    await add('DELETED-1', 'EEE', 'P3', 'EEES1502');
    await add('computer', 'CHE', 'P4', 'CHES1100');
    const [[tutor]] = await q("INSERT INTO users(username,password_hash,role,updated_at) VALUES ('tutor','x','tutor',now()) RETURNING id");
    await q("INSERT INTO tutors(user_id,name,department_code,department_name,updated_at) VALUES ($1,'T','ELE','ELECTRICAL ENGINEERING',now())", [tutor]);
    await q("INSERT INTO sports_teams(name,sport,department_code,department_name,captain_student_id,updated_at) VALUES ('T','Chess','ELE','ELECTRICAL ENGINEERING',$1,now())", [electrical]);
    await q("INSERT INTO chest_number_sequences(department_code,semester,last_sequence,updated_at) VALUES ('EEE',1,2,now())");
    await q("INSERT INTO calendar_events(title,event_type,department_code,event_date,updated_at) VALUES ('C','general','EEE','2027-01-01',now())");
    const [[category]] = await q('SELECT id FROM categories LIMIT 1').then((r) => r.length ? r : q("INSERT INTO categories(name,updated_at) VALUES ('Arts – Boys',now()) RETURNING id"));
    await q(`INSERT INTO events(name,category_id,allowed_departments,updated_at) VALUES ('E',$1,'["CHE","ELE","EEE"]',now()), ('Open',$1,NULL,now())`, [category]);
    await q(`INSERT INTO tournaments(name,sport,format,department_scope,updated_at) VALUES ('C','Chess','league','["EEE"]',now())`);

    await pool.query(source('backend/prisma/migrations/0014_rename_department_codes/migration.sql'));

    assert.deepEqual(await q('SELECT code, name FROM departments ORDER BY code'), [
      ['CE', 'CIVIL ENGINEERING'], ['CHE', 'COMPUTER HARDWARE ENGINEERING'], ['EE', 'ELECTRICAL ENGINEERING'],
      ['EL', 'ELECTRONICS ENGINEERING'], ['IE', 'INSTRUMENTATION ENGINEERING'], ['ME', 'MECHANICAL ENGINEERING'],
    ]);
    assert.deepEqual(await q('SELECT department_code, class_course, chest_number FROM students ORDER BY prn'), [
      ['EE', 'EE', 'ELES1401'], ['EL', 'EL', 'EEES1501'], ['EL', 'EL', 'EEES1502'], ['CHE', 'CHE', 'CHES1100'],
    ]);
    assert.deepEqual(await q('SELECT department_code FROM chest_number_allocations ORDER BY chest_number'), [['CHE'], ['EL'], ['EL'], ['EE']]);
    assert.deepEqual(await q("SELECT department_code, start_number FROM chest_number_ranges WHERE department_code LIKE 'E%' ORDER BY 1"), [['EE', 401], ['EL', 501]]);
    for (const [table, code] of [['tutors', 'EE'], ['sports_teams', 'EE'], ['chest_number_sequences', 'EL'], ['calendar_events', 'EL']]) {
      assert.deepEqual(await q(`SELECT department_code FROM ${table}`), [[code]], table);
    }
    assert.deepEqual(await q('SELECT allowed_departments FROM events ORDER BY name'), [['["CHE","EE","EL"]'], [null]]);
    assert.deepEqual(await q('SELECT department_scope FROM tournaments'), [['["EL"]']]);
    await assert.rejects(pool.query("UPDATE students SET name = 'X' WHERE student_id = 'DELETED-1'"), /immutable/);
  } finally {
    await pool.end();
  }
});

test('the app lists the new codes and no menu offers the old ones', () => {
  for (const file of ['backend/src/lib/studentLogic.ts', 'backend/src/db/database.ts', 'frontend/src/lib/constants.ts',
    'frontend/src/pages/NotificationsPage.tsx', 'frontend/src/pages/admin/PointsTablePage.tsx']) {
    const text = source(file);
    assert.match(text, /\bEE\b/, file);
    assert.match(text, /\bEL\b/, file);
    assert.doesNotMatch(text, /\b(ELE|EEE)\b/, file);
  }
});
