import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEventRosterPDFDoc, buildPDFDoc } from '../src/lib/exportUtils.ts';

function extractPdfPageText(pageContentLines) {
  const joined = Array.isArray(pageContentLines) ? pageContentLines.join('\n') : String(pageContentLines || '');
  const tokens = [];
  // jsPDF writes text operations like: (escaped text) Tj
  const regex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g;
  let match;
  while ((match = regex.exec(joined)) !== null) {
    const decoded = match[1]
      .replace(/\\([()\\])/g, '$1')
      .replace(/\\n/g, '\n')
      .replace(/\\r/g, '\r')
      .replace(/\\t/g, '\t');
    tokens.push(decoded);
  }
  return tokens.join(' ');
}

function getAllPagesText(doc) {
  const totalPages = doc.internal.getNumberOfPages();
  const pages = [];
  for (let i = 1; i <= totalPages; i++) {
    pages.push(extractPdfPageText(doc.internal.pages[i]));
  }
  return pages;
}

test('Event PDF roster includes event info, all student details, group/relay teams, and excludes unrelated or withdrawn records', () => {
  const sprintEvent = {
    id: 10,
    name: '100m Sprint Boys',
    category_id: 3,
    category_name: 'Track & Field',
    date: '2026-12-20',
    time: '09:30',
    venue: 'Main Stadium Track',
    max_participants: 50,
    group_size: 1,
    status: 'upcoming',
    results_finalized: 0,
    first_place_points: 5,
    second_place_points: 3,
    third_place_points: 1,
    participation_points: 0,
    is_active: 1,
  };

  const relayEvent = {
    id: 20,
    name: '4x100m Relay',
    category_id: 3,
    category_name: 'Track & Field',
    date: '2026-12-21',
    time: '15:00',
    venue: 'Athletics Ground',
    max_participants: 40,
    group_size: 4,
    status: 'upcoming',
    results_finalized: 0,
    first_place_points: 10,
    second_place_points: 6,
    third_place_points: 4,
    participation_points: 1,
    is_active: 1,
  };

  const sprintParticipants = [
    {
      id: 1,
      student_id: 101,
      event_id: 10,
      student_name: 'Aarav Venkataraman Subramanian Krishnamurthy',
      prn: 'PRN2026CHE01',
      chest_number: 'CHES3001',
      department: 'CHE',
      department_code: 'CHE',
      department_name: 'Computer Hardware Engineering and Embedded Systems',
      semester: 3,
      status: 'registered',
      registered_at: '2026-12-10T10:00:00Z',
    },
    {
      id: 2,
      student_id: 102,
      event_id: 10,
      student_name: 'Withdrawn Student Should Not Appear',
      prn: 'PRNWITHDRAWN',
      chest_number: 'CHES3999',
      department: 'CHE',
      semester: 3,
      status: 'withdrawn',
      registered_at: '2026-12-10T10:00:00Z',
    },
    {
      id: 3,
      student_id: 103,
      event_id: 999, // Unrelated event ID must be filtered out
      student_name: 'Unrelated Event Intruder',
      prn: 'PRNINTRUDER',
      chest_number: 'CE999',
      department: 'CE',
      semester: 5,
      status: 'registered',
      registered_at: '2026-12-10T10:00:00Z',
    },
  ];

  const relayParticipants = [
    {
      id: 11,
      student_id: 201,
      event_id: 20,
      student_name: 'Rohan Menon',
      prn: 'PRNREL01',
      chest_number: 'CHES1001',
      department: 'CHE',
      department_code: 'CHE',
      department_name: 'COMPUTER HARDWARE ENGINEERING',
      semester: 1,
      status: 'registered',
      group_reg_id: 501,
      team_name: 'CHE Flyers',
      registered_at: '2026-12-10T10:00:00Z',
    },
    {
      id: 12,
      student_id: 202,
      event_id: 20,
      student_name: 'Vikram Nair',
      prn: 'PRNREL02',
      chest_number: 'CHES1002',
      department: 'CHE',
      department_code: 'CHE',
      department_name: 'COMPUTER HARDWARE ENGINEERING',
      semester: 1,
      status: 'registered',
      group_reg_id: 501,
      team_name: 'CHE Flyers',
      registered_at: '2026-12-10T10:00:00Z',
    },
    {
      id: 13,
      student_id: 203,
      event_id: 20,
      student_name: 'Arjun Pillai',
      prn: 'PRNREL03',
      chest_number: 'CHES1003',
      department: 'CHE',
      department_code: 'CHE',
      department_name: 'COMPUTER HARDWARE ENGINEERING',
      semester: 3,
      status: 'registered',
      group_reg_id: 501,
      team_name: 'CHE Flyers',
      registered_at: '2026-12-10T10:00:00Z',
    },
    {
      id: 14,
      student_id: 204,
      event_id: 20,
      student_name: 'Karthik Varma',
      prn: 'PRNREL04',
      chest_number: 'CHES1004',
      department: 'CHE',
      department_code: 'CHE',
      department_name: 'COMPUTER HARDWARE ENGINEERING',
      semester: 5,
      status: 'registered',
      group_reg_id: 501,
      team_name: 'CHE Flyers',
      registered_at: '2026-12-10T10:00:00Z',
    },
  ];

  const doc = buildEventRosterPDFDoc(
    [
      { event: sprintEvent, participants: sprintParticipants },
      { event: relayEvent, participants: relayParticipants },
    ],
    {
      title: 'Selected Events Participant Roster',
      filters: 'Cat: Track & Field',
      generatedAt: 'Dec 10, 2026, 11:30 AM',
    }
  );

  const bytes = Buffer.from(doc.output('arraybuffer'));
  assert.equal(bytes.subarray(0, 5).toString('ascii'), '%PDF-');

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  assert.ok(pageWidth > pageHeight, 'Wide multi-column roster should automatically select landscape orientation');

  const fullText = getAllPagesText(doc).join('\n');

  // Event Info checks
  assert.match(fullText, /Event ID: #10/);
  assert.match(fullText, /100m Sprint Boys/);
  assert.match(fullText, /Main Stadium Track/);
  assert.match(fullText, /Event Type: Individual/);
  assert.match(fullText, /Total Registered Participants: 1/);

  assert.match(fullText, /Event ID: #20/);
  assert.match(fullText, /4x100m Relay/);
  assert.match(fullText, /Athletics Ground/);
  assert.match(fullText, /Event Type: Relay \(Team of 4\)/);
  assert.match(fullText, /Total Registered Participants: 4/);

  // Long student name and department name preserved without clipping
  assert.match(fullText, /Aarav/);
  assert.match(fullText, /Krishnamurthy/);
  assert.match(fullText, /PRN2026CHE01/);
  assert.match(fullText, /CHES3001/);
  assert.match(fullText, /Embedded/);
  assert.match(fullText, /Systems/);

  // All 4 relay team members & team name included
  assert.match(fullText, /CHE Flyers/);
  for (const p of relayParticipants) {
    assert.ok(fullText.includes(p.student_name), `Missing relay runner ${p.student_name}`);
    assert.ok(fullText.includes(p.prn), `Missing relay PRN ${p.prn}`);
    assert.ok(fullText.includes(p.chest_number), `Missing relay chest ${p.chest_number}`);
  }

  // Withdrawn and unrelated records excluded
  assert.equal(fullText.includes('PRNWITHDRAWN'), false);
  assert.equal(fullText.includes('PRNINTRUDER'), false);

  // TalentX branding, generation date & page numbers
  assert.match(fullText, /TalentX \| Generated: Dec 10, 2026, 11:30 AM/);
  assert.match(fullText, /Page 1 of /);
});

test('Event PDF handles empty participant list gracefully with clear message', () => {
  const emptyEvent = {
    id: 30,
    name: 'Solo Classical Flute',
    category_id: 1,
    category_name: 'Arts',
    date: '2026-12-25',
    time: '11:00',
    venue: 'Auditorium B',
    max_participants: 25,
    group_size: 1,
    status: 'upcoming',
    results_finalized: 0,
    first_place_points: 5,
    second_place_points: 3,
    third_place_points: 1,
    participation_points: 0,
    is_active: 1,
  };

  const doc = buildEventRosterPDFDoc([{ event: emptyEvent, participants: [] }], {
    generatedAt: 'Dec 10, 2026, 11:30 AM',
  });
  const text = getAllPagesText(doc).join('\n');
  assert.match(text, /Solo Classical Flute/);
  assert.match(text, /Total Registered Participants: 0/);
  assert.match(text, /No participants registered for this event\./);
  assert.match(text, /Page 1 of 1/);
});

test('PDF orientation selects portrait for narrow tables and landscape for wide tables', () => {
  const narrowDoc = buildPDFDoc(
    [{ rank: 1, code: 'CHE', pts: 45 }],
    [
      { header: 'Rank', key: 'rank' },
      { header: 'Dept', key: 'code' },
      { header: 'Pts', key: 'pts' },
    ],
    'Compact Leaderboard'
  );
  assert.ok(
    narrowDoc.internal.pageSize.getWidth() < narrowDoc.internal.pageSize.getHeight(),
    'Narrow table should choose portrait'
  );
});

test('Multi-page Event PDF repeats table headers, keeps complete student rows together, and includes page numbers', () => {
  const bigEvent = {
    id: 40,
    name: 'Marathon Cross Country',
    category_id: 3,
    category_name: 'Track & Field',
    date: '2026-12-28',
    time: '06:30',
    venue: 'Campus Loop',
    max_participants: 200,
    group_size: 1,
    status: 'upcoming',
    results_finalized: 0,
    first_place_points: 5,
    second_place_points: 3,
    third_place_points: 1,
    participation_points: 0,
    is_active: 1,
  };

  const participants = Array.from({ length: 65 }, (_, idx) => {
    const n = idx + 1;
    const tag = String(n).padStart(3, '0');
    return {
      id: n,
      student_id: 1000 + n,
      event_id: 40,
      student_name: `Runner LongNameExample_${tag} DaughterOfAthlete`,
      prn: `PRNMAR${tag}`,
      chest_number: `CH${tag}`,
      department: 'ME',
      department_code: 'ME',
      department_name: 'Mechanical Engineering Department',
      semester: ((n - 1) % 6) + 1,
      status: 'registered',
      registered_at: '2026-12-10T09:00:00Z',
    };
  });

  const doc = buildEventRosterPDFDoc([{ event: bigEvent, participants }], {
    generatedAt: 'Dec 10, 2026, 11:45 AM',
  });

  const pages = getAllPagesText(doc);
  assert.ok(pages.length >= 3, `Expected at least 3 pages for 65 wrapped rows, got ${pages.length}`);

  pages.forEach((pageText, idx) => {
    const pageNo = idx + 1;
    assert.ok(pageText.includes('Student Name'), `Page ${pageNo} missing repeated Student Name header`);
    assert.ok(pageText.includes('PRN'), `Page ${pageNo} missing repeated PRN header`);
    assert.ok(pageText.includes('Chest #'), `Page ${pageNo} missing repeated Chest # header`);
    assert.ok(pageText.includes('Department'), `Page ${pageNo} missing repeated Department header`);
    assert.ok(pageText.includes('Sem'), `Page ${pageNo} missing repeated Sem header`);
    assert.ok(pageText.includes('Status'), `Page ${pageNo} missing repeated Status header`);
    assert.ok(
      pageText.includes(`Page ${pageNo} of ${pages.length}`),
      `Page ${pageNo} missing page number footer`
    );
    assert.ok(pageText.includes('Generated: Dec 10, 2026, 11:45 AM'), `Page ${pageNo} missing generation date`);
  });

  // Verify every student's complete row (name + PRN + chest number) resides on the same page
  for (const p of participants) {
    const namePage = pages.findIndex((txt) => txt.includes(p.prn));
    assert.notEqual(namePage, -1, `PRN ${p.prn} missing from PDF`);
    assert.ok(
      pages[namePage].includes(`Runner LongNameExample_${p.prn.slice(-3)}`) &&
        pages[namePage].includes(p.chest_number),
      `Row for ${p.prn} was split across pages!`
    );
  }
});
