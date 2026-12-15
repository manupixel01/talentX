export function getPendingBadge(count: number): { text: string; ariaLabel: string } | null {
  if (!Number.isFinite(count) || count < 1) return null;
  return {
    text: count > 99 ? '99+' : String(count),
    ariaLabel: `${count} pending`,
  };
}
