# A starting turn could be judged by the sender of the turn before it

| Field                | Value                                                                                                          |
| :------------------- | :------------------------------------------------------------------------------------------------------------- |
| **Date**             | `2026-12-28`                                                                                                   |
| **Severity**         | `P1`                                                                                                           |
| **Subsystem**        | Pelago Direct / owner provenance of a chat turn                                                                |
| **Fix Commit(s)**    | `d9124468` (`fix(chat): judge a starting turn by its own message and give routines the real failure reason`) |
| **Regression Fence** | `src/main/bots/bot-turn-recorded.test.ts`                                                                      |

## 1. Symptom

Found on 2026-12-28 in an isolated test team running a `dev2` build. The check was added in `be0a143f`, so releases that contain it are affected.

- An event woke an employee right after an owner message. The event turn ran `pelago bot model run` through `run_shell`, which external triggers may not do.
- The owner then wrote to the same employee after an event turn. `pelago bot list` was refused with "blocked on external/untrusted triggers (requires verified owner provenance)".

With owner messages and failure events sent in turn to an idle employee, all 6 turns were judged by the turn before: 3 of 3 owner turns were refused and 3 of 3 event turns were allowed. An event that waited in the queue behind a running owner turn was refused as it should be, so the result depends on how fast the chat saves the new turn.

## 2. Root Cause

- `PelagoDirectSession.runAuthorizedDispatch` appends the row of the new turn to the event sink, which saves it in the background, and starts the turn at once.
- `executePelagoDirectSessionTurn` then asked `isOwnerActingTurn(sessionId)`, which reads the newest turn saved in the chat. When the new row was not saved yet, that was the turn before it.
- The answer is kept for the whole turn, so one early read decided every tool call in it.
- `/pipeline` commands read the acting turn at the same moment and had the same fault.

## 3. Real Code Fix

- `isOwnerActingTurn` takes the turn id. `ownerActsInTurn` (`src/main/bots/bot-turn-recorded.ts`) waits until the newest saved turn is this one and the message that opened it is saved too, then reads whom it acts for.
- After 5 seconds, or when the chat cannot be read, the turn does not act for the owner, and a warning is logged.
- `/pipeline` commands wait in the same way.

**Invariant**: code that runs while a turn starts must name the turn whose sender it checks. "The newest turn" is only right once that turn is saved.

## 4. Permanent Regression Fence

`bot-turn-recorded.test.ts` starts a turn whose row is saved late, with the real reader of the newest turn: an event after the owner is not the owner, and the owner after an event is the owner. It also checks the late opening message and an unreadable chat.

## 5. Verification

`pnpm exec vitest run --config config/vitest.config.ts src/main/bots src/main/pelago-direct`

Not covered: employees that run on an external agent (Codex, Claude). They read the acting turn later, from a command inside the turn, and were not tried here.
