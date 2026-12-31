export function CategoryBadge({ name, color }: { name?: string; color?: string }) {
  if (!name) return null;
  const colorMap: Record<string, string> = {
    'Arts': 'badge-purple',
    'Sports': 'badge-green',
    'Track & Field': 'badge-amber',
  };
  const baseName = name.replace(/\s*[-–—]\s*(Boys|Girls)$/i, '');
  return <span className={colorMap[baseName] || 'badge-gray'}>{name}</span>;
}
