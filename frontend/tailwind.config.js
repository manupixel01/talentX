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

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: { gray, primary: { DEFAULT: '#4F46E5', dark: '#4338CA', light: '#818CF8' } },
      backgroundColor: {
        white: 'rgb(var(--tx-surface) / <alpha-value>)',
        ...accentTokens('bg', [50, 100, 200]),
        slate: { 50: gray[50], 100: gray[100] },
      },
      textColor: { ...accentTokens('ink', [600, 700, 800, 900]), slate: { 800: gray[800] } },
      borderColor: { ...accentTokens('border', [100, 200, 300]) },
    },
  },
  plugins: [],
};
