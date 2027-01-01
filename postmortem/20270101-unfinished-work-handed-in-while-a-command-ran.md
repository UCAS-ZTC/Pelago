# Unfinished work was handed in while its command still ran

| Field                | Value |
| :------------------- | :---- |
| **Date**             | `2027-01-01` |
| **Severity**         | `P1` |
| **Subsystem**        | Company tasks / Pelago Direct, Codex and Antigravity turns |
| **Fix Commit(s)**    | `<set at commit>` |
| **Regression Fence** | `src/main/pelago-tools/background/background-commands.test.ts`, `src/main/pelago-tools/background/background-command-life-watch.test.ts` |

## 1. Symptom

Seen in the real app (task D-c8e5142e9bd8414f). The owner added a sentence while a long command of the task ran. Pelago put the command into the background, the employee did the added piece and ended its turn with "the script runs in the background, I will write the file when it is done". That was handed in as the result, one second before the command ended. Nobody woke the employee and the work was never done. In the same round a ten-minute command was ended after five minutes without a word before that this was the limit (D-25f8c765a90f44cb).

## 2. Root Cause

- `sessionWaitsForOwnWork` knew approvals, sub-agents, workers and open tool requests, but not the running commands of `PelagoDirectBackgroundJobRegistry`. Codex has the same gap: it ends a turn while a command runs on, and never begins one by itself.
- A command that ended after its turn told only the chat record. The registry's events had no listener, and its outcome waited for a turn that nobody began.
- `run_shell` cut every command at `DIRECT_SHELL_MAX_TIMEOUT_MS`. Codex and Antigravity have no such limit.

## 3. Real Code Fix

- Each engine tells `background-commands.ts` what runs on after a turn. `BackgroundCommandFollow` makes it an open request in `pelago_tool_tickets`, so tasks, workflow steps, scheduled runs, stops and restarts treat it as they treat a request that waits for a yes.
- At its end the resting chat gets one message with the outcome, unless a turn has read it already or the work is over. Antigravity begins that turn by itself and is told only when it does not.
- `run_shell` waits for `timeout_ms` and then lets the command run on in the background. Only a command without output and processor time for two hours is ended.
- A step that lets go of a program (`Start-Process`, `start`, `nohup`, `&`, `Popen`) is handed back with that one way, written out for the engine.

**Invariant**: a turn that leaves a command of its own running is no end of the work, and whoever ends or outlives that command tells the chat exactly once.

## 4. Permanent Regression Fence

The company test runs real chat hosts, stores, adapters and commands on all three engines; the test, never a clock, decides when a command ends.

## 5. Verification

`pnpm exec vitest run --config config/vitest.config.ts src/main/pelago-tools/background`

Not covered: the real order in which Codex tells of a look at a command and of its end.
