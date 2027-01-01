# Stopped work was offered and started again after a restart

| Field                | Value |
| :------------------- | :---- |
| **Date**             | `2027-01-01` |
| **Severity**         | `P1` |
| **Subsystem**        | Structured chat recovery / company tasks |
| **Fix Commit(s)**    | the commit that adds this file |
| **Regression Fence** | `src/main/bots/bot-cut-work.test.ts`, `src/main/automations/automation-cut-work.test.ts` |

## 1. Symptom

Seen in the real app (build 208). The owner stopped two matters, later closed and started the app. The list "8 项工作待恢复" still named their chats. One click on Resume started them again: two employees ran their 10-minute script anew although their tasks were canceled. The notice then said "无法恢复：8 个中的 8 个", although all eight had gone on. Offers from two days before came back at every start.

## 2. Root Cause

- `agent-session-recovery.json` keeps an offer until its chat is continued, dismissed or answered. Stopping a matter ended the chats but never took their offers away, and nobody who reads the offers asked what had become of the work.
- `structured-agent-session-restart-resume-host.ts` passed `progress.verdict` on without its object. Each confirmed continuation threw `this.set is not a function`, so the answer to the window failed and the reservation was never settled. After its ten-minute lease the same offer came back. Upstream calls it as a method; `82924f6d6` (in releases since v0.2.1) lost that.
- A run on Pelago Direct or Antigravity that the end of the app cuts off is written down as `stopped`, in the same words as a turn somebody stopped. It must not be mistaken for a stopped one.

## 3. Real Code Fix

- One rule, `readCutWorkState` (`src/main/bots/bot-cut-work.ts`), told from the records of tasks, workflow runs, sub-tasks, runs, requests and background looks. `cutWorkState` of the chat host hands it to everybody who would start cut work: list, Resume, retry, the launch, the button in the chat, the usage-limit continue, the update notice and kept engines. It is asked again just before the send.
- A stop withdraws the offers of its chats (`restartResume.withdraw`) and Pelago's own waiting notices.
- What cannot be read is held back and stays saved; it is never dropped.

**Invariant**: whoever starts a chat because of an earlier cut asks `cutWorkState` first. Only a person's later message opens stopped work again.

## 4. Permanent Regression Fence

The two tests close and start a company with real stores, chat host and engine processes, on all three engines: what was stopped is not offered and not started, and what was not stopped is offered and continued exactly once.

## 5. Verification

`pnpm exec vitest run --config config/vitest.config.ts src/main/bots/bot-cut-work.test.ts src/main/automations/automation-cut-work.test.ts`

Not covered: an app killed for real, and an engine kept by the terminal host across a restart (its end is tested, not its reattach).
