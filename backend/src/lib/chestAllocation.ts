import { Prisma } from '@prisma/client';
import { defaultAcademicYear } from './academicYear';

const NEW_RANGE_SIZE = 100;
const MAX_CHEST_NUMBER = 999999;

export class ChestAllocationError extends Error {
  readonly statusCode = 409;
}

export function formatAssignedChestNumber(departmentCode: string, semester: number, number: number): string {
  const department = departmentCode.trim().toUpperCase();
  if (!/^[A-Z0-9]{2,12}$/.test(department)) {
    throw new ChestAllocationError('A valid department is required for chest allocation');
  }
  if (!Number.isInteger(semester) || semester < 1 || semester > 6) {
    throw new ChestAllocationError('Semester must be between 1 and 6 for chest allocation');
  }
  if (!Number.isInteger(number) || number < 1 || number > MAX_CHEST_NUMBER) {
    throw new ChestAllocationError('Chest allocation number is outside the supported range');
  }
  return `${department}S${semester}${number}`;
}

// Range edits and new departments take turns, so two of them cannot claim the same numbers.
export async function lockChestRanges(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended('chest_number_ranges', 0))`;
}

// Gives a new department the block of numbers after the highest range in use.
export async function createChestRange(tx: Prisma.TransactionClient, departmentCode: string): Promise<void> {
  await lockChestRanges(tx);
  const highest = await tx.chestNumberRange.aggregate({ _max: { end_number: true } });
  const start = (highest._max.end_number ?? 0) + 1;
  const end = start + NEW_RANGE_SIZE - 1;
  if (end > MAX_CHEST_NUMBER) {
    throw new ChestAllocationError('No chest numbers are left for a new department. Shorten an existing chest range first.');
  }
  await tx.chestNumberRange.create({ data: { department_code: departmentCode, start_number: start, end_number: end } });
}

export async function currentChestYear(tx: Prisma.TransactionClient): Promise<string> {
  const setting = await tx.systemSetting.findUnique({ where: { key: 'academic_year' }, select: { value: true } });
  return setting?.value?.trim() || defaultAcademicYear();
}

export async function nextAvailableChestNumber(tx: Prisma.TransactionClient, year: string, start: number, end: number): Promise<number | null> {
  const rows = await tx.$queryRaw<Array<{ number: number }>>`
    SELECT candidate AS number FROM (
      SELECT ${start}::int AS candidate
      UNION ALL
      SELECT number_value + 1 FROM chest_number_allocations
      WHERE academic_year = ${year} AND number_value >= ${start} AND number_value < ${end}
    ) candidates
    WHERE candidate <= ${end} AND NOT EXISTS (
      SELECT 1 FROM chest_number_allocations a WHERE a.academic_year = ${year} AND a.number_value = candidate
    ) ORDER BY candidate LIMIT 1`;
  return rows[0]?.number ?? null;
}

// Call inside the same transaction as the operation that needs the number.
export async function allocateChestNumber(tx: Prisma.TransactionClient, studentId: number, year?: string): Promise<string> {
  const students = await tx.$queryRaw<Array<{ department_code: string | null; semester: number; chest_number: string | null }>>`
    SELECT department_code, semester, chest_number FROM students WHERE id = ${studentId} FOR UPDATE`;
  const student = students[0];
  if (!student) throw new ChestAllocationError('Student not found for chest allocation');
  const academicYear = year?.trim() || await currentChestYear(tx);
  const existing = await tx.chestNumberAllocation.findUnique({
    where: { student_id_academic_year: { student_id: studentId, academic_year: academicYear } },
    select: { chest_number: true },
  });
  if (existing) return existing.chest_number;
  if (!student.department_code) throw new ChestAllocationError('Student department is required for chest allocation');
  const ranges = await tx.$queryRaw<Array<{ start_number: number; end_number: number }>>`
    SELECT start_number, end_number FROM chest_number_ranges WHERE department_code = ${student.department_code} FOR UPDATE`;
  const range = ranges[0];
  if (!range) throw new ChestAllocationError(`No chest range configured for ${student.department_code}`);

  const previous = await tx.chestNumberAllocation.findFirst({
    where: { student_id: studentId },
    orderBy: { academic_year: 'desc' },
    select: { chest_number: true, number_value: true },
  });
  const retained = previous || (student.chest_number ? { chest_number: student.chest_number, number_value: /^\d{1,9}$/.test(student.chest_number) ? Number(student.chest_number) : null } : null);
  let number: number | null = null;
  let label: string;
  if (retained) {
    const occupied = await tx.chestNumberAllocation.findFirst({
      where: { academic_year: academicYear, OR: [
        { chest_number: retained.chest_number },
        ...(retained.number_value === null ? [] : [{ number_value: retained.number_value }]),
      ] }, select: { student_id: true },
    });
    if (occupied) throw new ChestAllocationError(`Existing chest number ${retained.chest_number} is already assigned in ${academicYear}. Resolve the conflict before approval.`);
    // Grandfather existing labels, including legacy prefixes and changed ranges.
    label = retained.chest_number;
    number = retained.number_value;
  } else {
    if (!Number.isInteger(student.semester) || student.semester < 1 || student.semester > 6) {
      throw new ChestAllocationError('Semester must be between 1 and 6 for chest allocation');
    }
    number = await nextAvailableChestNumber(tx, academicYear, range.start_number, range.end_number);
    if (number === null) throw new ChestAllocationError(`Chest number range exhausted for ${student.department_code} (${range.start_number}–${range.end_number}) in ${academicYear}`);
    label = formatAssignedChestNumber(student.department_code, student.semester, number);
  }
  await tx.chestNumberAllocation.create({ data: {
    student_id: studentId, academic_year: academicYear, department_code: student.department_code,
    chest_number: label, number_value: number,
  } });
  // Keep the original student label for older records and clients.
  if (!student.chest_number) await tx.student.update({ where: { id: studentId }, data: { chest_number: label }, select: { id: true } });
  return label;
}

// SQL aliases are supplied only by the fixed queries in the application.
export function eventChestNumber(studentAlias = 's', eventAlias = 'e'): string {
  return `COALESCE((SELECT ca.chest_number FROM chest_number_allocations ca
    WHERE ca.student_id = ${studentAlias}.id AND ca.academic_year = COALESCE(${eventAlias}.academic_year,
      (SELECT value FROM system_settings WHERE key = 'academic_year'))), ${studentAlias}.chest_number)`;
}

export async function allocateEventChestNumbers(tx: Prisma.TransactionClient, studentIds: number[], eventId: number) {
  const event = await tx.event.findUnique({ where: { id: eventId }, select: { academic_year: true } });
  if (!event) throw new ChestAllocationError('Event not found for chest allocation');
  for (const id of [...new Set(studentIds)].sort((a, b) => a - b)) {
    await allocateChestNumber(tx, id, event.academic_year || undefined);
  }
}
