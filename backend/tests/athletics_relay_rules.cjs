const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');

let server;
let closeDB;

before(async () => {
  await prepareTestDatabase('athletics_relay_rules');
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

test('athletics individual limits and tutor-only department-scoped relay team management', async () => {
  const admin = await login('admin1', 'Admin@123');
  const judge = await login('judge1', 'Judge@123');

  async function createStudent(name, prn, dept) {
    const res = await request('/students', {
      method: 'POST',
      token: admin,
      body: { password: 'TestPassword@2026', name, prn, class_course: dept, semester: 1, gender: 'male' },
    });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    assert.equal(res.data.temporary_password, undefined);
    const tok = await login(prn, 'TestPassword@2026');
    assert.equal(
      (await request('/auth/change-password', {
        method: 'POST',
        token: tok,
        body: { currentPassword: 'TestPassword@2026', newPassword: 'RelayStu@1234' },
      })).status,
      200
    );
    return { id: res.data.id, prn, name, dept, token: tok };
  }

  async function createTutor(name, username, dept) {
    const res = await request('/tutors', {
      method: 'POST',
      token: admin,
      body: { password: 'TestPassword@2026', name, username, department_code: dept },
    });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    const tok = await login(username, 'TestPassword@2026');
    assert.equal(
      (await request('/auth/change-password', {
        method: 'POST',
        token: tok,
        body: { currentPassword: 'TestPassword@2026', newPassword: 'RelayTut@1234' },
      })).status,
      200
    );
    return { id: res.data.id, token: tok, dept };
  }

  // Create CHE students & CE students, plus CHE & CE tutors
  const cheStudents = [];
  for (let i = 1; i <= 6; i++) {
    cheStudents.push(await createStudent(`CHE Runner ${i}`, `RELCHE0${i}`, 'CHE'));
  }
  const ceStudents = [];
  for (let i = 1; i <= 4; i++) {
    ceStudents.push(await createStudent(`CE Runner ${i}`, `RELCE0${i}`, 'CE'));
  }

  const tutorChe = await createTutor('Tutor CHE', 'relay_tut_che', 'CHE');
  const tutorCe = await createTutor('Tutor CE', 'relay_tut_ce', 'CE');

  const catsRes = await request('/categories', { token: admin });
  const trackCat = catsRes.data.find((c) => c.name === 'Track & Field Boys');
  assert.ok(trackCat);

  async function createEvent(name, groupSize = 1, maxParticipants = 50) {
    const res = await request('/events', {
      method: 'POST',
      token: admin,
      body: {
        name,
        category_id: trackCat.id,
        group_size: groupSize,
        max_participants: maxParticipants,
        date: '2026-12-29',
        status: 'upcoming',
      },
    });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    return res.data.id;
  }

  const indAth1 = await createEvent('RelayTest 100m', 1);
  const indAth2 = await createEvent('RelayTest 200m', 1);
  const indAth3 = await createEvent('RelayTest Long Jump', 1);
  const indAth4 = await createEvent('RelayTest Shot Put', 1);
  const relay4x100 = await createEvent('4x100m Relay Test', 4, 16);
  const relay4x400 = await createEvent('4x400m Relay Test', 4, 8);
  const seededRelayEventsRes = await request('/relay/events', { token: tutorChe.token });
  assert.equal(seededRelayEventsRes.status, 200);
  assert.ok(seededRelayEventsRes.data.events.some((e) => e.name === '4x100m Relay' && e.required_team_size === 4));
  assert.ok(seededRelayEventsRes.data.events.some((e) => e.id === relay4x100 && e.required_team_size === 4));

  // 1. Student registers for 3 individual Athletics events successfully.
  assert.equal((await request(`/registrations/event/${indAth1}`, { method: 'POST', token: cheStudents[0].token })).status, 201);
  assert.equal((await request(`/registrations/event/${indAth2}`, { method: 'POST', token: cheStudents[0].token })).status, 201);
  assert.equal((await request(`/registrations/event/${indAth3}`, { method: 'POST', token: cheStudents[0].token })).status, 201);

  // Duplicate individual Athletics registration rejected
  assert.equal((await request(`/registrations/event/${indAth1}`, { method: 'POST', token: cheStudents[0].token })).status, 409);

  // 2. Student blocked from registering for a 4th individual Athletics event.
  const fourthRes = await request(`/registrations/event/${indAth4}`, { method: 'POST', token: cheStudents[0].token });
  assert.equal(fourthRes.status, 400);
  assert.match(fourthRes.data.error, /3 individual Athletics/i);

  // 3. Students unable to add themselves or others to relay teams (all endpoints)
  assert.equal((await request(`/registrations/event/${relay4x100}`, { method: 'POST', token: cheStudents[1].token })).status, 403);
  assert.equal(
    (await request(`/group-registrations/event/${relay4x100}`, {
      method: 'POST',
      token: cheStudents[1].token,
      body: { prns: [cheStudents[2].prn, cheStudents[3].prn, cheStudents[4].prn], team_name: 'Student Relay Attempt' },
    })).status,
    403
  );
  assert.equal(
    (await request(`/relay/events/${relay4x100}/teams`, {
      method: 'POST',
      token: cheStudents[1].token,
      body: { studentIds: [cheStudents[1].id, cheStudents[2].id, cheStudents[3].id, cheStudents[4].id] },
    })).status,
    403
  );
  // Also blocked in /api/teams for 'Athletics Relay' sport
  assert.equal(
    (await request('/teams', {
      method: 'POST',
      token: cheStudents[1].token,
      body: { name: 'Stu Relay Team', sport: 'Athletics Relay' },
    })).status,
    403
  );

  // 4. Unauthorized users (unauthenticated, judge, admin) blocked from relay management
  assert.equal((await request('/relay/events')).status, 401);
  assert.equal((await request('/relay/events', { token: judge })).status, 403);
  assert.equal((await request('/relay/events', { token: admin })).status, 403);
  assert.equal(
    (await request(`/relay/events/${relay4x100}/teams`, {
      method: 'POST',
      token: admin,
      body: { studentIds: [cheStudents[0].id, cheStudents[1].id, cheStudents[2].id, cheStudents[3].id] },
    })).status,
    403
  );

  // 5. Tutor can view eligible students strictly from their own department
  const eligChe = await request(`/relay/events/${relay4x100}/eligible-students`, { token: tutorChe.token });
  assert.equal(eligChe.status, 200);
  assert.equal(eligChe.data.department_code, 'CHE');
  assert.ok(eligChe.data.students.every((s) => s.department_code === 'CHE'));
  assert.ok(!eligChe.data.students.some((s) => s.department_code === 'CE'));

  // 6. Tutors blocked from adding students from another department (even with forged department_code in request body)
  const crossDeptAttempt = await request(`/relay/events/${relay4x100}/teams`, {
    method: 'POST',
    token: tutorChe.token,
    body: {
      department_code: 'CE',
      studentIds: [cheStudents[0].id, cheStudents[1].id, cheStudents[2].id, ceStudents[0].id],
    },
  });
  assert.equal(crossDeptAttempt.status, 403);

  const crossDeptStudentOnly = await request(`/relay/events/${relay4x100}/teams`, {
    method: 'POST',
    token: tutorChe.token,
    body: {
      studentIds: [cheStudents[0].id, cheStudents[1].id, cheStudents[2].id, ceStudents[0].id],
    },
  });
  assert.equal(crossDeptStudentOnly.status, 403);

  // 7. Duplicate relay members rejected
  const dupRelayCreate = await request(`/relay/events/${relay4x100}/teams`, {
    method: 'POST',
    token: tutorChe.token,
    body: {
      studentIds: [cheStudents[0].id, cheStudents[1].id, cheStudents[2].id, cheStudents[1].id],
    },
  });
  assert.equal(dupRelayCreate.status, 400);
  assert.match(dupRelayCreate.data.error, /duplicate/i);

  // 8. Incorrect relay team sizes rejected (too few and too many)
  const tooFew = await request(`/relay/events/${relay4x100}/teams`, {
    method: 'POST',
    token: tutorChe.token,
    body: {
      studentIds: [cheStudents[0].id, cheStudents[1].id, cheStudents[2].id],
    },
  });
  assert.equal(tooFew.status, 400);
  assert.match(tooFew.data.error, /exactly 4/i);

  const tooMany = await request(`/relay/events/${relay4x100}/teams`, {
    method: 'POST',
    token: tutorChe.token,
    body: {
      studentIds: [cheStudents[0].id, cheStudents[1].id, cheStudents[2].id, cheStudents[3].id, cheStudents[4].id],
    },
  });
  assert.equal(tooMany.status, 400);
  assert.match(tooMany.data.error, /exactly 4/i);

  // 9. Tutor successfully adds students from own department (including cheStudents[0] who already has 3 individual Athletics events!)
  const createRelayOk = await request(`/relay/events/${relay4x100}/teams`, {
    method: 'POST',
    token: tutorChe.token,
    body: {
      studentIds: [cheStudents[0].id, cheStudents[1].id, cheStudents[2].id, cheStudents[3].id],
      team_name: 'CHE Lightning 4x100',
    },
  });
  assert.equal(createRelayOk.status, 201, JSON.stringify(createRelayOk.data));
  const cheTeamId = createRelayOk.data.id;
  assert.equal(createRelayOk.data.status, 'complete');
  assert.equal(createRelayOk.data.members.length, 4);

  // Relay registration MUST NOT count toward the 3 individual Athletics limit (test on cheStudents[1] who had 0 individual Athletics)
  assert.equal((await request(`/registrations/event/${indAth1}`, { method: 'POST', token: cheStudents[1].token })).status, 201);
  assert.equal((await request(`/registrations/event/${indAth2}`, { method: 'POST', token: cheStudents[1].token })).status, 201);
  assert.equal((await request(`/registrations/event/${indAth3}`, { method: 'POST', token: cheStudents[1].token })).status, 201);
  assert.equal((await request(`/registrations/event/${indAth4}`, { method: 'POST', token: cheStudents[1].token })).status, 400);

  // View existing relay team members
  const cheTeamsList = await request(`/relay/events/${relay4x100}/teams`, { token: tutorChe.token });
  assert.equal(cheTeamsList.status, 200);
  assert.equal(cheTeamsList.data.length, 1);
  assert.equal(cheTeamsList.data[0].members.length, 4);

  // Cross-department tutor cannot view, modify, add to, or delete CHE's relay team
  const ceTeamsView = await request(`/relay/events/${relay4x100}/teams`, { token: tutorCe.token });
  assert.equal(ceTeamsView.status, 200);
  assert.equal(ceTeamsView.data.length, 0);

  assert.equal(
    (await request(`/relay/teams/${cheTeamId}`, {
      method: 'PUT',
      token: tutorCe.token,
      body: { studentIds: ceStudents.map((s) => s.id) },
    })).status,
    403
  );
  assert.equal(
    (await request(`/relay/teams/${cheTeamId}/members`, {
      method: 'POST',
      token: tutorCe.token,
      body: { studentId: ceStudents[0].id },
    })).status,
    403
  );
  assert.equal(
    (await request(`/relay/teams/${cheTeamId}/members/${cheStudents[3].id}`, {
      method: 'DELETE',
      token: tutorCe.token,
    })).status,
    403
  );
  assert.equal((await request(`/relay/teams/${cheTeamId}`, { method: 'DELETE', token: tutorCe.token })).status, 403);

  // Adding a 5th member when team is full is rejected
  assert.equal(
    (await request(`/relay/teams/${cheTeamId}/members`, {
      method: 'POST',
      token: tutorChe.token,
      body: { studentId: cheStudents[4].id },
    })).status,
    400
  );

  // Remove a member and add replacement (plus test duplicate add & cross-dept add rejection)
  const remRes = await request(`/relay/teams/${cheTeamId}/members/${cheStudents[3].id}`, {
    method: 'DELETE',
    token: tutorChe.token,
  });
  assert.equal(remRes.status, 200);
  assert.equal(remRes.data.status, 'pending');
  assert.equal(remRes.data.members.length, 3);

  // Cannot add duplicate existing member or cross-department member
  assert.equal(
    (await request(`/relay/teams/${cheTeamId}/members`, {
      method: 'POST',
      token: tutorChe.token,
      body: { studentId: cheStudents[1].id },
    })).status,
    409
  );
  assert.equal(
    (await request(`/relay/teams/${cheTeamId}/members`, {
      method: 'POST',
      token: tutorChe.token,
      body: { studentId: ceStudents[0].id },
    })).status,
    403
  );

  // 10a. Concurrent member additions to fill the 4th slot -> only 1 succeeds, other fails with 400
  const [addA, addB] = await Promise.all([
    request(`/relay/teams/${cheTeamId}/members`, {
      method: 'POST',
      token: tutorChe.token,
      body: { studentId: cheStudents[4].id },
    }),
    request(`/relay/teams/${cheTeamId}/members`, {
      method: 'POST',
      token: tutorChe.token,
      body: { studentId: cheStudents[5].id },
    }),
  ]);
  assert.deepEqual([addA.status, addB.status].sort((x, y) => x - y), [201, 400]);

  // Replace via PUT /relay/teams/:groupId atomically
  const putReplace = await request(`/relay/teams/${cheTeamId}`, {
    method: 'PUT',
    token: tutorChe.token,
    body: {
      studentIds: [cheStudents[0].id, cheStudents[1].id, cheStudents[2].id, cheStudents[3].id],
      team_name: 'CHE Lightning 4x100 Updated',
    },
  });
  assert.equal(putReplace.status, 200, JSON.stringify(putReplace.data));
  assert.equal(putReplace.data.status, 'complete');
  assert.equal(putReplace.data.members.length, 4);

  // 10b. Concurrent individual Athletics registrations cannot exceed 3
  const concIndEvents = [indAth1, indAth2, indAth3, indAth4, await createEvent('RelayTest High Jump', 1)];
  const concIndRes = await Promise.all(
    concIndEvents.map((eid) => request(`/registrations/event/${eid}`, { method: 'POST', token: cheStudents[2].token }))
  );
  assert.equal(concIndRes.filter((r) => r.status === 201).length, 3);
  assert.equal(concIndRes.filter((r) => r.status === 400).length, 2);

  // 10c. Concurrent relay registrations competing for limited capacity (max_participants = 8 -> only 2 teams of 4 can fit)
  // Have CHE try 2 teams concurrently (overlapping or distinct) + CE try 1 team concurrently = 3 concurrent team creations for 2 team slots
  const extraChe = [];
  for (let i = 7; i <= 10; i++) {
    extraChe.push(await createStudent(`CHE Runner ${i}`, `RELCHE${i.toString().padStart(2, '0')}`, 'CHE'));
  }
  const [concR1, concR2, concR3] = await Promise.all([
    request(`/relay/events/${relay4x400}/teams`, {
      method: 'POST',
      token: tutorChe.token,
      body: { studentIds: [cheStudents[0].id, cheStudents[1].id, cheStudents[2].id, cheStudents[3].id], team_name: 'CHE A' },
    }),
    request(`/relay/events/${relay4x400}/teams`, {
      method: 'POST',
      token: tutorChe.token,
      body: { studentIds: extraChe.map((s) => s.id), team_name: 'CHE B' },
    }),
    request(`/relay/events/${relay4x400}/teams`, {
      method: 'POST',
      token: tutorCe.token,
      body: { studentIds: ceStudents.map((s) => s.id), team_name: 'CE A' },
    }),
  ]);
  const relayStatuses = [concR1.status, concR2.status, concR3.status];
  assert.equal(relayStatuses.filter((s) => s === 201).length, 2);
  assert.equal(relayStatuses.filter((s) => s === 400).length, 1);

  // Also check concurrent duplicate student in relay teams (tutorChe tries two concurrent teams sharing cheStudents[4])
  const relayDupTarget = await createEvent('4x200m Relay Conc', 4, 16);
  const [dupTeam1, dupTeam2] = await Promise.all([
    request(`/relay/events/${relayDupTarget}/teams`, {
      method: 'POST',
      token: tutorChe.token,
      body: { studentIds: [cheStudents[4].id, cheStudents[0].id, cheStudents[1].id, cheStudents[2].id], team_name: 'Dup Race 1' },
    }),
    request(`/relay/events/${relayDupTarget}/teams`, {
      method: 'POST',
      token: tutorChe.token,
      body: { studentIds: [cheStudents[4].id, extraChe[0].id, extraChe[1].id, extraChe[2].id], team_name: 'Dup Race 2' },
    }),
  ]);
  assert.deepEqual([dupTeam1.status, dupTeam2.status].sort((a, b) => a - b), [201, 409]);
});
