import { prisma, OFFICIAL_DEPARTMENTS } from './database';
import { generateTemporaryPassword, hashPasswordSync, validatePasswordStrength } from '../lib/security';

export async function seed(): Promise<void> {
  console.log('Seeding PostgreSQL database...');

  const hash = (pw: string) => hashPasswordSync(pw);

  // Production bootstrap must never create publicly documented demo credentials or records.
  if (process.env.NODE_ENV === 'production') {
    const username = (process.env.INITIAL_SUPERADMIN_USERNAME || '').trim();
    const password = process.env.INITIAL_SUPERADMIN_PASSWORD || '';
    const name = (process.env.INITIAL_SUPERADMIN_NAME || 'Super Administrator').trim();

    if (!/^[a-zA-Z0-9._-]{3,32}$/.test(username)) {
      throw new Error('INITIAL_SUPERADMIN_USERNAME is required and must be 3-32 characters (letters, numbers, dot, underscore or hyphen)');
    }
    const passwordError = validatePasswordStrength(password);
    if (passwordError) throw new Error(`INITIAL_SUPERADMIN_PASSWORD ${passwordError.toLowerCase()}`);
    if (password.length < 16) throw new Error('INITIAL_SUPERADMIN_PASSWORD must contain at least 16 characters');
    if (name.length < 2 || name.length > 100) {
      throw new Error('INITIAL_SUPERADMIN_NAME must be between 2 and 100 characters');
    }

    const currentYear = new Date().getFullYear();
    const academicStart = new Date().getMonth() >= 5 ? currentYear : currentYear - 1;
    const academicYear = (process.env.ACADEMIC_YEAR || `${academicStart}-${academicStart + 1}`).trim();
    const institutionName = (process.env.INSTITUTION_NAME || 'Institution').trim();

    await prisma.$transaction(async (tx) => {
      for (const dept of OFFICIAL_DEPARTMENTS) {
        await tx.department.upsert({
          where: { code: dept.code },
          update: {},
          create: { code: dept.code, name: dept.name, is_active: true },
        });
      }

      const settings = [
        { key: 'institution_name', value: institutionName },
        { key: 'institution_logo', value: '' },
        { key: 'academic_year', value: academicYear },
        { key: 'first_place_points', value: '5' },
        { key: 'second_place_points', value: '3' },
        { key: 'third_place_points', value: '1' },
        { key: 'participation_points', value: '0' },
        { key: 'max_judges_per_event', value: '5' },
        { key: 'allow_student_self_register', value: 'true' },
      ];
      for (const setting of settings) {
        await tx.systemSetting.upsert({
          where: { key: setting.key },
          update: {},
          create: { key: setting.key, value: setting.value },
        });
      }

      const existing = await tx.user.findUnique({ where: { username }, select: { id: true } });
      if (existing) throw new Error('Initial superadmin username already exists; refusing to overwrite it');

      const user = await tx.user.create({
        data: {
          username,
          password_hash: hash(password),
          role: 'superadmin',
          must_change_password: true,
        },
      });
      await tx.admin.create({ data: { user_id: user.id, name } });

      const categories = [
        { name: 'Arts', color: '#8B5CF6', icon: 'palette' },
        { name: 'Sports', color: '#10B981', icon: 'trophy' },
        { name: 'Track & Field', color: '#F59E0B', icon: 'zap' },
        { name: 'Badminton Boys Singles', description: 'Badminton · Boys Singles · 1 player per entry', color: '#10B981', icon: 'trophy' },
        { name: 'Badminton Girls Singles', description: 'Badminton · Girls Singles · 1 player per entry', color: '#EC4899', icon: 'trophy' },
        { name: 'Badminton Boys Doubles', description: 'Badminton · Boys Doubles · 2 players per entry', color: '#059669', icon: 'users' },
        { name: 'Badminton Girls Doubles', description: 'Badminton · Girls Doubles · 2 players per entry', color: '#DB2777', icon: 'users' },
        { name: 'Track & Field Boys', description: 'Track & Field · Boys division', color: '#2563EB', icon: 'activity' },
        { name: 'Track & Field Girls', description: 'Track & Field · Girls division', color: '#7C3AED', icon: 'activity' },
        { name: 'Athletics Boys', description: 'Athletics · Boys division', color: '#2563EB', icon: 'activity' },
        { name: 'Athletics Girls', description: 'Athletics · Girls division', color: '#7C3AED', icon: 'activity' },
      ];
      for (const category of categories) {
        await tx.category.upsert({
          where: { name: category.name },
          update: {},
          create: category,
        });
      }
    }, { timeout: 30000 });

    console.log('Production bootstrap completed without demo users, students, judges, events or registrations.');
    return;
  }

  await prisma.$transaction(async (tx) => {
    // Departments
    for (const dept of OFFICIAL_DEPARTMENTS) {
      await tx.department.upsert({
        where: { code: dept.code },
        update: {},
        create: { code: dept.code, name: dept.name, is_active: true },
      });
    }

    // Settings
    const settings = [
      { key: 'institution_name', value: 'Springfield Academy' },
      { key: 'institution_logo', value: '' },
      { key: 'academic_year', value: '2026-2027' },
      { key: 'first_place_points', value: '5' },
      { key: 'second_place_points', value: '3' },
      { key: 'third_place_points', value: '1' },
      { key: 'participation_points', value: '0' },
      { key: 'max_judges_per_event', value: '5' },
      { key: 'allow_student_self_register', value: 'true' },
    ];
    for (const s of settings) {
      await tx.systemSetting.upsert({
        where: { key: s.key },
        update: {},
        create: { key: s.key, value: s.value },
      });
    }

    // Superadmin
    const sa = await tx.user.create({
      data: { username: 'superadmin', password_hash: hash('Admin@123'), role: 'superadmin', must_change_password: false },
    });
    await tx.admin.create({ data: { user_id: sa.id, name: 'Super Administrator' } });

    // Admins
    const a1 = await tx.user.create({
      data: { username: 'admin1', password_hash: hash('Admin@123'), role: 'admin', must_change_password: false },
    });
    await tx.admin.create({ data: { user_id: a1.id, name: 'Admin One' } });

    const a2 = await tx.user.create({
      data: { username: 'admin2', password_hash: hash('Admin@123'), role: 'admin', must_change_password: false },
    });
    await tx.admin.create({ data: { user_id: a2.id, name: 'Admin Two' } });

    // Judges
    const judgeIds: number[] = [];
    for (let i = 1; i <= 4; i++) {
      const u = await tx.user.create({
        data: { username: `judge${i}`, password_hash: hash('Judge@123'), role: 'judge', must_change_password: false },
      });
      const j = await tx.judge.create({ data: { user_id: u.id, name: `Judge ${i}` } });
      judgeIds.push(j.id);
    }

    // Categories
    const cArts = await tx.category.create({ data: { name: 'Arts', color: '#8B5CF6', icon: 'palette' } });
    const cSports = await tx.category.create({ data: { name: 'Sports', color: '#10B981', icon: 'trophy' } });
    const cTrack = await tx.category.create({ data: { name: 'Track & Field', color: '#F59E0B', icon: 'zap' } });
    const divisionCategories = [
      { name: 'Badminton Boys Singles', description: 'Badminton · Boys Singles · 1 player per entry', color: '#10B981', icon: 'trophy' },
      { name: 'Badminton Girls Singles', description: 'Badminton · Girls Singles · 1 player per entry', color: '#EC4899', icon: 'trophy' },
      { name: 'Badminton Boys Doubles', description: 'Badminton · Boys Doubles · 2 players per entry', color: '#059669', icon: 'users' },
      { name: 'Badminton Girls Doubles', description: 'Badminton · Girls Doubles · 2 players per entry', color: '#DB2777', icon: 'users' },
      { name: 'Track & Field Boys', description: 'Track & Field · Boys division', color: '#2563EB', icon: 'activity' },
      { name: 'Track & Field Girls', description: 'Track & Field · Girls division', color: '#7C3AED', icon: 'activity' },
      { name: 'Athletics Boys', description: 'Athletics · Boys division', color: '#2563EB', icon: 'activity' },
      { name: 'Athletics Girls', description: 'Athletics · Girls division', color: '#7C3AED', icon: 'activity' },
    ];
    for (const category of divisionCategories) {
      await tx.category.upsert({ where: { name: category.name }, update: {}, create: category });
    }

    // Events
    const eventDate = new Date(Date.now() + 7 * 86400000);
    const eventDateOnly = new Date(Date.UTC(eventDate.getUTCFullYear(), eventDate.getUTCMonth(), eventDate.getUTCDate()));

    const artsEvents = [
      'Pencil Drawing (General - Boys/Girls)', 'Water Colour Painting (General - Boys/Girls)', 'Oil Painting (General - Boys/Girls)', 'Cartoon (General - Boys/Girls)', 'Collage (General - Boys/Girls)',
      'Classical Music - Boys', 'Classical Music - Girls', 'Light Music - Boys', 'Light Music - Girls', 'Mappilappattu - Boys', 'Mappilappattu - Girls',
      'Violin', 'Guitar', 'Flute', 'Chenda Thayambaka', 'Mridangam', 'Tabla',
      'Kathakali', 'Ottanthullal - Boys', 'Ottanthullal - Girls', 'Folk Dance - Boys', 'Folk Dance - Girls', 'Bharatanatyam - Boys', 'Bharatanatyam - Girls', 'Kuchipudi', 'Chakyarkoothu', 'Mohiniyattam - Girls',
      'Speech - Malayalam', 'Speech - English', 'Essay - Malayalam', 'Essay - English', 'Story Writing - Malayalam', 'Story Writing - English', 'Poetry Writing - Malayalam', 'Poetry Writing - English',
      'Poetry Recitation - Malayalam - Boys', 'Poetry Recitation - Malayalam - Girls', 'Poetry Recitation - English - Boys', 'Poetry Recitation - English - Girls',
      'Mono Act - Boys', 'Mono Act - Girls', 'Mimicry - Boys', 'Mimicry - Girls', 'Kathaprasangam (1 Main + 4 Backing)',
      'Group Dance - Girls (7 Participants)', 'Thiruvathira - Girls (10 Participants)', 'Margamkali - Girls (7 Participants)', 'Vattappattu - Boys (10 Participants)',
      'Group Song (7 Participants)', 'Instrumental Ensemble (7 Participants)', 'Malayalam Drama (10 Participants)', 'English Drama (10 Participants)', 'Mookabhinaya (7 Participants)', 'Chendamelam (7 Participants)', 'Panchavadyam (7 Participants)', 'Vrindavadyam (7 Participants)', 'Folk Song (6 Participants)',
      'Parichamuttukali - Boys (8 Participants)', 'Kolkali - Boys (12 Participants)', 'Dafmuttu - Boys (10 Participants)', 'Poorakkali - Boys (12 Participants)',
      'Patriotic Song (7 Participants)',
    ];
    const sportsEvents = ['Football', 'Cricket', 'Volleyball', 'Badminton'];
    const trackEvents = ['100m Sprint', '200m Sprint', 'Long Jump', 'High Jump', 'Shot Put', '4x100m Relay'];

    const eventIds: number[] = [];
    const createSeedEvents = async (names: string[], categoryId: number) => {
      for (const name of names) {
        const ev = await tx.event.create({
          data: {
            name,
            category_id: categoryId,
            date: eventDateOnly,
            time: '10:00',
            venue: 'Main Hall',
            max_participants: 50,
            status: 'upcoming',
            first_place_points: 5,
            second_place_points: 3,
            third_place_points: 1,
          },
        });
        eventIds.push(ev.id);
      }
    };

    await createSeedEvents(artsEvents, cArts.id);
    await createSeedEvents(sportsEvents, cSports.id);
    await createSeedEvents(trackEvents, cTrack.id);

    // Students (unique temporary password per student, forced change on first login)
    const studentIds: number[] = [];
    const classes = ['Class 10', 'Class 11', 'Class 12'];
    const divisions = ['A', 'B'];
    const genders = ['male', 'female'];

    for (let i = 1; i <= 15; i++) {
      const num = i.toString().padStart(3, '0');
      const tempPassword = generateTemporaryPassword();
      const u = await tx.user.create({
        data: { username: `student${num}`, password_hash: hash(tempPassword), role: 'student', must_change_password: true },
      });
      const st = await tx.student.create({
        data: {
          user_id: u.id,
          student_id: `STU2024${num}`,
          prn: `PRN2024${num}`,
          name: `Student ${i}`,
          class_course: classes[i % 3],
          division: divisions[i % 2],
          gender: genders[i % 2],
          chest_number: `C${num}`,
        },
      });
      studentIds.push(st.id);
    }

    // Registrations & Judges Assignments
    for (let i = 0; i < 5; i++) {
      for (let j = 0; j < 5; j++) {
        await tx.eventRegistration.create({
          data: {
            student_id: studentIds[i * 2 + j],
            event_id: eventIds[i],
            status: 'confirmed',
            approval_status: 'approved',
          },
        });
      }
      await tx.judgeAssignment.create({ data: { judge_id: judgeIds[0], event_id: eventIds[i] } });
      await tx.judgeAssignment.create({ data: { judge_id: judgeIds[1], event_id: eventIds[i] } });
    }
  }, { timeout: 30000 });

  console.log('Seeding completed.');
}
