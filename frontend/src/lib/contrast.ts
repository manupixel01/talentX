export function contrastingInk(hex: string): string {
  const match = /^#([\da-f]{6}|[\da-f]{3})$/i.exec(hex.trim());
  if (!match) return '#ffffff';
  const value = match[1].length === 3 ? [...match[1]].map(char => char + char).join('') : match[1];
  const [r, g, b] = [0, 2, 4].map(index => {
    const channel = parseInt(value.slice(index, index + 2), 16) / 255;
    return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
  });
  const luminance = .2126 * r + .7152 * g + .0722 * b;
  return (luminance + .05) / .05 >= 1.05 / (luminance + .05) ? '#000000' : '#ffffff';
}
