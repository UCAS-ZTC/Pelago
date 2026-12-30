# Tasks and workflow steps ran on another program and model than the employee's

| Field                | Value |
| :------------------- | :---- |
| **Date**             | `2026-12-29` |
| **Severity**         | `P1` |
| **Subsystem**        | Model Routing Center / delegated tasks, workflow steps, groups, reports, events |
| **Fix Commit(s)**    | `4cd3ef0fc` (`fix(models): an employee is its main agent; ...`), `8f62ce461` for workflow steps |
| **Regression Fence** | `pelago-main-agent.test.ts`, `pelago-pipeline-main-agent.test.ts` |

## 1. Symptom

An employee whose owner had chosen Antigravity took on a task. The task ran on Pelago Direct with `ztc-fuse/group/gm`; the record said `routingSource: auto-route`, `tier: economy`. The same happened to its workflow steps. Nothing on the screen said that another program did the work, so its tools, sign-in and way of working were not the ones the owner had chosen. Measured in 0.2.0.

In chats the program stayed, but a word such as "debug" or "summarize" in a message was enough to move the turn to another model.

## 2. Root Cause

`resolveTaskRouteForBot` picked a model by kind of work, by words in the text and by default rules for each kind (`report_upward: economy`, `delegation_code: frontier`). Every caller used the result for the employee itself. The rules were written for "which model suits this work", and nobody had said who may be replaced by it. A failure or a rejected result moved the work a tier up, again to another program if need be.

## 3. Real Code Fix

- An employee is its **main agent**: the program and model its owner chose. `resolveTaskRouteForBot` takes a `role`; for `main` it returns `null` and the employee stays.
- Kind of work, tier and department rules pick the model of **sub-agents** only (`pelago bot model run`, workers).
- A tier named with a task is passed on as advice for the assignee's sub-agents.
- A second try after a failure or a stall is made by the same employee on the same model; rejected work goes back into the same chat.
- The task's record and window name the main model.

The main agent still moves, within its own program, for: the owner's `/tier`, a limit somebody set (spent budget, a cap for outside people) that its own model exceeds, and one turn with a picture its model cannot see. A used-up quota still switches visibly to the backup.

**Invariant**: automatic choice never replaces the program or model an owner chose for an employee.

## 4. Permanent Regression Fence

- `pelago-main-agent.test.ts`: every kind of work on Antigravity, Codex and Pelago Direct, tasks with misleading words, retries, outside people, and each exception.
- `pelago-pipeline-main-agent.test.ts`: the measured workflow step.

## 5. Verification

`node_modules/.bin/vitest run --config config/vitest.config.ts src/main/bots/pelago-model-routing src/main/bots/pelago-org src/main/bots/pelago-pipelines`

Not covered: memory tidy-up and look-around still use a cheap model; nobody is answered by them.
