# The owner's added words were lost, and a task was done twice or stood still

| Field                | Value |
| :------------------- | :---- |
| **Date**             | `2027-01-02` |
| **Severity**         | `P1` |
| **Subsystem**        | Antigravity turns / structured chat queue / company tasks |
| **Fix Commit(s)**    | `4009f2cdc` |
| **Regression Fence** | `src/main/bots/pelago-matter/matter-instruct-while-asking.test.ts` |

## 1. Symptom

Seen in the real app, in 8 of 14 messages added to a running task on Antigravity.

- Six times the message came while the turn waited for a yes. Antigravity refused it, the owner read that it was being worked on, the words were gone, and the same task began a second time in a new chat beside the first (D-58e57d9ad9db42dd and five others).
- Twice the message was taken while the model was thinking, the next command was refused, and the employee stood still for ever (D-8b69a1a8fe1c4666, D-a14737ae83314fbd).

## 2. Root Cause

- Antigravity refuses `session/prompt` while a permission or question of the running prompt is open. `AcpTurnFlight.onSteerError` settled that as a final refusal of the message.
- `requestFailed` in `bot-turn-ended.ts` took every refused message for the failed end of the turn, so `retryFailedSubordinateTurn` opened a new chat.
- `addMatterInstructions` said "now" once the message was handed over, before Antigravity had answered.
- A refused permission ends the run in Antigravity. A prompt that was added to the run and not read yet is then waited for ("IDLE while 1 of the turn's 2 user inputs are still to arrive"), and neither a new run nor `session/cancel` ends that wait.

## 3. Real Code Fix

- `AcpInputHold` knows when the agent takes no prompt. The host asks `inputHeld` before it hands a message over, so the message stays a card of the queue; one that is refused on its way goes back there.
- On all three engines a message for the running turn waits while an approval sheet of that turn is open (`structured-agent-session-input-waits.ts`).
- `unlessOnlyRefused` tells nobody that a turn failed while that turn still runs.
- `AcpStalledTurn` sees a turn that stands still after a no, saves the unread messages with the no as the next message of the chat, ends the turn and replaces the process.

**Invariant**: a refused message is the end of nothing; it stays in the queue until an engine took it, and a turn with unread messages never outlives its run.

## 4. Permanent Regression Fence

The test runs the real chat host, journal, adapters and task store. Its Antigravity is a process that refuses, makes way, and stands still as the real one did.

## 5. Verification

`pnpm exec vitest run --config config/vitest.config.ts src/main/bots/pelago-matter`

Not covered: what the real Antigravity keeps of an unread prompt in a conversation that is opened again, and an app that is ended within the few seconds in which a turn stands still.
