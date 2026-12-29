# Delegation wakes shown in the chat as the user's own messages

| Field                | Value                                                                                                                                                  |
| :------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Date**             | `2026-12-28`                                                                                                                                           |
| **Severity**         | `P1`                                                                                                                                                   |
| **Subsystem**        | Structured chat view / company delegation                                                                                                              |
| **Fix Commit(s)**    | `ca147767` (`fix(chat): show delegation reports and other passed-on messages as their sender's, not as the user's`), `e9f94c94`                         |
| **Regression Fence** | `src/main/bots/pelago-org/pelago-work-notice.test.ts`, `src/renderer/src/components/native-chat/messages/rows/NativeChatWorkNoticeRow.test.tsx`        |

## 1. Symptom

In v0.1.39, a user talking to the chief of staff saw a queue card and a chat bubble that they had not written. The text was Pelago's own instruction to the agent: an English header, internal ids and the employee's report. It looked as if Pelago had sent a message in the user's name.

## 2. Root Cause

- Delegation reports, batches, escalations, rework, dispatches, pipeline steps, event rules and failed code checks reach a chat through `sendToBotSession`. The journal stores them as user-role messages without a sender for the view to show.
- Every surface treated a user-role message without a sender as typed by the user: chat, queue cards, dashboard, activity list, phone and Slack mirror.
- Up to v0.1.38 the chat host refused delegation wakes ([report](20261228-delegation-wakes-refused-by-chat-host.md)), so this text was rarely seen. The delivery fix in v0.1.39 made it visible. Its tests checked that a wake arrives, not how it looks.

## 3. Real Code Fix

- `src/shared/ztc-bots/pelago-work-notice.ts` recognises these messages from `memorySource` / `origin` and their text, and names the real sender.
- `shown-message-source.ts` gives all surfaces the same answer. The type is for display only and is not stored, so messages saved by older versions are also shown correctly.
- The chat draws one line with the employee's name and title. It opens to the employee's words without the agent instructions. While the chat is busy, the line waits in the conversation and not among the user's queued messages.
- The Slack mirror no longer posts these messages as the user's.
- Trust is unchanged: main still reads from the journal whom a turn acts for.

**Invariant**: text written by Pelago must never be shown as the user's. A new automatic sender must be added to `pelago-work-notice.ts` with a test.

## 4. Permanent Regression Fence

- `pelago-work-notice.test.ts` builds each message with the real prompt writers and reads it back. An unreadable delegation text must not fall back to the user. A user's own words that quote a report must stay theirs.
- `NativeChatWorkNoticeRow.test.tsx` checks the drawn row.

## 5. Verification

`pnpm exec vitest run --config config/vitest.config.ts src/main/bots/pelago-org/pelago-work-notice.test.ts src/renderer/src/components/native-chat/messages/rows`

Also checked in a real Windows window with a scripted model: a report to an idle chat, the opened report, and a report that arrives while the chief of staff is answering.

Not covered: the phone app and the Slack mirror were tested only automatically.
