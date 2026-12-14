---
name: ralph-cancel
description: Cancel an active Ralph Loop in the current workspace by disabling .agents/ralph-loop/state.json.
---

# Cancel Ralph Loop

1. Run `node .agents/plugins/ralph-loop/scripts/ralph-ctl.mjs cancel` in the workspace root.
2. Confirm to the user that `active` is now `false` and summarize completed vs. remaining tasks from `.agents/ralph-loop/state.json`.
