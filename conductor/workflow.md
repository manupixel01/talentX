# Project Workflow — TalentX

## Guiding Principles
1. **Specification First:** Track planned changes in `conductor/tracks/<track>/spec.md` and `plan.md` before modifying application code.
2. **Preserve Existing Behavior:** Maintain existing API contracts, role restrictions, PostgreSQL `CHECK` constraints, and roster-lock triggers unless a change is explicitly approved.
3. **Human Approval Gates:** Never modify application source code or database schemas, commit, push, merge, or deploy to Vercel without explicit user approval.
4. **Verify Before Claiming Done:** Run `npm test`, `npm run test:pdf`, and `npm run build` as applicable and report exact pass/fail results.
5. **Secret Safety:** Never commit `.env` files, expose `DATABASE_URL`/`JWT_SECRET` in frontend code, or print credentials.

## Standard Track & Task Workflow
1. **Select Task:** Choose the next pending task `[ ]` in `plan.md` and mark it `[~]`.
2. **Inspect Before Editing:** Read the exact target modules and tests first; flag any unverified behavior rather than assuming.
3. **Test-First / Regression Verification:**
   - Add or update focused tests matching existing repository conventions (`backend/tests/*.cjs` using `node:test`, `frontend/tests/*.mjs`).
   - Run relevant test suites (`npm test`, `npm run test:pdf`) and `npm run build`.
4. **Code Review Gate:** Run local CodeRabbit review (`coderabbit review --plain --type uncommitted` or `/coderabbit-review`) when code changes are ready.
5. **Update Plan & Request Approval:** Update `plan.md` task state `[x]` only after verification passes. **Pause and ask the user for explicit approval before any `git commit`, `git push`, PR merge, schema migration, or Vercel deployment.**

## Development & Verification Commands
- **Install:** `npm install && npm run install:all`
- **Run Dev Servers:** `npm run dev`
- **Build All:** `npm run build`
- **Run Backend Tests (requires PostgreSQL):**
  ```bash
  DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5432/postgres?schema=public" npm test
  ```
- **Run Frontend Tests:** `npm run test:pdf`

## Quality Gates
- [ ] Existing behavior preserved (no unintended breaking changes)
- [ ] `npm run build` passes cleanly (`backend` TypeScript + Prisma generate, `frontend` `tsc && vite build`)
- [ ] `npm test` and `npm run test:pdf` pass when database is available (report clearly if skipped due to missing local Postgres)
- [ ] Follows `conductor/code_styleguides/general.md` and TypeScript `strict: true`
- [ ] Mobile responsiveness and accessibility preserved for UI changes
- [ ] Explicit user approval obtained before commit, push, merge, or deploy
