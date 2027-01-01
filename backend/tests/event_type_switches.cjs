const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');

let server, closeDB, pool, superadmin, admin;
const tomorrow = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

before(async () => {
  await prepareTestDatabase('event_type_switches');
  const { app, dbReady } = require('../dist/index');
  ({ pool, closeDB } = require('../dist/db/database'));
  await dbReady;
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  superadmin = await login('superadmin', 'Admin@123');
  admin = await login('admin1', 'Admin@123');
});
after(async () => { server?.close(); await closeDB?.(); });

async function request(path, method = 'GET', body, token) {
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}
async function login(username, password) {
  const res = await request('/auth/login', 'POST', { username, password });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return res.data.token;
}
async function student(prn) {
  const res = await request('/students', 'POST', {
    password: 'TestPassword@2026', name: `Student ${prn}`, prn, class_course: 'CHE', semester: 1, gender: 'male',
  }, admin);
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return login(res.data.username, 'TestPassword@2026');
}
async function event(type, name, group_size = 1) {
  const res = await request('/events/divisions', 'POST', {
    name, event_type: type, gender: 'Boys', group_size, date: tomorrow(20),
  }, admin);
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.ids[0];
}
const set = (values, token = superadmin) => request('/settings', 'PUT', values, token);
const register = (id, token) => request(`/registrations/event/${id}`, 'POST', {}, token);
const ids = async (token) => (await request('/events', 'GET', undefined, token)).data.map((e) => e.id);
function refused(res, type) {
  assert.equal(res.status, 403, JSON.stringify(res.data));
  assert.match(res.data.error, new RegExp(`^${type} events are currently disabled`));
}

test('only a super admin can change the switches, and only to true or false', async () => {
  assert.equal((await set({ arts_events_enabled: 'false' }, admin)).status, 403);
  assert.equal((await set({ arts_events_enabled: 'maybe' })).status, 400);
  assert.equal((await pool.query("SELECT 1 FROM system_settings WHERE key = 'arts_events_enabled'")).rows.length, 0);
});

test('switching arts off hides and closes arts events, and keeps what exists', async () => {
  const joined = await student('SWITCH01');
  const other = await student('SWITCH02');
  const invited = await student('SWITCH03');
  const arts = await event('Arts', 'Switch Solo Song');
  const duet = await event('Arts', 'Switch Duet', 2);
  const sports = await event('Sports', 'Switch Chess');
  assert.equal((await register(arts, joined)).status, 201);
  const group = await request(`/group-registrations/event/${duet}`, 'POST', { prns: ['SWITCH03'], team_name: 'Pair' }, joined);
  assert.equal(group.status, 201, JSON.stringify(group.data));
  const invitation = (await request('/group-registrations/my-invitations', 'GET', undefined, invited)).data.find((i) => i.event_id === duet);

  assert.equal((await set({ arts_events_enabled: 'false' })).status, 200);

  const otherSees = await ids(other);
  assert.ok(!otherSees.includes(arts) && otherSees.includes(sports));
  assert.ok((await ids(joined)).includes(arts), 'a registered student still sees the event');
  assert.ok((await ids(admin)).includes(arts), 'staff still see the event');
  const calendarIds = async (token) => (await request('/calendar', 'GET', undefined, token)).data.map((i) => i.title).join('|');
  assert.doesNotMatch(await calendarIds(other), /Switch Solo Song/);
  assert.match(await calendarIds(joined), /Switch Solo Song/);

  refused(await register(arts, other), 'Arts');
  refused(await request(`/group-registrations/event/${duet}`, 'POST', { prns: ['SWITCH01'] }, other), 'Arts');
  refused(await request(`/group-registrations/${invitation.group_id}/respond`, 'POST', { action: 'accept' }, invited), 'Arts');
  refused(await request('/events/divisions', 'POST', { name: 'New Arts', event_type: 'Arts', gender: 'Both' }, admin), 'Arts');
  const category = (await pool.query("SELECT id FROM categories WHERE name = 'Arts – Boys'")).rows[0].id;
  refused(await request('/events', 'POST', { name: 'New Arts', category_id: category }, admin), 'Arts');
  refused(await request(`/events/${sports}`, 'PUT', { category_id: category }, admin), 'Arts');
  assert.equal((await request(`/events/${arts}`, 'PUT', { venue: 'Hall' }, admin)).status, 200, 'staff can still edit');

  assert.equal((await register(sports, other)).status, 201, 'sports are not affected');
  const kept = await pool.query('SELECT status FROM event_registrations WHERE event_id = $1', [arts]);
  assert.deepEqual(kept.rows.map((r) => r.status), ['registered']);

  assert.equal((await set({ arts_events_enabled: 'true' })).status, 200);
  assert.ok((await ids(other)).includes(arts));
  assert.equal((await register(arts, other)).status, 201);
  assert.equal((await request(`/group-registrations/${invitation.group_id}/respond`, 'POST', { action: 'accept' }, invited)).status, 200);
});

test('switching sports off also closes teams and tournaments', async () => {
  const captain = { name: 'Switch Team', sport: 'Football', department_code: 'CHE', captain_prn: 'SWITCH01' };
  const team = await request('/teams', 'POST', captain, admin);
  assert.equal(team.status, 201, JSON.stringify(team.data));
  const cup = { name: 'Switch Cup', sport: 'Football', format: 'knockout' };
  const tournament = await request('/tournaments', 'POST', cup, admin);
  assert.equal(tournament.status, 201, JSON.stringify(tournament.data));
  const sports = await event('Sports', 'Switch Carrom');
  const track = await event('Track & Field', 'Switch 100m');
  const runner = await student('SWITCH04');

  assert.equal((await set({ sports_events_enabled: 'false' })).status, 200);
  refused(await register(sports, runner), 'Sports');
  refused(await request('/teams', 'POST', { ...captain, name: 'Second' }, admin), 'Sports');
  refused(await request(`/teams/${team.data.id}/invite`, 'POST', { prn: 'SWITCH02' }, admin), 'Sports');
  refused(await request('/tournaments', 'POST', { ...cup, name: 'Second' }, admin), 'Sports');
  refused(await request(`/tournaments/${tournament.data.id}/teams`, 'POST', { team_id: team.data.id }, admin), 'Sports');
  assert.equal((await register(track, runner)).status, 201, 'track has its own switch');

  assert.equal((await set({ sports_events_enabled: 'true', track_events_enabled: 'false' })).status, 200);
  refused(await register(track, await student('SWITCH05')), 'Track & Field');
  assert.equal((await register(sports, runner)).status, 201);

  const relay = await pool.query(
    `INSERT INTO events (name, category_id, group_size, updated_at) SELECT '4x100 Relay – Boys', id, 4, now() FROM categories WHERE name = 'Track & Field – Boys' RETURNING id`);
  const tutor = await request('/tutors', 'POST', {
    password: 'TestPassword@2026', name: 'Tutor CHE', username: 'tutor_switch', department_code: 'CHE',
  }, admin);
  assert.equal(tutor.status, 201, JSON.stringify(tutor.data));
  refused(await request(`/relay/events/${relay.rows[0].id}/teams`, 'POST', { prns: [] }, await login('tutor_switch', 'TestPassword@2026')), 'Track & Field');
});
