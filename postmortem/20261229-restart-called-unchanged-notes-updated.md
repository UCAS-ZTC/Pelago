# Every restart told employees that unchanged notes were updated

| Field                | Value                                                                                   |
| :------------------- | :-------------------------------------------------------------------------------------- |
| **Date**             | `2026-12-29`                                                                            |
| **Severity**         | `P2`                                                                                    |
| **Subsystem**        | Employees' chats / what a resumed chat is told about shared and own files               |
| **Fix Commit(s)**    | the commit that adds this file                                                          |
| **Regression Fence** | `src/main/bots/ztc-shared/ztc-shared-turn-restart.test.ts`, `src/main/bots/bot-restart-notes.test.ts` |

## 1. Symptom

A user's chief employee, which runs on Antigravity, wrote after the update to 0.2.0 that each restart tells it that its instructions were updated, though the text is still the unwritten starter line. It concerns employees whose program keeps its first prompt when a chat resumes (Claude, Codex, Antigravity). Employees on Pelago Direct rebuild their prompt at each start and were not affected; that was checked in the real app with gm.

## 2. Root Cause

- Up to 0.1.39 a restart forgot which SOUL.md and MEMORY.md of its own a chat already had. `6c10607fc` (first in 0.2.0) made the chat's record remember it, so this user's chief was told once more, on the first start of 0.2.0, and not after that.
- The layer above it, for the shared instructions, shared memory, topic files, department notes and wording, still kept the same knowledge in memory only. This user has only the default shared text, which is never sent, so they did not meet this part; it was found while looking for their fault. After each restart it knew nothing, compared the files with "nothing given", and sent all of them again under the heading "were updated".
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

Not covered: the real window with a Claude, Codex or Antigravity employee.

The same employee also reports "all subagents and background tasks were stopped" after a restart. That is Antigravity's own message to its model (`antigravity-child-transcript-codec.ts` reads it). Pelago cannot stop it; the rules of an Antigravity employee now say what it means.
