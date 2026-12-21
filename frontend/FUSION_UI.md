# TalentX Fusion UI

## Theme

The theme starts in system mode. The control in each portal header and public
login screen saves the choice in local storage. The script in `index.html`
sets the initial theme before the app loads; `ThemeProvider` follows system
changes and synchronizes preferences between tabs.

`src/theme-tokens.css` defines surface, text, border, chart, and accent tokens.
The Tailwind configuration connects existing utilities to those tokens.
`src/fusion.css` provides shared surfaces, navigation, focus feedback, and
responsive effects. Use the existing `card`, `form-input`, button, badge, and
table classes for new screens. Keep text on solid accent surfaces light.

## Motion

`src/components/motion/Transitions.tsx` contains the page, dialog, reveal,
and stagger presets. Role layouts use page transitions; dialogs and dashboard
statistics share the presets. The app honors reduced motion in Framer Motion
and CSS. Keep movement short and use opacity or transforms where possible.

Certificate sheets keep their own inline colors and dimensions so the theme
does not alter printed or downloaded certificates.
