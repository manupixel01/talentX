---
name: ralph-loop
description: Start, monitor, or continue a controlled Antigravity-native Ralph Loop with task tracking, inter-iteration test runs, iteration limits, and human-approval gates.
---

# Ralph Loop Skill (Antigravity Native)

Use this workflow to run controlled, multi-iteration autonomous development in Antigravity without using incompatible Gemini CLI extensions.

## State File
All loop state lives in `<workspace>/.agents/ralph-loop/state.json`:
- `active` (boolean): When `true`, the plugin's `Stop` hook intercepts turn completion.
- `goal` (string): Overall objective.
- `iteration` / `maxIterations` (number): Hard iteration cap (default `5`).
- `testCommand` (string): Command run by the `Stop` hook between iterations (e.g., `npm test`).
- `awaitingApproval` (boolean): Set to `true` (with `approvalReason`) whenever a major or destructive change needs user sign-off; the `Stop` hook immediately halts the loop.
- `tasks` (array): List of `{ "id": "T1", "title": "...", "status": "pending" | "in_progress" | "completed" | "needs_approval" }`.

## Execution Protocol
1. **Plan & Initialize:** Before starting autonomous iterations, define discrete tasks and confirm the `maxIterations` cap and `testCommand` with the user. Initialize `.agents/ralph-loop/state.json` using `node .agents/plugins/ralph-loop/scripts/ralph-ctl.mjs init ...`.
2. **Iterate One Task at a Time:**
   - Read `.agents/ralph-loop/state.json`.
   - Pick the next `pending` task and mark it `in_progress`.
   - Implement the change cleanly, run relevant checks/tests, and mark the task `completed`.
3. **Human-Approval Gate:** If a task requires destructive changes, schema/DB changes, pushing/deploying, or architectural decisions, set `"status": "needs_approval"` or `"awaitingApproval": true` and stop for user approval.
4. **Automatic Continuation & Termination:** When you finish a turn while `active: true`, the Antigravity `Stop` hook runs `testCommand`, increments `iteration`, and continues until all tasks are `completed` and tests pass, `maxIterations` is reached, or approval is needed.
5. **Pair with `/plan` and `/goal`:** For single-session autonomous execution without disk state, you can also use Antigravity's built-in `/plan` followed by `/goal`.
