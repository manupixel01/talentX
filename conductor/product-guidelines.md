# Product Guidelines — TalentX

## Design System & Visual Tokens
- **Brand Primary Palette:** Indigo (`#4F46E5` default, `#4338CA` dark, `#818CF8` light) configured in `frontend/tailwind.config.js`.
- **Surfaces & Typography:** Light neutral canvas (`bg-gray-50`, `text-gray-900`, `font-sans`, antialiased), white elevated cards (`.card`: `rounded-xl shadow-sm border border-gray-100 p-6`), and semantic status badges (`.badge-blue`, `.badge-green`, `.badge-purple`, `.badge-amber`, `.badge-red`, `.badge-gray`, `.badge-indigo`).
- **Component Primitives (`frontend/src/index.css`):** Standard `.btn` variants (`.btn-primary`, `.btn-secondary`, `.btn-danger`, `.btn-success`, `.btn-warning`, `.btn-sm`), `.form-input`, `.form-label`, and `.table-container` / `.table`.

## Accessibility & Mobile Responsiveness
- **Minimum Viewport & Overflow:** Support down to `320px` width without horizontal page overflow (`overflow-x: clip`, `safe-area-inset-bottom` utility).
- **Touch Targets & Form Inputs:** Maintain `min-height: 44px` on mobile buttons (`.btn` at `<=640px`) and navigation items (`.sidebar-link`), and `16px` font-size on `.form-input` at `<=640px` to prevent unwanted mobile browser zoom.
- **Keyboard & Motion Accessibility:** Preserve visible focus rings (`focus-visible:ring-2 ring-indigo-500 ring-offset-2`), dialog accessibility hooks (`useDialogA11y`), and `@media (prefers-reduced-motion: reduce)` overrides.

## Role-Oriented UX & Guardrails
- **Role Isolation:** Keep dedicated layouts and navigation per role (`AdminLayout` for Super Admin/Admin, `TutorLayout`, `JudgeLayout`, `StudentLayout`), plus unauthenticated routes for `/login`, `/tutor/login`, and `/verify-certificate/:code`.
- **Mandatory Onboarding Gates:** Enforce `/change-password` when `mustChangePassword` is true, and require Judges to complete profile contact details (`name`, `email`, `phone`) before accessing judging routes.
- **Error Boundaries & Feedback:** Wrap routes in `AppErrorBoundary`, display clear validation/API error messages (via `react-hot-toast` and inline states), and never expose backend stack traces or credentials in UI text.
