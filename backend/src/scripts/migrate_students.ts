import { prisma, closeDB } from '../db/database';
import { allocateChestNumber } from '../lib/chestAllocation';

// Explicit maintenance command. Existing assignments are retained.
export async function runDataMigration() {
  const students = await prisma.student.findMany({
    where: { user: { approval_status: 'approved' } },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  for (const student of students) {
    await prisma.$transaction(tx => allocateChestNumber(tx, student.id));
  }
  console.log(`Checked chest allocations for ${students.length} approved students.`);
}

if (require.main === module) {
  runDataMigration().catch(() => {
    console.error('Chest allocation maintenance failed. Review department ranges and existing allocations.');
    process.exitCode = 1;
  }).finally(() => closeDB());
}
