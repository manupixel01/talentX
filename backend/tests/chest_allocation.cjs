const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');
let close;

after(async () => { if (close) await close(); });

test('legacy migration, concurrent approvals, season reuse, limits and rollback', async () => {
  const url = await prepareTestDatabase('chest_allocation', { beforeMigration: '0012' });
  const pool = new Pool({ connectionString: url });
  try {
    await pool.query("INSERT INTO departments(code,name) VALUES ('CHE','Computer Hardware') ON CONFLICT (code) DO NOTHING");
    const actor = (await pool.query("INSERT INTO users(username,password_hash,role) VALUES ('actor','test','admin') RETURNING id")).rows[0].id;
    const legacyUser = (await pool.query("INSERT INTO users(username,password_hash,role) VALUES ('legacy','test','student') RETURNING id")).rows[0].id;
    const legacy = (await pool.query("INSERT INTO students(user_id,student_id,prn,name,department_code,chest_number) VALUES ($1,'legacy','legacy','Legacy','CHE','00100') RETURNING id", [legacyUser])).rows[0].id;
    await pool.query("INSERT INTO system_settings(key,value) VALUES ('academic_year','2026-2027') ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value");
    const migration = fs.readFileSync(path.join(__dirname, '../prisma/migrations/0012_season_chest_allocations/migration.sql'), 'utf8');
    await pool.query(migration);

    const { prisma, closeDB } = require('../dist/db/database');
    close = closeDB;
    const { allocateChestNumber, createChestRange, formatAssignedChestNumber, ChestAllocationError, eventChestNumber } = require('../dist/lib/chestAllocation');
    const { decideStudentAccount } = require('../dist/lib/studentApproval');
    assert.equal((await prisma.chestNumberAllocation.findUnique({ where: { student_id_academic_year: { student_id: legacy, academic_year: '2026-2027' } } })).chest_number, '00100');

    async function student(i, dept = 'CHE', semester = 1) {
      const user = await prisma.user.create({ data: { username: 'student' + i, password_hash: 'test', role: 'student', approval_status: 'pending', is_active: false } });
      const profile = await prisma.student.create({ data: { user_id: user.id, student_id: 'S' + i, prn: 'P' + i, name: 'Student ' + i, department_code: dept, semester } });
      return { user: user.id, id: profile.id };
    }
    const students = [];
    for (let i = 0; i < 12; i++) students.push(await student(i));
    const outcomes = await Promise.all(students.map(s => decideStudentAccount(s.user, 'approved', null, actor)));
    assert.ok(outcomes.every(r => r.code === 200), JSON.stringify(outcomes));
    const allocations = await prisma.chestNumberAllocation.findMany({ where: { academic_year: '2026-2027', student_id: { in: students.map(s => s.id) } }, orderBy: { number_value: 'asc' } });
    assert.deepEqual(allocations.map(a => a.number_value), Array.from({ length: 12 }, (_, i) => i + 101));
    assert.deepEqual(allocations.map(a => a.chest_number), Array.from({ length: 12 }, (_, i) => `CHES1${i + 101}`));
    assert.equal((await decideStudentAccount(students[0].user, 'approved', null, actor)).code, 409);
    const ranges = await prisma.chestNumberRange.findMany({ orderBy: { start_number: 'asc' } });
    assert.deepEqual(ranges.map(r => [r.department_code, r.start_number, r.end_number]), [
      ['CHE', 100, 200], ['ME', 201, 300], ['CE', 301, 400],
      ['ELE', 401, 500], ['EEE', 501, 600], ['IE', 601, 700],
    ]);
    for (const [i, dept, first] of [[30, 'CE', 301], [31, 'ELE', 401], [32, 'EEE', 501], [33, 'IE', 601]]) {
      const participant = await student(i, dept);
      assert.equal((await decideStudentAccount(participant.user, 'approved', null, actor)).code, 200);
      assert.equal((await prisma.student.findUnique({ where: { id: participant.id } })).chest_number, `${dept}S1${first}`);
    }
    const other = await student(20, 'ME');
    assert.equal((await decideStudentAccount(other.user, 'approved', null, actor)).code, 200);
    assert.equal((await prisma.student.findUnique({ where: { id: other.id } })).chest_number, 'MES1201');

    for (let semester = 1; semester <= 6; semester++) {
      const participant = await student(40 + semester, 'ME', semester);
      assert.equal((await decideStudentAccount(participant.user, 'approved', null, actor)).code, 200);
      const generated = (await prisma.student.findUnique({ where: { id: participant.id } })).chest_number;
      assert.match(generated, new RegExp(`^MES${semester}\\d+$`));
    }
    assert.throws(() => formatAssignedChestNumber('ME', 7, 209), /Semester must be between 1 and 6/);

    await prisma.department.create({ data: { code: 'TSTAI', name: 'Test Artificial Intelligence' } });
    await prisma.$transaction(tx => createChestRange(tx, 'TSTAI'));
    const customRangeStudent = await student(60, 'TSTAI', 5);
    assert.equal((await decideStudentAccount(customRangeStudent.user, 'approved', null, actor)).code, 200);
    assert.equal((await prisma.student.findUnique({ where: { id: customRangeStudent.id } })).chest_number, 'TSTAIS5701');

    await prisma.chestNumberRange.update({ where: { department_code: 'CHE' }, data: { end_number: 112 } });
    const overflow = await student(21);
    const exhausted = await decideStudentAccount(overflow.user, 'approved', null, actor);
    assert.equal(exhausted.code, 409);
    assert.match(exhausted.error, /range exhausted/);
    assert.equal((await prisma.user.findUnique({ where: { id: overflow.user } })).approval_status, 'pending');
    assert.equal(await prisma.chestNumberAllocation.count({ where: { student_id: overflow.id } }), 0);

    // Database constraints also reject overlapping ranges and duplicate season numbers.
    await assert.rejects(prisma.chestNumberRange.update({ where: { department_code: 'ME' }, data: { start_number: 112 } }));
    await assert.rejects(prisma.chestNumberAllocation.create({ data: { student_id: overflow.id, academic_year: '2026-2027', chest_number: '100', number_value: 100 } }));

    const reused = await prisma.$transaction(tx => allocateChestNumber(tx, legacy, '2027-2028'));
    assert.equal(reused, '00100');
    assert.equal((await prisma.student.findUnique({ where: { id: legacy } })).chest_number, '00100');
    assert.equal(await prisma.chestNumberAllocation.count({ where: { student_id: legacy } }), 2);
    const projection = await pool.query(`WITH e AS (SELECT '2027-2028'::text AS academic_year)
      SELECT ${eventChestNumber()} AS chest_number FROM students s CROSS JOIN e
      WHERE s.id = $1 GROUP BY s.id, s.chest_number, e.academic_year, ${eventChestNumber()}`, [legacy]);
    assert.equal(projection.rows[0].chest_number, '00100');

    await assert.rejects(prisma.$transaction(async tx => {
      await allocateChestNumber(tx, overflow.id, '2028-2029');
      throw new Error('simulated failure');
    }), /simulated failure/);
    assert.equal(await prisma.chestNumberAllocation.count({ where: { student_id: overflow.id } }), 0);
    assert.equal((await prisma.student.findUnique({ where: { id: overflow.id } })).chest_number, null);
    assert.equal(await prisma.$transaction(tx => allocateChestNumber(tx, overflow.id, '2028-2029')), 'CHES1100');

    // A returning student is never silently renumbered if a season has a conflict.
    await assert.rejects(prisma.$transaction(tx => allocateChestNumber(tx, legacy, '2028-2029')), ChestAllocationError);
  } finally { await pool.end(); }
});

test('migration stops without changing legacy numeric aliases', async () => {
  const url = await prepareTestDatabase('chest_alias_conflict', { beforeMigration: '0012' });
  const pool = new Pool({ connectionString: url });
  const client = await pool.connect();
  try {
    await client.query("INSERT INTO departments(code,name) VALUES ('CHE','Computer Hardware') ON CONFLICT (code) DO NOTHING");
    for (const [name, label] of [['one', '100'], ['two', '00100']]) {
      const user = (await client.query("INSERT INTO users(username,password_hash,role) VALUES ($1,'test','student') RETURNING id", [name])).rows[0].id;
      await client.query("INSERT INTO students(user_id,student_id,prn,name,department_code,chest_number) VALUES ($1,$2,$2,$2,'CHE',$3)", [user, name, label]);
    }
    const migration = fs.readFileSync(path.join(__dirname, '../prisma/migrations/0012_season_chest_allocations/migration.sql'), 'utf8');
    await assert.rejects(client.query(migration), /numeric chest aliases conflict/);
    await client.query('ROLLBACK');
    assert.deepEqual((await client.query('SELECT chest_number FROM students ORDER BY id')).rows.map(r => r.chest_number), ['100', '00100']);
    assert.equal((await client.query("SELECT to_regclass('chest_number_allocations') AS name")).rows[0].name, null);
  } finally { client.release(); await pool.end(); }
});
