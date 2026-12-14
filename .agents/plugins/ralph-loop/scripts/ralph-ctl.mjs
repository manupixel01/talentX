#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const [, , cmd, ...args] = process.argv;
const workspaceRoot = process.cwd();
const stateDir = path.join(workspaceRoot, ".agents", "ralph-loop");
const statePath = path.join(stateDir, "state.json");

function parseFlag(flag, fallback) {
  const idx = args.indexOf(flag);
  if (idx !== -1 && args[idx + 1] !== undefined) return args[idx + 1];
  return fallback;
}

if (cmd === "init") {
  const goal = parseFlag("--goal", "Complete workspace tasks");
  const maxIterations = Number(parseFlag("--max-iterations", "5"));
  const testCommand = parseFlag("--test-command", "npm test");
  const tasksRaw = parseFlag("--tasks", "[]");
  let tasks = [];
  try {
    tasks = JSON.parse(tasksRaw);
  } catch {
    console.error("Invalid --tasks JSON");
    process.exit(1);
  }

  fs.mkdirSync(stateDir, { recursive: true });
  const state = {
    active: true,
    goal,
    iteration: 0,
    maxIterations: Number.isFinite(maxIterations) && maxIterations > 0 ? maxIterations : 5,
    testCommand,
    runTestsBetweenIterations: true,
    awaitingApproval: false,
    approvalReason: "",
    stoppedReason: null,
    tasks,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2) + "\n");
  console.log(JSON.stringify(state, null, 2));
} else if (cmd === "status") {
  if (!fs.existsSync(statePath)) {
    console.log("No Ralph Loop state found at .agents/ralph-loop/state.json");
    process.exit(0);
  }
  console.log(fs.readFileSync(statePath, "utf8"));
} else if (cmd === "cancel") {
  if (!fs.existsSync(statePath)) {
    console.log("No active Ralph Loop state to cancel.");
    process.exit(0);
  }
  const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
  state.active = false;
  state.stoppedReason = "cancelled_by_user";
  state.updatedAt = new Date().toISOString();
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2) + "\n");
  console.log("Ralph Loop cancelled.");
} else {
  console.log("Usage: node ralph-ctl.mjs <init|status|cancel> [options]");
}
