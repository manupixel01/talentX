const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');

let server;
let closeDB;

before(async () => {
  await prepareTestDatabase('participation_limits');
  const { app, dbReady } = require('../dist/index');
  const { closeDB: close } = require('../dist/db/database');
  closeDB = close;
  await dbReady;
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
});

after(async () => {
  if (server) server.close();
  if (closeDB) await closeDB();
});

async function request(reqPath, { method = 'GET', body, token } = {}) {
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api${reqPath}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: response.status, data };
}

async function login(username, password) {
  const r = await request('/auth/login', { method: 'POST', body: { username, password } });
  assert.equal(r.status, 200, `Login failed for ${username}: ${JSON.stringify(r.data)}`);
  return r.data.token;
}

test('classifyEventBucket handles Arts, Track & Field, Athletics, Relay, and Sports correctly', () => {
  const { classifyEventBucket, isRelayEvent, getRelayTeamSize } = require('../dist/lib/participationLimits');
  assert.equal(classifyEventBucket('Arts', 1, 'Solo Song'), 'arts_individual');
  assert.equal(classifyEventBucket('Arts', 2, 'Group Song'), 'arts_group');
  assert.equal(classifyEventBucket('Track & Field', 1, '100m Sprint'), 'athletics_individual');
  assert.equal(classifyEventBucket('Athletics', 1, 'Long Jump'), 'athletics_individual');
  assert.equal(classifyEventBucket('Track & Field', 4, '4x100m Relay'), null);
  assert.equal(classifyEventBucket('Track & Field', 1, '4x100m Relay'), null);
  assert.equal(classifyEventBucket('Athletics', 4, 'Medley Relay'), null);
  assert.equal(classifyEventBucket('Sports', 1, 'Football'), null);
  assert.equal(classifyEventBucket('Sports', 5, 'Cricket'), null);
  assert.equal(isRelayEvent('Track & Field', '4x100m Relay', 1), true);
  assert.equal(isRelayEvent('Track & Field', '100m Sprint', 1), false);
  assert.equal(getRelayTeamSize('4x100m Relay', 1), 4);
  assert.equal(getRelayTeamSize('2x100m Relay', 2), 2);
});

test('per-student Arts, Athletics, cancellation, editing, group membership, and concurrency limits', async () => {
  const admin = await login('admin1', 'Admin@123');

  async function createActiveStudent(name, prn) {
    const created = await request('/students', {
      method: 'POST',
      token: admin,
      body: { password: 'TestPassword@2026', name, prn, class_course: 'CHE', semester: 1, gender: 'male' },
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    assert.equal(created.data.temporary_password, undefined);
    const tok = await login(prn, 'TestPassword@2026');
    const ch = await request('/auth/change-password', {
      method: 'POST',
      token: tok,
      body: { currentPassword: 'TestPassword@2026', newPassword: 'StudentLimit@123' },
    });
    assert.equal(ch.status, 200, JSON.stringify(ch.data));
    return { id: created.data.id, prn, token: tok };
  }

  const stuA = await createActiveStudent('Limit Student A', 'LIMPRN001');
  const stuB = await createActiveStudent('Limit Student B', 'LIMPRN002');
  const stuC = await createActiveStudent('Limit Student C', 'LIMPRN003');
  const stuD = await createActiveStudent('Limit Student D', 'LIMPRN004');
  const stuE = await createActiveStudent('Limit Student E', 'LIMPRN005');
  const stuF = await createActiveStudent('Limit Student F', 'LIMPRN006');
  const stuG = await createActiveStudent('Limit Student G', 'LIMPRN007');
  const stuH = await createActiveStudent('Limit Student H', 'LIMPRN008');

  const catsRes = await request('/categories', { token: admin });
  assert.equal(catsRes.status, 200);
  const artsCat = catsRes.data.find((c) => c.name === 'Arts');
  const sportsCat = catsRes.data.find((c) => c.name === 'Sports');
  const trackCat = catsRes.data.find((c) => c.name === 'Track & Field');
  const trackBoysCat = catsRes.data.find((c) => c.name === 'Track & Field Boys');
  const athleticsBoysCat = catsRes.data.find((c) => c.name === 'Athletics Boys');
  assert.ok(artsCat && sportsCat && trackCat && trackBoysCat && athleticsBoysCat);

  // Also test an explicit "Athletics" category works alongside "Track & Field"
  const athleticsCatCreate = await request('/categories', {
    method: 'POST',
    token: admin,
    body: { name: 'Athletics' },
  });
  assert.equal(athleticsCatCreate.status, 201);
  const athleticsCatId = athleticsBoysCat.id;

  async function createEvent(name, categoryId, groupSize = 1, maxParticipants = 50) {
    const res = await request('/events', {
      method: 'POST',
      token: admin,
      body: {
        name,
        category_id: categoryId,
        group_size: groupSize,
        max_participants: maxParticipants,
        date: '2026-12-28',
        status: 'upcoming',
      },
    });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    return res.data.id;
  }

  // Create test events
  const artsIndIds = [];
  for (let i = 1; i <= 6; i++) {
    artsIndIds.push(await createEvent(`Arts Ind Limit ${i}`, artsCat.id, 1));
  }
  const artsGrpIds = [];
  for (let i = 1; i <= 4; i++) {
    artsGrpIds.push(await createEvent(`Arts Grp Limit ${i}`, artsCat.id, 2));
  }
  const athTrack1 = await createEvent('Ath Track Solo 1', trackBoysCat.id, 1);
  const athTrack2 = await createEvent('Ath Track Solo 2', trackBoysCat.id, 1);
  const athTrack3 = await createEvent('Ath Track Solo 3', trackBoysCat.id, 1);
  const athRelay = await createEvent('Ath Track Relay', trackBoysCat.id, 2);
  const athCustom4 = await createEvent('Ath Custom Solo 4', athleticsCatId, 1);
  const sportsEv1 = await createEvent('Sports Game 1', sportsCat.id, 1);

  const tutorRes = await request('/tutors', {
    method: 'POST',
    token: admin,
    body: { password: 'TestPassword@2026', name: 'Limit Tutor CHE', username: 'tutor_limit_che', department_code: 'CHE' },
  });
  assert.equal(tutorRes.status, 201);
  const tutorCheToken = await login('tutor_limit_che', 'TestPassword@2026');
  assert.equal(
    (await request('/auth/change-password', {
      method: 'POST',
      token: tutorCheToken,
      body: { currentPassword: 'TestPassword@2026', newPassword: 'TutorLimit@123' },
    })).status,
    200
  );

  // 1. Four individual Arts registrations are allowed; the fifth is rejected.
  for (let i = 0; i < 4; i++) {
    const r = await request(`/registrations/event/${artsIndIds[i]}`, { method: 'POST', token: stuA.token });
    assert.equal(r.status, 201, `Expected individual Arts #${i + 1} to succeed: ${JSON.stringify(r.data)}`);
  }
  const fifthIndArts = await request(`/registrations/event/${artsIndIds[4]}`, { method: 'POST', token: stuA.token });
  assert.equal(fifthIndArts.status, 400);
  assert.match(fifthIndArts.data.error, /4 individual Arts/i);

  // 6. Duplicate registrations are rejected (individual)
  const dupInd = await request(`/registrations/event/${artsIndIds[0]}`, { method: 'POST', token: stuA.token });
  assert.equal(dupInd.status, 409);

  // 2. Two group Arts registrations are allowed; the third is rejected.
  const grp1 = await request(`/group-registrations/event/${artsGrpIds[0]}`, {
    method: 'POST',
    token: stuA.token,
    body: { prns: [stuB.prn], team_name: 'Limit Team 1' },
  });
  assert.equal(grp1.status, 201, JSON.stringify(grp1.data));

  // Duplicate group registration for same event is rejected
  const dupGrp = await request(`/group-registrations/event/${artsGrpIds[0]}`, {
    method: 'POST',
    token: stuA.token,
    body: { prns: [stuC.prn], team_name: 'Limit Team Dup' },
  });
  assert.equal(dupGrp.status, 400);

  // Accept grp1 so stuA + stuB have a complete group registration
  const invB1 = await request('/group-registrations/my-invitations', { token: stuB.token });
  const grp1Id = invB1.data.find((i) => i.event_id === artsGrpIds[0]).group_id;
  assert.equal(
    (await request(`/group-registrations/${grp1Id}/respond`, { method: 'POST', token: stuB.token, body: { action: 'accept' } })).status,
    200
  );

  // 2nd group Arts registration for stuA (with stuC)
  const grp2 = await request(`/group-registrations/event/${artsGrpIds[1]}`, {
    method: 'POST',
    token: stuA.token,
    body: { prns: [stuC.prn], team_name: 'Limit Team 2' },
  });
  assert.equal(grp2.status, 201, JSON.stringify(grp2.data));

  // 3rd group Arts registration for stuA (even while grp2 is pending_group) MUST be rejected
  const thirdGrpArts = await request(`/group-registrations/event/${artsGrpIds[2]}`, {
    method: 'POST',
    token: stuA.token,
    body: { prns: [stuD.prn], team_name: 'Limit Team 3' },
  });
  assert.equal(thirdGrpArts.status, 400);
  assert.match(thirdGrpArts.data.error, /2 group Arts/i);

  // 8. Group membership cannot bypass limits:
  // Another student (stuD) tries to invite stuA (who already has 2 group Arts) into a 3rd group Arts event
  const inviteFullMember = await request(`/group-registrations/event/${artsGrpIds[2]}`, {
    method: 'POST',
    token: stuD.token,
    body: { prns: [stuA.prn], team_name: 'Bypass Team' },
  });
  assert.equal(inviteFullMember.status, 400);
  assert.match(inviteFullMember.data.error, /2 group Arts/i);

  // 3. Three individual Athletics registrations are allowed; the fourth is rejected; relay does not count.
  // 4. Arts and Athletics limits are independent (stuA already has 4 ind Arts + 2 grp Arts!).
  assert.equal((await request(`/registrations/event/${athTrack1}`, { method: 'POST', token: stuA.token })).status, 201);
  assert.equal((await request(`/registrations/event/${athTrack2}`, { method: 'POST', token: stuA.token })).status, 201);
  assert.equal((await request(`/registrations/event/${athTrack3}`, { method: 'POST', token: stuA.token })).status, 201);

  // 4th individual Athletics event is rejected
  const fourthAth = await request(`/registrations/event/${athCustom4}`, { method: 'POST', token: stuA.token });
  assert.equal(fourthAth.status, 400);
  assert.match(fourthAth.data.error, /3 individual Athletics/i);

  // Student cannot register for relay directly
  const stuRelayAttempt = await request(`/group-registrations/event/${athRelay}`, {
    method: 'POST',
    token: stuE.token,
    body: { prns: [stuA.prn], team_name: 'Relay Bypass' },
  });
  assert.equal(stuRelayAttempt.status, 403);

  // Tutor registers relay team (stuA + stuB) even though stuA already has 3 individual Athletics events
  const athRelayReg = await request(`/relay/events/${athRelay}/teams`, {
    method: 'POST',
    token: tutorCheToken,
    body: { studentIds: [stuA.id, stuB.id], team_name: 'Relay CHE A' },
  });
  assert.equal(athRelayReg.status, 201, JSON.stringify(athRelayReg.data));

  // Sports category events are not counted against Arts or Athletics limits
  assert.equal((await request(`/registrations/event/${sportsEv1}`, { method: 'POST', token: stuA.token })).status, 201);

  // 5. Different students have independent limits (stuB is in relay + 1 group Arts; can still register for 4 ind Arts & 3 ind Athletics)
  for (let i = 0; i < 4; i++) {
    assert.equal((await request(`/registrations/event/${artsIndIds[i]}`, { method: 'POST', token: stuB.token })).status, 201);
  }
  assert.equal((await request(`/registrations/event/${athTrack1}`, { method: 'POST', token: stuB.token })).status, 201);
  assert.equal((await request(`/registrations/event/${athTrack2}`, { method: 'POST', token: stuB.token })).status, 201);
  assert.equal((await request(`/registrations/event/${athTrack3}`, { method: 'POST', token: stuB.token })).status, 201);
  assert.equal((await request(`/registrations/event/${athCustom4}`, { method: 'POST', token: stuB.token })).status, 400);

  // 7. Cancellation releases a slot (individual withdrawal + group decline + leader cancel)
  // Pending withdrawal does NOT release slot yet
  assert.equal((await request(`/registrations/event/${artsIndIds[0]}`, { method: 'DELETE', token: stuA.token, body: { reason: 'Schedule conflict' } })).status, 200);
  const stillBlockedWhilePending = await request(`/registrations/event/${artsIndIds[4]}`, { method: 'POST', token: stuA.token });
  assert.equal(stillBlockedWhilePending.status, 400);

  // Admin approves withdrawal -> slot IS released
  assert.equal(
    (await request(`/registrations/withdrawals/${artsIndIds[0]}/${stuA.id}`, {
      method: 'PUT',
      token: admin,
      body: { decision: 'approve' },
    })).status,
    200
  );
  // Registering for 5th event now succeeds
  assert.equal((await request(`/registrations/event/${artsIndIds[4]}`, { method: 'POST', token: stuA.token })).status, 201);
  // Re-registering for the withdrawn event must NOT bypass the limit (now at 4 again)
  const reregisterBypass = await request(`/registrations/event/${artsIndIds[0]}`, { method: 'POST', token: stuA.token });
  assert.equal(reregisterBypass.status, 400);
  // Admin confirming the withdrawn registration directly must also NOT bypass the limit
  const adminConfirmBypass = await request(`/registrations/event/${artsIndIds[0]}/student/${stuA.id}`, {
    method: 'PUT',
    token: admin,
    body: { status: 'confirmed' },
  });
  assert.equal(adminConfirmBypass.status, 400);

  // Group decline releases slot for leader (stuA) and member (stuC)
  const invC = await request('/group-registrations/my-invitations', { token: stuC.token });
  const grp2Id = invC.data.find((i) => i.event_id === artsGrpIds[1]).group_id;
  assert.equal(
    (await request(`/group-registrations/${grp2Id}/respond`, { method: 'POST', token: stuC.token, body: { action: 'decline' } })).status,
    200
  );
  // Now stuA has 1 group Arts slot free -> can create group on artsGrpIds[2], or even start over on artsGrpIds[1]!
  const restartGrp = await request(`/group-registrations/event/${artsGrpIds[1]}`, {
    method: 'POST',
    token: stuA.token,
    body: { prns: [stuD.prn], team_name: 'Limit Team 2 Retry' },
  });
  assert.equal(restartGrp.status, 201, JSON.stringify(restartGrp.data));

  // Leader cancels that group -> releases slot again
  const myGroupsA = await request('/group-registrations/my-groups', { token: stuA.token });
  const retryGroup = myGroupsA.data.find((g) => g.event_id === artsGrpIds[1]);
  assert.ok(retryGroup);
  assert.equal((await request(`/group-registrations/${retryGroup.id}`, { method: 'DELETE', token: stuA.token })).status, 200);
  // Slot is free again
  assert.equal(
    (await request(`/group-registrations/event/${artsGrpIds[2]}`, {
      method: 'POST',
      token: stuA.token,
      body: { prns: [stuD.prn], team_name: 'Limit Team 3 After Cancel' },
    })).status,
    201
  );

  // Editing event category/group_size cannot cause registered students to exceed limits
  // stuA is registered in sportsEv1 (Sports) and already has 4 individual Arts events.
  // Changing sportsEv1 to Arts (individual) must be rejected with 409!
  const editToArts = await request(`/events/${sportsEv1}`, {
    method: 'PUT',
    token: admin,
    body: { category_id: artsCat.id },
  });
  assert.equal(editToArts.status, 409);

  // Cancelling an event releases students' slots; re-activating it cannot bypass limits
  const tempAthEv = await createEvent('Temp Ath Event', trackBoysCat.id, 1);
  assert.equal((await request(`/registrations/event/${tempAthEv}`, { method: 'POST', token: stuC.token })).status, 201);
  assert.equal((await request(`/registrations/event/${athTrack1}`, { method: 'POST', token: stuC.token })).status, 201);
  assert.equal((await request(`/registrations/event/${athTrack2}`, { method: 'POST', token: stuC.token })).status, 201);
  // stuC is now at 3 Athletics events -> 4th rejected
  assert.equal((await request(`/registrations/event/${athCustom4}`, { method: 'POST', token: stuC.token })).status, 400);
  // Cancel tempAthEv -> releases 1 Athletics slot for stuC
  assert.equal((await request(`/events/${tempAthEv}`, { method: 'PUT', token: admin, body: { status: 'cancelled' } })).status, 200);
  // stuC can now register for athCustom4 (total 3 active Athletics events)
  assert.equal((await request(`/registrations/event/${athCustom4}`, { method: 'POST', token: stuC.token })).status, 201);
  // Attempting to un-cancel tempAthEv back to upcoming must be rejected with 409 since stuC would exceed 3 Athletics events
  assert.equal((await request(`/events/${tempAthEv}`, { method: 'PUT', token: admin, body: { status: 'upcoming' } })).status, 409);

  // 9. Concurrent registrations cannot exceed limits
  // 9a. Concurrent individual Arts registrations for stuF (8 events at once -> max 4 succeed)
  const concIndEvents = [];
  for (let i = 1; i <= 8; i++) {
    concIndEvents.push(await createEvent(`Conc Ind Arts ${i}`, artsCat.id, 1));
  }
  const concIndResults = await Promise.all(
    concIndEvents.map((eid) => request(`/registrations/event/${eid}`, { method: 'POST', token: stuF.token }))
  );
  const concIndSuccess = concIndResults.filter((r) => r.status === 201);
  const concIndRejected = concIndResults.filter((r) => r.status === 400);
  assert.equal(concIndSuccess.length, 4, `Expected 4 concurrent ind Arts successes, got ${concIndSuccess.length}`);
  assert.equal(concIndRejected.length, 4);

  // 9b. Concurrent duplicate registrations for the same event (5 concurrent calls -> 1 succeeds, 4 fail with 409)
  const dupTargetEv = await createEvent('Conc Dup Target', sportsCat.id, 1);
  const concDupResults = await Promise.all(
    Array.from({ length: 5 }, () => request(`/registrations/event/${dupTargetEv}`, { method: 'POST', token: stuF.token }))
  );
  assert.equal(concDupResults.filter((r) => r.status === 201).length, 1);
  assert.equal(concDupResults.filter((r) => r.status === 409).length, 4);

  // 9c. Concurrent group Arts registrations involving stuG (4 events at once -> max 2 succeed)
  const concGrpEvents = [];
  for (let i = 1; i <= 4; i++) {
    concGrpEvents.push(await createEvent(`Conc Grp Arts ${i}`, artsCat.id, 2));
  }
  const concGrpResults = await Promise.all(
    concGrpEvents.map((eid, idx) =>
      request(`/group-registrations/event/${eid}`, {
        method: 'POST',
        token: stuG.token,
        body: { prns: [stuH.prn], team_name: `Conc Group ${idx}` },
      })
    )
  );
  assert.equal(concGrpResults.filter((r) => r.status === 201).length, 2);
  assert.equal(concGrpResults.filter((r) => r.status === 400).length, 2);

  // 9d. Concurrent Athletics registrations (mix of individual + group) for stuH (6 events at once -> max 3 succeed)
  // Note: stuH already has 2 group Arts events (from 9c), which must NOT affect Athletics limit!
  const concAthEvents = [];
  for (let i = 1; i <= 6; i++) {
    concAthEvents.push(await createEvent(`Conc Ath ${i}`, i % 2 === 0 ? athleticsCatId : trackBoysCat.id, 1));
  }
  const concAthResults = await Promise.all(
    concAthEvents.map((eid) => request(`/registrations/event/${eid}`, { method: 'POST', token: stuH.token }))
  );
  assert.equal(concAthResults.filter((r) => r.status === 201).length, 3);
  assert.equal(concAthResults.filter((r) => r.status === 400).length, 3);
});
