# Reasoning-Only / Empty-Body Turn Recorded as Success

| Field                | Value                                                                                                                                                                                            |
| :------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Date**             | `2026-12-30`                                                                                                                                                                                     |
| **Severity**         | `P1`                                                                                                                                                                                             |
| **Subsystem**        | `ACP (Antigravity) / Codex / Pelago Direct / Automations, Delegations, Pipelines, Model Subruns`                                                                                                 |
| **Fix Commit(s)**    | `uncommitted` (`branch claude/empty-answer`)                                                                                                                                                     |
| **Regression Fence** | `acp-empty-answer.test.ts`, `codex-empty-answer.test.ts`, `pelago-direct-empty-answer.test.ts`, `pelago-empty-answer-downstream.test.ts`                                                         |

## 1. Symptom

On 2026-12-30 08:57, a Chief of Staff employee running on Antigravity (`gemini-4-neon-high`) answered an owner question by thinking for 3,325 characters (`PLANNER_RESPONSE`), emitting only a single `"\n"` body chunk, and ending normally with `end_turn`. Pelago recorded the turn as `completed / success` with no error notice and no Retry button, forcing the owner to ask the same question a second time. Downstream consumers (scheduled automations, delegation auto-capture, workflow steps, and direct HTTP model subtasks) could also treat empty or zero-width-only turns as successful completions.

## 2. Root Cause

- `Pelago Direct` had `evaluateZeroBodyCompletion` (`src/main/pelago-direct/pelago-direct-turn-loop-completion.ts`), which checked `text.trim().length > 0` (missing zero-width characters such as `\u200B`/`\uFEFF`) and lacked exclusions for non-text deliverables, running background jobs, denied approvals, and silent wakes.
- `ACP` (`src/main/acp/turns/acp-structured-turn-flight.ts`) and `Codex` (`src/main/codex/structured/journal/codex-structured-journal-translation-turn-boundaries.ts`) trusted `stopReason === 'end_turn'` and `status === 'completed'` unconditionally, recording `outcome: 'success'` even with zero visible assistant prose after the last tool call.
- Downstream consumers lacked defense-in-depth empty-answer checks (`automation-chat-run-observation.ts`, `bot-run-results.ts`, `pelago-delegation-turn-hook.ts`, `pelago-pipeline-delegation-step.ts`, `pelago-model-subrun-http.ts`, `pelago-model-subrun-io.ts`), and `pelago-pipeline-direct-step.ts` only checked `cleaned.length > 0` without stripping zero-width characters or summing both attempts' usage.

## 3. Real Code Fix

- Added a single shared predicate and prompt/error module (`src/shared/agent-session/lifecycle/empty-answer-guard.ts`) defining invisible-character stripping (`hasVisibleAnswerText`), non-text deliverable classification (`isNonTextResultToolCall`), journal-turn inspection (`inspectJournalTurnEmptyAnswer`, classifying assistant `tool-call` blocks by tool name and counting only pending approval cards), `humanizeEmptyAnswerError`, and `evaluateEmptyAnswer`.
- Wired all three employee engines to the shared predicate with identical exclusions (Stop/interruption, live background work, non-text deliverables including question cards, still-pending approval cards, images, files, and board cards, existing failure notices, internal commands/compaction, and silent wakes such as `look-around` and `reply-only`). Denied/refused approvals with no visible prose now nudge once across Direct, Codex, and Antigravity (counting Antigravity's `continueAfterRefusal` as that single nudge without stacking) and fail visibly if still empty:
  - **ACP / Antigravity** (`acp-empty-answer-continuation.ts`, `acp-turn-result-continuation.ts`, `acp-dialect.ts`, `antigravity-dialect.ts`, `acp-structured-turn-flight.ts`): nudges at most once in-turn when `dialect.continueAfterEmptyAnswer === true` (enabled only on `ANTIGRAVITY_ACP_DIALECT`, off by default for all other ACP dialects), and fails visibly (`outcome: 'failure'`, `reasoning_only_empty_response:...`) if still empty or when auto-nudge is off.
  - **Codex** (`codex-empty-answer-carry.ts`, `codex-empty-answer-observer.ts`, `codex-empty-answer-continuation.ts`, `codex-structured-journal-translation-turn-boundaries.ts`): holds the original journal turn open, sends at most one internal `turn/start` without arming `dispatchEchoes` (invisible to the owner, no user bubble, unchanged `actsFor`), carries continuation items and usage onto the original turn, and fails visibly if still empty.
  - **Pelago Direct** (`pelago-direct-turn-loop-completion.ts`, `pelago-direct-turn-loop-iteration.ts`, `pelago-direct-turn-loop-helpers.ts`, `pelago-direct-tool-dispatch.ts`): migrated `evaluateZeroBodyCompletion` onto `evaluateEmptyAnswer` with zero-width stripping, updated nudge wording, and full exclusion flags.
- Updated 3-locale error copy (`pelago.direct.reasoningOnlyEmptyResponse` and `ztc.org.delegation.systemError.emptyAnswer`) to plain human copy (`"这次只想了想，没有写出回答。"` / `"這次只想了想，沒有寫出回答。"` / `"Only thought about it this time, without writing an answer."`) wired into the existing folded error card + Retry button and `pelago-system-note.ts`.
- Wired downstream consumers (`automation-chat-run-observation.ts`, `bot-run-turn-watch.ts`, `bot-run-results.ts`, `ztc-event-runtime-wiring.ts`, `pelago-delegation-turn-hook.ts`, `pelago-delegation-turn-failure.ts`, `pelago-pipeline-direct-step.ts`, `pelago-pipeline-delegation-step.ts`, `pelago-pipeline-step-failure.ts`, `pelago-model-subrun-http.ts`, `pelago-model-subrun-io.ts`) to fail empty non-quiet runs with plain human errors, bill HTTP subrun retries under the same `sessionId`, and preserve written files & filenames on failed delegations/workflows.

## 4. Permanent Regression Fence

- `src/shared/agent-session/lifecycle/empty-answer-guard.test.ts` (shared predicate & journal `tool-call`/approval inspection).
- `src/main/acp/turns/acp-empty-answer.test.ts` (Antigravity matrix incl. denied approval -> single refusal continuation -> visible failure + generic ACP fail-without-nudge + usage + silent wakes + Retry).
- `src/main/codex/structured/turns/codex-empty-answer.test.ts` (Codex matrix incl. denied approval -> single nudge -> visible failure + usage + no user bubble + silent wakes + Retry).
- `src/main/pelago-direct/pelago-direct-empty-answer.test.ts` (Pelago Direct matrix incl. approval & governance denials -> single nudge -> visible failure + usage summation + silent wakes).
- `src/main/bots/pelago-empty-answer-downstream.test.ts` (scheduled automations, delegation & workflow written-file preservation + human `lastError`, HTTP model subtask single-`sessionId` billing).
- `src/renderer/src/components/native-chat/messages/notices/NativeChatEmptyAnswerRetry.test.tsx` (Retry button across all 3 employee engines resending the owner's original prompt).

## 5. Verification

- Baseline reproduction confirmed ACP thought + `"\n"` -> `end_turn` and Codex reasoning-only -> `turn/completed` both produced `outcome: 'success'` before edits.
- Verified with `vitest` across `src/main/acp`, `src/main/antigravity`, `src/main/codex`, `src/main/pelago-direct`, `src/main/automations`, `src/main/bots`, `src/main/native-chat`, renderer notice/failure tests, and i18n guards; `tsc --noEmit` on `tsconfig.node.json`, `tsconfig.cli.json`, and `tsconfig.tc.web.json`; `verify-localization-catalog.mjs`; `check-max-lines-ratchet.mjs`; `oxlint`; and `ztc-privacy-guard.mjs --all`.
- Not covered: live Antigravity / Codex desktop GUI interaction on Windows (verified via scripted protocol harnesses on Linux build host).
