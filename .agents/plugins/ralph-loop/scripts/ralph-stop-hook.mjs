#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

function readStdin() {
  try {
    return fs.readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

function outputAndExit(obj) {
  process.stdout.write(JSON.stringify(obj) + "\n");
  process.exit(0);
}

function runTests(testCommand, workspaceRoot) {
  if (!testCommand || typeof testCommand !== "string" || !testCommand.trim()) {
    return { ran: false, passed: true, summary: "No test command configured." };
  }
  try {
    const out = execSync(testCommand, {
      cwd: workspaceRoot,
      stdio: "pipe",
      encoding: "utf8",
      timeout: 22000,
    });
    const tail = out.trim().split("\n").slice(-6).join(" | ");
    return { ran: true, passed: true, summary: tail || "Tests passed." };
  } catch (err) {
    const combined = `${err.stdout || ""}\n${err.stderr || ""}`.trim();
    const tail = combined.split("\n").slice(-8).join(" | ");
    return {
      ran: true,
      passed: false,
      summary: tail || err.message || "Tests failed.",
    };
  }
}

function main() {
  const raw = readStdin();
  let payload = {};
  if (raw.trim()) {
    try {
      payload = JSON.parse(raw);
    } catch {
      outputAndExit({});
    }
  }

  const workspaceRoot =
    payload.cwd ||
    (Array.isArray(payload.workspacePaths) && payload.workspacePaths[0]) ||
    process.cwd();

  const statePath = path.join(workspaceRoot, ".agents", "ralph-loop", "state.json");
  if (!fs.existsSync(statePath)) {
    outputAndExit({});
  }

  let state;
  try {
    state = JSON.parse(fs.readFileSync(statePath, "utf8"));
  } catch {
    outputAndExit({});
  }

  if (!state || state.active !== true) {
    outputAndExit({});
  }

  const termReason = payload.terminationReason || "";
  if (
    termReason === "USER_CANCELED" ||
    termReason === "ERROR" ||
    termReason === "MAX_TOKEN_BUDGET_EXCEEDED" ||
    termReason === "TERMINAL_CUSTOM_HOOK"
  ) {
    state.active = false;
    state.stoppedReason = termReason.toLowerCase();
    state.updatedAt = new Date().toISOString();
    fs.writeFileSync(statePath, JSON.stringify(state, null, 2) + "\n");
    outputAndExit({});
  }

  if (payload.fullyIdle === false) {
    outputAndExit({});
  }

  if (state.awaitingApproval === true) {
    state.active = false;
    state.stoppedReason = "human_approval_required";
    state.updatedAt = new Date().toISOString();
    fs.writeFileSync(statePath, JSON.stringify(state, null, 2) + "\n");
    outputAndExit({});
  }

  const tasks = Array.isArray(state.tasks) ? state.tasks : [];
  const needsApprovalTask = tasks.find((t) => t.status === "needs_approval");
  if (needsApprovalTask) {
    state.active = false;
    state.awaitingApproval = true;
    state.approvalReason =
      state.approvalReason || `Task '${needsApprovalTask.title || needsApprovalTask.id}' requires human approval.`;
    state.stoppedReason = "human_approval_required";
    state.updatedAt = new Date().toISOString();
    fs.writeFileSync(statePath, JSON.stringify(state, null, 2) + "\n");
    outputAndExit({});
  }

  const pendingTasks = tasks.filter(
    (t) => t.status !== "completed" && t.status !== "done" && t.status !== "skipped"
  );
  const completedCount = tasks.length - pendingTasks.length;

  const iteration = Number.isFinite(state.iteration) ? state.iteration : 0;
  const maxIterations = Number.isFinite(state.maxIterations) ? state.maxIterations : 5;

  const testResult =
    state.runTestsBetweenIterations === false
      ? { ran: false, passed: true, summary: "Test run skipped by configuration." }
      : runTests(state.testCommand, workspaceRoot);

  state.lastTestResult = {
    ...testResult,
    checkedAt: new Date().toISOString(),
  };

  if (pendingTasks.length === 0 && testResult.passed) {
    state.active = false;
    state.stoppedReason = "all_tasks_complete";
    state.updatedAt = new Date().toISOString();
    fs.writeFileSync(statePath, JSON.stringify(state, null, 2) + "\n");
    outputAndExit({});
  }

  if (iteration >= maxIterations) {
    state.active = false;
    state.stoppedReason = "max_iterations_reached";
    state.updatedAt = new Date().toISOString();
    fs.writeFileSync(statePath, JSON.stringify(state, null, 2) + "\n");
    outputAndExit({});
  }

  const nextIteration = iteration + 1;
  state.iteration = nextIteration;
  state.updatedAt = new Date().toISOString();
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2) + "\n");

  const nextTask = pendingTasks[0];
  const nextTaskLabel = nextTask
    ? `${nextTask.id || ""} ${nextTask.title || ""}`.trim()
    : "Fix failing tests";
  const testStatus = testResult.ran
    ? testResult.passed
      ? "PASS"
      : `FAIL (${testResult.summary})`
    : "NOT_RUN";

  outputAndExit({
    decision: "continue",
    reason: [
      `Ralph Loop iteration ${nextIteration}/${maxIterations} (goal: ${state.goal || "unspecified"}).`,
      `Progress: ${completedCount}/${tasks.length} tasks completed; ${pendingTasks.length} pending.`,
      `Next task: ${nextTaskLabel}.`,
      `Inter-iteration test (${state.testCommand || "none"}): ${testStatus}.`,
      `Update .agents/ralph-loop/state.json as you complete tasks; set awaitingApproval=true if human approval is needed.`,
    ].join(" "),
  });
}

try {
  main();
} catch {
  outputAndExit({});
}
