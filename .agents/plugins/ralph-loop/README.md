# Ralph Loop (Antigravity Native)

A workspace-scoped Antigravity plugin implementing controlled autonomous development iterations (inspired by the Ralph Loop pattern) using Antigravity's native `Stop` lifecycle hook rather than incompatible Gemini CLI `AfterAgent` hooks.

## Features
- Tracks completed, pending, and approval-gated tasks in `.agents/ralph-loop/state.json`.
- Runs project tests (default: `npm test`) between iterations.
- Stops automatically when:
  1. All tasks are completed and tests pass,
  2. The configured `maxIterations` limit is reached,
  3. Human approval is requested (`awaitingApproval: true`), or
  4. The loop is cancelled via `/ralph-cancel` or user interruption.

## Commands
- `/ralph-loop` — Initialize or inspect an autonomous iteration loop.
- `/ralph-cancel` — Stop an active loop cleanly.
