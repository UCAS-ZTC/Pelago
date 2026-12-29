# Every restart told employees that unchanged notes were updated

| Field                | Value                                                                                   |
| :------------------- | :-------------------------------------------------------------------------------------- |
| **Date**             | `2026-12-29`                                                                            |
| **Severity**         | `P2`                                                                                    |
| **Subsystem**        | Employees' chats / what a resumed chat is told about shared and own files               |
| **Fix Commit(s)**    | the commit that adds this file                                                          |
| **Regression Fence** | `src/main/bots/ztc-shared/ztc-shared-turn-restart.test.ts`, `src/main/bots/bot-restart-notes.test.ts` |

## 1. Symptom

A user wrote after updating to 0.2.0: each time Pelago restarts, their chief employee begins by saying that its instructions were updated, though the text is still the unwritten starter line. It concerns employees that run on Claude or Codex. Employees on Pelago Direct rebuild their prompt at each start and were not affected; that was checked in the real app with gm.

## 2. Root Cause

- `6c10607fc` (0.1.39) made a chat's record remember which SOUL.md and MEMORY.md of its own the agent already has. The layer above it, for the shared instructions, shared memory, topic files, department notes and wording, kept the same knowledge in memory only. After each restart it knew nothing, compared the files with "nothing given", and sent all of them again under the heading "were updated".
- When the record did not say what the agent has (a chat from an older version), the employee's own SOUL.md was sent under the heading "was updated" too, even when it held only the starter line, and the chat showed a row that named it as changed.

## 3. Real Code Fix

- The session's instructions receipt has a second part for the shared files (`ztc-shared-turn-receipt.ts`): one short key for each kind. It is written with the first part, when the agent took the turn, and dropped with it by a rewind.
- When the copy is unknown, the files are still sent once, under a heading that says that they may be unchanged. No row names them as changed.
- The starter line of an unwritten SOUL.md is not sent to a chat whose copy is unknown.
- The receipt may now be 256 characters long. An older version drops a longer one and sends the files once more, which does no harm.

**Invariant**: "was updated" may only be said of a file whose earlier copy is known and differs.

## 4. Permanent Regression Fence

`ztc-shared-turn-restart.test.ts` restarts the same chat three times with nothing changed and expects silence, then changes one file at a time and expects only that one.

## 5. Verification

`pnpm exec vitest run --config config/vitest.config.ts src/main/bots`

Not covered: the real window with a Claude or Codex employee. The same user also saw "background tasks were stopped" after a restart, with no such task started. Its source was not found in Pelago's code.
