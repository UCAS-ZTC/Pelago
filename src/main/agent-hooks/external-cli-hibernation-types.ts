import type { ExternalCliStatus } from './external-cli-shell-return'

/** Default idle threshold before reclaiming a long-idle external CLI PTY (15 minutes). */
export const DEFAULT_EXTERNAL_CLI_IDLE_TIMEOUT_MS = 15 * 60_000
/** 60-second anti-flash carry window across hibernation wakeups and brief reconnects. */
export const HIBERNATION_CARRY_MS = 60_000

export type ExternalCliSessionSnapshot = {
  paneKey: string
  agentType: string
  providerSessionId: string | null
  state: ExternalCliStatus
  lastActivityAt: number
  isFocused?: boolean
  cwd?: string | null
  args?: string[]
  terminalTitle?: string | null
  /** True when the session has an active `/goal` directive. */
  activeGoal?: boolean
  /** True when the session has an active `/loop` schedule/iteration. */
  activeLoop?: boolean
  /** True when the session is executing a Company Mode delegated task. */
  activeCompanyTask?: boolean
  /** Optional active slash-command or mode text inspected for `/goal` or `/loop`. */
  activeCommandText?: string | null
  /** True when child background servers/subagents are still running under the CLI. */
  hasBackgroundWork?: boolean
  /** Whether the agent can resume its session from disk on wake (default true when providerSessionId is non-empty). */
  resumable?: boolean
}

export type HibernatedCliRecord = {
  paneKey: string
  agentType: string
  providerSessionId: string
  state: ExternalCliStatus
  cwd: string | null
  args: string[]
  terminalTitle: string | null
  hibernatedAt: number
}

export type HibernationDecisionReason =
  | 'idle_timeout'
  | 'disabled'
  | 'already_hibernated'
  | 'active_goal'
  | 'active_loop'
  | 'active_company_task'
  | 'background_work'
  | 'working'
  | 'blocked'
  | 'focused'
  | 'not_resumable'
  | 'below_idle_threshold'

export type HibernationEvaluation = {
  hibernate: boolean
  reason: HibernationDecisionReason
}

export type CarrySnapshot = {
  agentType: string
  providerSessionId: string | null
  state: ExternalCliStatus
  terminalTitle: string | null
  carriedAt: number
}

export type LiveTerminalOverlayInput = {
  agentType?: string | null
  providerSessionId?: string | null
  state?: ExternalCliStatus | null
  terminalTitle?: string | null
  trustLiveSession?: boolean
}

export type ResolvedExternalCliDisplayState = {
  sleeping: boolean
  carried: boolean
  agentType: string | null
  providerSessionId: string | null
  state: ExternalCliStatus
  terminalTitle: string | null
}

export type ExternalCliHibernationOptions = {
  /** Idle timeout in milliseconds; 0 or null disables automatic hibernation. */
  idleTimeoutMs?: number | null
  /** Duration of the anti-flash carry guard (default 60_000 ms). */
  carryMs?: number
  /** Maximum sessions reclaimed in a single sweep. */
  maxPerSweep?: number
  onHibernate?: (record: HibernatedCliRecord) => void
  onWake?: (record: HibernatedCliRecord) => void
}
