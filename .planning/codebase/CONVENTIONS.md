# Coding Conventions

**Analysis Date:** 2026-12-14

## Naming Patterns

**Files:**
- Backend routes: lowercase or kebab-case `.ts` (`backend/src/routes/events.ts`, `backend/src/routes/group-registrations.ts`)
- Backend domain libraries & helpers: camelCase `.ts` (`backend/src/lib/participationLimits.ts`, `backend/src/lib/adminAccountHelpers.ts`)
- Backend operational scripts: snake_case `.ts`/`.js` (`backend/src/scripts/migrate_sqlite_to_postgres.ts`, `backend/src/scripts/migrate_students.ts`)
- Frontend components, layouts, and pages: PascalCase `.tsx` (`frontend/src/components/ui/Modal.tsx`, `frontend/src/layouts/AdminLayout.tsx`, `frontend/src/pages/admin/StudentsPage.tsx`)
- Frontend hooks and utilities: camelCase `.ts`, with hooks prefixed `use` (`frontend/src/hooks/useDialogA11y.ts`, `frontend/src/lib/exportUtils.ts`)
- Tests: snake_case `.cjs` in `backend/tests/` (`unit_logic.cjs`) and `.mjs` in `frontend/tests/` (`pdf_export.test.mjs`)

**Functions:**
- camelCase across both TypeScript projects (`authenticateToken`, `checkParticipationLimits`, `resolveApiBaseUrl`, `exportToCSV`)
- React components use PascalCase function declarations (`export function Modal(...)`, `export default function App()`)

**Variables:**
- camelCase for local variables and React state (`cleanName`, `moreOpen`, `allowedOrigins`)
- UPPER_SNAKE_CASE for module-level constants and environment config (`OFFICIAL_DEPARTMENTS`, `MAX_INDIVIDUAL_ARTS_EVENTS`, `DEFAULT_PRODUCTION_API_URL`, `VALID_ROLES`)
- Database column mappings and API response payloads predominantly use `snake_case` (`department_code`, `chest_number`, `must_change_password`), while auth user objects mix `camelCase` (`mustChangePassword`, `departmentCode`)

**Types:**
- PascalCase interfaces and union types (`AuthRequest`, `EnsureOwnerResult`, `ModalProps`, `ParticipationBucket`, `StudentLimitTarget`)

## Code Style

**Formatting:**
- No Prettier, Biome, or `.editorconfig` file is configured; formatting relies on editor defaults and `conductor/code_styleguides/general.md`
- Key style observed: 2-space indentation, single quotes in imports/strings, trailing semicolons in backend TypeScript and most frontend files

**Linting:**
- No ESLint or Biome configuration is present
- TypeScript `strict: true` is enabled in both `backend/tsconfig.json` and `frontend/tsconfig.json` (`noUnusedLocals: false` and `noUnusedParameters: false` in `frontend/tsconfig.json`)
- Enforce typechecking via `npm run build` (`tsc`)

## Import Organization

**Order:**
1. Side-effect / runtime polyfill imports (`import 'dotenv/config'`)
2. Node built-ins (`import fs from 'fs'`, `import path from 'path'`) and external packages (`express`, `react`, `@tanstack/react-query`, `lucide-react`)
3. Internal database, middleware, and shared libs (`../db/database`, `../middleware/auth`, `../lib/...`)
4. Local components, hooks, types, and stylesheets (`./index.css`)

**Path Aliases:**
- None configured; all imports use relative paths (`../lib/api`, `../../hooks/useDialogA11y`)

## Error Handling

**Patterns:**
- Backend route handlers wrap logic in `try { ... } catch (e: any) { ... }`, returning explicit status codes (`400` validation, `401` unauthenticated, `403` forbidden / `MUST_CHANGE_PASSWORD` / `JUDGE_PROFILE_INCOMPLETE`, `404` not found, `409` duplicate / `isRosterLockedError(e)`, `423` account locked, `500` unexpected error) with `{ error: string }` JSON bodies (see `backend/src/routes/categories.ts`, `backend/src/routes/auth.ts`)
- Validate numeric `:id` path params upfront with `Number.isInteger(id) && id > 0`
- Map database booleans to `0 | 1` integers (`toIntFlag()` in `backend/src/db/database.ts:118` or `val ? 1 : 0`) in JSON responses for backward compatibility with legacy SQLite clients
- Frontend API errors are handled globally by Axios interceptors in `frontend/src/lib/api.ts:32-58` (redirecting `401` to `/login` or `/tutor/login`, and `403 MUST_CHANGE_PASSWORD` to `/change-password`) and locally via `react-hot-toast` and inline retry UI blocks

## Logging

**Framework:** Console (`console.log`, `console.info`, `console.warn`, `console.error`) + relational `audit_logs`

**Patterns:**
- Prefix operational lifecycle messages with bracketed tags such as `[OWNER BOOTSTRAP]` in `backend/src/db/database.ts:145-233`
- Record all state-mutating API actions via `logAction(req.user.id, action, entityType, entityId, details)` (`backend/src/middleware/audit.ts:10`), which uppercases `action`, redacts secret tokens, and caps `details` at 500 chars
- Suppress stack traces in production HTTP responses (`backend/src/index.ts:226-230`)

## Comments

**When to Comment:**
- Explain non-obvious invariants, PostgreSQL lock avoidance, or compatibility constraints (e.g., `types.setTypeParser(1082, ...)` in `backend/src/db/database.ts:12`, `dbReady` lazy thenable in `backend/src/index.ts:89`)

**JSDoc/TSDoc:**
- Sparingly used on shared utility functions (e.g., `backend/src/lib/cache.ts:9,20,30,39`)

## Function Design

**Size:** Domain helpers in `backend/src/lib/*.ts` are concise single-purpose functions (10–60 lines); route files combine inline handlers and local validation helpers (98–1,331 lines)

**Parameters:** Prefer typed input objects or discriminated result unions (`{ ok: true; value: ... } | { ok: false; error: string }` in `backend/src/lib/adminAccountHelpers.ts`) and optional `tx?: Prisma.TransactionClient` parameters for transaction participation

**Return Values:** Backend routes send `res.status(...).json(...)` directly; helper functions return explicit result objects or typed booleans/arrays

## Module Design

**Exports:**
- Backend routes export `default router` (`backend/src/routes/*.ts`)
- Backend libraries export named constants, interfaces, and functions (`backend/src/lib/*.ts`)
- Frontend pages primarily use named exports loaded via `lazyNamed()` (`frontend/src/lib/lazyNamed.ts`); layouts and `App.tsx` use default exports

**Barrel Files:**
- Not used; modules are imported directly by file path

---

*Convention analysis: 2026-12-14*
