const colors = require('tailwindcss/colors');

// Keep Tailwind's utilities available to every existing screen while resolving
// surfaces and readable accent text through the active theme.
const channels = (hex) => {
  const value = hex.replace('#', '');
  return [0, 2, 4].map((offset) => parseInt(value.slice(offset, offset + 2), 16)).join(' ');
};
const token = (name, hex) => `rgb(var(--tx-${name}, ${channels(hex)}) / <alpha-value>)`;
const shades = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
const accents = ['indigo', 'blue', 'sky', 'cyan', 'teal', 'emerald', 'green', 'violet', 'purple', 'pink', 'rose', 'red', 'amber', 'orange'];
const gray = Object.fromEntries(shades.map((shade) => [shade, token(`gray-${shade}`, colors.gray[shade])]));
const accentTokens = (kind, levels) => Object.fromEntries(accents.map((name) => [
  name, Object.fromEntries(levels.map((shade) => [shade, token(`${name}-${kind}-${shade}`, colors[name][shade])]))
]));
const readableAccentText = Object.fromEntries(accents.map((name) => [name, {
  ...Object.fromEntries([300, 400, 500, 600].map((shade) => [shade, token(`${name}-ink-600`, colors[name][700])])),
  ...Object.fromEntries([700, 800, 900].map((shade) => [shade, token(`${name}-ink-${shade}`, colors[name][shade])])),
}]));

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: { gray, primary: { DEFAULT: '#4F46E5', dark: '#4338CA', light: '#818CF8' } },
      backgroundColor: {
        white: 'rgb(var(--tx-surface) / <alpha-value>)',
        ...Object.fromEntries(accents.map(name => [name, {
          ...accentTokens('bg', [50, 100, 200])[name], 600: token(`${name}-solid-600`, colors[name][600]),
        }])),
        slate: { 50: gray[50], 100: gray[100] },
      },
      textColor: {
        ...readableAccentText,
        gray: { 300: token('muted-ink', colors.gray[600]), 400: token('muted-ink', colors.gray[600]) },
        slate: { 400: token('muted-ink', colors.gray[600]), 800: gray[800] },
      },
      borderColor: { ...accentTokens('border', [100, 200, 300]) },
    },
  },
  plugins: [],
};
