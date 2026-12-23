const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');

test('approval and withdrawal history migration preserves and backfills existing records', async () => {
  const url = await prepareTestDatabase('migration_history');
  const pool = new Pool({ connectionString: url, max: 1 });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('CREATE SCHEMA migration_fixture');
    await client.query('SET LOCAL search_path TO migration_fixture');
    const root = path.join(__dirname, '../prisma/migrations');
    const migrations = fs.readdirSync(root, { withFileTypes: true })
      .filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
    const sql = name => fs.readFileSync(path.join(root, name, 'migration.sql'), 'utf8');
    for (const name of migrations.filter(name => name < '0009')) await client.query(sql(name));
    await client.query(`
      INSERT INTO users (username, password_hash, role, approval_status) VALUES
        ('actor', 'fixture', 'admin', 'approved'),
        ('pending', 'fixture', 'student', 'pending'),
        ('approved', 'fixture', 'student', 'approved'),
        ('rejected', 'fixture', 'student', 'rejected');
      INSERT INTO students (user_id, student_id, prn, name) VALUES
        (2, 'S1', 'P1', 'Pending'), (3, 'S2', 'P2', 'Approved'), (4, 'S3', 'P3', 'Rejected');
      INSERT INTO categories (name) VALUES ('Fixture');
      INSERT INTO events (name, category_id) VALUES ('Fixture event', 1);
      INSERT INTO event_registrations (student_id, event_id, status, withdrawal_reason,
          withdrawal_requested_at, withdrawal_decided_by, withdrawal_decided_at, rejection_reason) VALUES
        (1, 1, 'withdrawal_pending', 'Pending reason', now(), NULL, NULL, NULL),
        (2, 1, 'withdrawn', 'Approved reason', now(), 1, now(), NULL),
        (3, 1, 'registered', 'Rejected reason', now(), 1, now(), 'Decision remark');
      INSERT INTO audit_logs (user_id, action, entity_type, entity_id, correction_reason) VALUES
        (1, 'APPROVE_STUDENT_ACCOUNT', 'user', '3', NULL),
        (1, 'REJECT_STUDENT_ACCOUNT', 'user', '4', 'Account remark');
    `);
    await client.query(sql(migrations.find(name => name.startsWith('0009'))));
    const accounts = (await client.query(
      'SELECT username, student_approval_requested_at, student_approval_decided_by, student_rejection_reason FROM users WHERE role = $1 ORDER BY id',
      ['student']
    )).rows;
    assert.ok(accounts.every(row => row.student_approval_requested_at));
    assert.deepEqual(accounts.map(row => row.student_approval_decided_by), [null, 1, 1]);
    assert.equal(accounts[2].student_rejection_reason, 'Account remark');
    const requests = (await client.query(
      'SELECT status, reason, rejection_reason FROM withdrawal_requests ORDER BY registration_id'
    )).rows;
    assert.deepEqual(requests.map(row => row.status), ['pending', 'approved', 'rejected']);
    assert.equal(requests[2].rejection_reason, 'Decision remark');
    await client.query('SAVEPOINT duplicate_check');
    await assert.rejects(client.query(
      "INSERT INTO withdrawal_requests (registration_id, status) VALUES (1, 'pending')"
    ), err => err.code === '23505');
    await client.query('ROLLBACK TO SAVEPOINT duplicate_check');
  } finally {
    await client.query('ROLLBACK');
    client.release();
    await pool.end();
  }
});
