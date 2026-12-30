export const DEPARTMENTS = [
  { code: 'CHE', name: 'COMPUTER HARDWARE ENGINEERING' },
  { code: 'CE', name: 'CIVIL ENGINEERING' },
  { code: 'ME', name: 'MECHANICAL ENGINEERING' },
  { code: 'ELE', name: 'ELECTRICAL ENGINEERING' },
  { code: 'EEE', name: 'ELECTRONICS ENGINEERING' },
  { code: 'IE', name: 'INSTRUMENTATION ENGINEERING' },
];

export function getBranchClassification(deptCode: string, semester: number) {
  if (deptCode === 'CHE' && semester <= 2) {
    return {
      branchCode: 'CG',
      branchName: 'Computer Science and Technology',
    };
  }
  return { branchCode: null, branchName: null };
}

/**
 * Remove exactly the two leading padding zeros from legacy numeric chest labels.
 * Current generated identifiers include a department/semester prefix and are
 * deliberately left unchanged. This is a display/export helper; never persist
 * its result because chest_number is the unique assigned identifier.
 */
export function formatChestNumber(value: string | null | undefined): string {
  if (!value) return '';
  return /^00\d+$/.test(value) ? value.slice(2) : value;
}
