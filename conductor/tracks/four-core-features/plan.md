# Implementation Plan

- [~] Phase 1 — Leaderboard: audit current category aggregation, establish one backend ranking/tie policy, close correction/update gaps, and test finalized-only calculations and exports.
- [ ] Phase 2 — Scheduling: add safe duration/buffer configuration, participant and venue conflict detection across events/calendar/tournament matches, conflict details, recorded admin override, and calendar UI integration.
- [ ] Phase 3 — Audit: add role/change/reason context and filterable exports, cover the required mutation points, and test read-only access boundaries.
- [ ] Phase 4 — Notifications: add missing event/attendance/upcoming notices, durable idempotency, linked navigation, and tests for race safety and user isolation.
- [ ] Final verification — run focused tests after each phase, then full backend/frontend tests and builds; review migration safety and complete diff.

## Notes

- Do not commit, push, deploy, or alter production environment settings.
- Preserve existing calendar responsiveness and unrelated arts/sports behavior.
- Keep data changes additive and retain legacy rows.
