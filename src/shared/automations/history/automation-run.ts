import type { SetupTrustMismatch } from '../../worktree/create-types'
import type { TaskSourceContext, WorkspaceRunContext } from '../../work-items/task-source-context'
import type { AutomationRunEvent } from '../../automation-event-triggers'
import type { AutomationTriggeredBy } from '../../bots/bot-acts-for'
import type { PelagoClaimsMark } from '../../ztc-bots/pelago-claims-mark'
import { AUTOMATION_RUN_FAILURE_COPY } from './automation-run-failure-copy'
import type { AutomationRunDeliverable, AutomationRunOutcome } from './automation-run-outcome'

export type { AutomationRunDeliverable, AutomationRunOutcome } from './automation-run-outcome'

export type AutomationRunStatus =
  | 'pending'
  | 'dispatching'
  | 'dispatched'
  | 'completed'
  | 'skipped_precheck'
  | 'skipped_missed'
  | 'skipped_unavailable'
  | 'skipped_needs_interactive_auth'
  | 'dispatch_failed'

export type AutomationRunTrigger = 'scheduled' | 'manual' | 'event'

/** The error a cancelled run records; a later completion of its agent does not replace it. */
export const AUTOMATION_RUN_CANCELLED_ERROR = AUTOMATION_RUN_FAILURE_COPY.runCancelled

/** Statuses a run can never leave; only these are safe to evict from history. */
/**
 * The time a run is listed under everywhere (list, detail, rail, run tables): its scheduled
 * slot. A folded run (repeated identical refusals) is listed under its latest occurrence.
 */
export function getAutomationRunListedAt(
  run: Pick<AutomationRun, 'scheduledFor' | 'occurrenceCount' | 'lastOccurrenceAt'>
): number {
  return (run.occurrenceCount ?? 1) > 1 &&
    run.lastOccurrenceAt !== undefined &&
    run.lastOccurrenceAt > run.scheduledFor
    ? run.lastOccurrenceAt
    : run.scheduledFor
}

export function isFinalAutomationRunStatus(status: AutomationRunStatus): boolean {
  return (
    status === 'completed' ||
    status === 'dispatch_failed' ||
    status === 'skipped_precheck' ||
    status === 'skipped_missed' ||
    status === 'skipped_unavailable' ||
    status === 'skipped_needs_interactive_auth'
  )
}

/** Folded runs keep their first occurrence's timestamps, so the latest occurrence is when it last ran. */
export function getAutomationRunLastRunAt(
  run: Pick<
    AutomationRun,
    'dispatchedAt' | 'startedAt' | 'createdAt' | 'occurrenceCount' | 'lastOccurrenceAt'
  >
): number {
  const at = run.dispatchedAt ?? run.startedAt ?? run.createdAt
  return (run.occurrenceCount ?? 1) > 1 && run.lastOccurrenceAt && run.lastOccurrenceAt > at
    ? run.lastOccurrenceAt
    : at
}

export type AutomationRunUsageProvider = 'claude' | 'codex' | 'pelago-direct' | 'antigravity'

export type AutomationRunUsageStatus = 'known' | 'unavailable'

export type AutomationRunUsageAttribution = 'provider_session_time_window'

export type AutomationRunUsageUnavailableReason =
  | 'run_not_finished'
  | 'provider_unsupported'
  | 'remote_usage_unavailable'
  | 'usage_not_enabled'
  | 'scan_failed'
  | 'no_matching_session'
  | 'ambiguous_session'
  | 'engine_own_login'

export type AutomationRunUsage = {
  status: AutomationRunUsageStatus
  provider: AutomationRunUsageProvider | null
  model: string | null
  inputTokens: number | null
  outputTokens: number | null
  cacheReadTokens: number | null
  cacheWriteTokens: number | null
  reasoningOutputTokens: number | null
  totalTokens: number | null
  estimatedCostUsd: number | null
  estimatedCostSource: 'api_equivalent' | null
  providerSessionId: string | null
  attribution: AutomationRunUsageAttribution | null
  collectedAt: number
  unavailableReason: AutomationRunUsageUnavailableReason | null
  unavailableMessage: string | null
}

export type AutomationRunOutputSnapshot = {
  format: 'plain_text'
  content: string
  capturedAt: number
  truncated: boolean
}

export type AutomationPrecheckResult = {
  command: string
  exitCode: number | null
  timedOut: boolean
  durationMs: number
  stdout: string
  stderr: string
  stdoutTruncated: boolean
  stderrTruncated: boolean
  error: string | null
  startedAt: number
  completedAt: number
}

export type AutomationRun = {
  id: string
  automationId: string
  runContext?: WorkspaceRunContext | null
  sourceContext?: TaskSourceContext | null
  title: string
  scheduledFor: number
  status: AutomationRunStatus
  trigger: AutomationRunTrigger
  workspaceId: string | null
  /** Keep run history understandable after workspace deletion removes live metadata. */
  workspaceDisplayName?: string | null
  /** 'chat' for a structured-session run (a bot or a chat-surface automation), whose id is chatSessionId. */
  sessionKind: 'terminal' | 'chat'
  chatSessionId: string | null
  terminalSessionId: string | null
  /** Retain the executed pane/PTY because terminal tabs may later point elsewhere. */
  terminalPaneKey: string | null
  terminalPtyId: string | null
  outputSnapshot: AutomationRunOutputSnapshot | null
  precheckResult: AutomationPrecheckResult | null
  usage: AutomationRunUsage | null
  error: string | null
  /** Localizes `error`; old records omit it and clients show `error` as stored. */
  errorCode?: string
  errorParams?: Record<string, string | number>
  startedAt: number | null
  dispatchedAt: number | null
  /**
   * The dispatch-start time (taken just before the dispatcher runs, the same instant as
   * `dispatchedAt`), recorded only once the launch produced a terminal or chat session, even
   * if the run failed afterwards (prompt delivery, a partial start). It is not a measured
   * open time. Survives terminal retention clearing the pane key. Absent on older records
   * and on runs that never launched.
   */
  launchedAt?: number
  createdAt: number
  /** Persist unique run numbers; retention makes retained count unsuitable. */
  runNumber?: number
  /** Fold consecutive identical target refusals instead of recording each occurrence; absence counts as one. */
  occurrenceCount?: number
  /** `scheduledFor` of the most recently folded occurrence; absent until one folds. */
  lastOccurrenceAt?: number
  /** The latest event folded into it; a manual run of an event automation replays the latest one. */
  event?: AutomationRunEvent
  /** Who did the event that started it, kept as it was when later events fold in; never whom it acts for. */
  triggeredBy?: AutomationTriggeredBy
  /** Keys of the earlier events folded into it, oldest first, so a resend of any is known. */
  eventKeys?: readonly string[]
  /** Its event was a message the bot answered: the bot's conversation turn ran it, in that chat. */
  handledInTurn?: true
  /** Setup was skipped: the new workspace's branch has different setup than the automation approved. */
  setupSkippedReason?: AutomationRunSetupSkippedReason
  /** The skipped setup content, so it can be reviewed and approved for later runs. Older hosts omit it. */
  setupSkippedContent?: SetupTrustMismatch
  /** What the employee reported achieving (absent on older records). */
  outcome?: AutomationRunOutcome
  /** One-line summary reported by the employee via `run_result` / `bot run-result`. */
  outcomeSummary?: string | null
  /** What the employee says the owner needs to do when `outcome === 'needs_owner'`. */
  outcomeNeeds?: string | null
  /** Deliverable files created or reported during this run. */
  deliverables?: readonly AutomationRunDeliverable[]
  /** True when Pelago sent one internal follow-up because the run ended without reporting an outcome. */
  outcomeFollowupSent?: true
  /** True when the reported outcome came from an external-trigger (non-owner) turn. */
  outcomeFromExternalTrigger?: boolean
  /** What in its result does not fit Pelago's own record; null once a later result is in order. */
  claimsMark?: PelagoClaimsMark | null
  /** True when this run is a pre-launch trial (marked as Trial and excluded from today's achieved count). */
  trial?: true
  /** Whether this trial tested a new automation or staged edits on a live automation. */
  trialKind?: 'new' | 'edit'
  /** Number of earlier scheduled times missed while the app was closed before this catch-up/missed row. */
  earlierMissedCount?: number
}

export type AutomationRunSetupSkippedReason = 'setup-changed'

type DeepReadonly<T> = T extends readonly (infer U)[]
  ? readonly DeepReadonly<U>[]
  : T extends object
    ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
    : T

/** Deep-readonly view returned by store run readers so untracked in-place mutations fail typecheck. */
export type ReadonlyAutomationRun = DeepReadonly<AutomationRun>

/** A bounded history response; older hosts may continue returning `runs` only. */
export type AutomationRunsPage = {
  runs: readonly ReadonlyAutomationRun[]
  nextCursor: string | null
}

export type AutomationDispatchResult = Pick<AutomationRun, 'handledInTurn'> & {
  runId: string
  /** When set, the update requires the target run to belong to this automation. */
  expectedAutomationId?: string
  /** Cancel semantics: already-final runs are ignored; non-dispatched active runs throw. */
  cancel?: true
  sessionKind?: 'terminal' | 'chat'
  chatSessionId?: string | null
  status: AutomationRunStatus
  workspaceId?: string | null
  workspaceDisplayName?: string | null
  terminalSessionId?: string | null
  terminalPaneKey?: string | null
  terminalPtyId?: string | null
  outputSnapshot?: AutomationRunOutputSnapshot | null
  precheckResult?: AutomationPrecheckResult | null
  usage?: AutomationRunUsage | null
  error?: string | null
  errorCode?: string | null
  errorParams?: Record<string, string | number> | null
  /** With `dispatched`: when the agent was handed the run, if not now. */
  dispatchedAt?: number
  /** Dispatch-start time, set once the launch produced a terminal or session; kept once recorded. */
  launchedAt?: number
  setupSkippedReason?: AutomationRunSetupSkippedReason
  setupSkippedContent?: SetupTrustMismatch
  outcome?: AutomationRunOutcome | null
  outcomeSummary?: string | null
  outcomeNeeds?: string | null
  deliverables?: readonly AutomationRunDeliverable[] | null
  outcomeFollowupSent?: true
  outcomeFromExternalTrigger?: boolean
  claimsMark?: PelagoClaimsMark | null
}
