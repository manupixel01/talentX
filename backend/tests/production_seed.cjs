const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');

let closeDB;

after(async () => {
  if (closeDB) await closeDB();
});

test('production bootstrap requires explicit credentials and creates no demo accounts or records', async () => {
  await prepareTestDatabase('production_seed');

  process.env.NODE_ENV = 'production';
  delete process.env.INITIAL_SUPERADMIN_USERNAME;
  delete process.env.INITIAL_SUPERADMIN_PASSWORD;
  process.env.INITIAL_SUPERADMIN_NAME = 'Production Administrator';

  const { seed } = require('../dist/db/seed');
  const { prisma, closeDB: close } = require('../dist/db/database');
  closeDB = close;

  await assert.rejects(seed(), /INITIAL_SUPERADMIN_USERNAME is required/);

  process.env.INITIAL_SUPERADMIN_USERNAME = 'production-admin';
  process.env.INITIAL_SUPERADMIN_PASSWORD = 'short';
  await assert.rejects(seed(), /INITIAL_SUPERADMIN_PASSWORD password must be between 6 and 128 characters/);
  process.env.INITIAL_SUPERADMIN_PASSWORD = 'ProductionTestPassword2026';

  await seed();

  const users = await prisma.user.findMany({ select: { username: true, role: true } });
  assert.deepEqual(users, [{ username: 'production-admin', role: 'superadmin' }]);
  assert.equal(await prisma.student.count(), 0);
  assert.equal(await prisma.judge.count(), 0);
  assert.equal(await prisma.tutor.count(), 0);
  assert.equal(await prisma.event.count(), 0);
  assert.equal(await prisma.eventRegistration.count(), 0);
  const categories = await prisma.category.findMany({ select: { name: true }, where: { is_active: true } });
  assert.deepEqual(categories.map((c) => c.name).sort(), [
    'Arts – Boys', 'Arts – Girls', 'Sports – Boys', 'Sports – Girls', 'Track & Field – Boys', 'Track & Field – Girls',
  ]);
  assert.equal(await prisma.admin.count(), 1);

  const academicYear = await prisma.systemSetting.findUnique({ where: { key: 'academic_year' } });
  assert.ok(academicYear && /^\d{4}-\d{4}$/.test(academicYear.value));
});
