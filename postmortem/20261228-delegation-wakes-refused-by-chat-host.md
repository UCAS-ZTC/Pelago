# Delegation wakes and failover retries silently refused by the chat host

| Field                | Value                                                                                                                                                             |
| :------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Date**             | `2026-12-28`                                                                                                                                                      |
| **Severity**         | `P1`                                                                                                                                                              |
| **Subsystem**        | Company delegation / structured chat delivery                                                                                                                     |
| **Fix Commit(s)**    | `4827e9f2` (`fix(org): deliver delegation wakes, failover retries and report attachments`)                                                                         |
| **Regression Fence** | `src/main/bots/pelago-org/pelago-delegation-wake-delivery.test.ts`, `src/main/pelago-direct/pelago-direct-plain-read.test.ts`                                      |

## 1. Symptom

In v0.1.38, when an employee reported a delegation, the delegation became `submitted` but the manager who issued it was never woken. Multi-level work stopped there: the manager did not review, and nothing was reported further up. No error was shown or logged. Found on 2026-12-28 in a three-level test team; two of two reports were lost.

Automatic resend after a quota failover (added in v0.1.12) could not work for the same reason: the chat said the message had to be sent again by hand.

## 2. Root Cause

- `botChatSessions().deliver` uses `run.messageId` as the operation id. `evaluateAgentSessionOperation` admits only `<13-digit time>-<32 hex>` ids and refuses anything else with `agent_session_operation_invalid`.
- Commit `6b5f57b6` gave wakes a fixed id, `pelago-wake:<delegation>:r<n>:<kind>`, to stop duplicates. `pelago-quota-failover-retry.ts` used `pelago-failover-retry:<uuid>`.
- `sendToBotSession` retried a refused wake in the Home Chat with the same id, then ignored that second refusal.
- Existing tests replaced `sendToBotSession` with a stub, so no test met the real admission rule.

A related fault hid in the same flow: `resolveSandboxedReadPath` treats any path under `.orca` as a credential file, so `delegation_report` could not attach files from the shared deliverables folder.

## 3. Real Code Fix

- `buildDelegationWakeMessageId` derives an admissible id from the delegation's settle time and two hashes. It is still the same for the same wake. The Home Chat fallback uses its own id.
- Failover retries carry a fixed mark inside the hex digits (`pelago-failover-retry-id.ts`), so they are still recognised after a restart.
- `sendToBotSession` logs a message that neither chat accepted.
- The sandbox lets an owner-acting session open ordinary files in the employee's own home and granted shared folders. Secret names, dot-folders, other employees' homes and external triggers stay blocked.

**Invariant**: every `messageId` passed to `sendToChat` or `sendToSession` must be an admissible operation id, and callers must check the outcome.

## 4. Permanent Regression Fence

- `pelago-delegation-wake-delivery.test.ts` checks the ids against the real admission function and sends a wake through the real chat host.
- `pelago-direct-plain-read.test.ts` checks which employee and shared files open, for owner and external sessions.

## 5. Verification

`pnpm exec vitest run --config config/vitest.config.ts src/main/bots src/main/pelago-direct`

Not covered: waking a manager whose session runs on an external agent (Codex, Claude) was not tried in a real window.
