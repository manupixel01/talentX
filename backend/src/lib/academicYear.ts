export function defaultAcademicYear(): string {
  const now = new Date();
  const start = now.getFullYear() - (now.getMonth() < 5 ? 1 : 0);
  return (process.env.ACADEMIC_YEAR || `${start}-${start + 1}`).trim();
}
