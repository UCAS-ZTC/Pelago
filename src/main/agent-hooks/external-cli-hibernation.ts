import {
  reconcileExternalCliShellReturn,
  type ShellReturnProbeInput,
  type ShellReturnReconciliation
} from './external-cli-shell-return'
import {
  DEFAULT_EXTERNAL_CLI_IDLE_TIMEOUT_MS,
  HIBERNATION_CARRY_MS,
  type CarrySnapshot,
  type ExternalCliHibernationOptions,
  type ExternalCliSessionSnapshot,
  type HibernatedCliRecord,
  type HibernationDecisionReason,
  type HibernationEvaluation,
  type LiveTerminalOverlayInput,
  type ResolvedExternalCliDisplayState
} from './external-cli-hibernation-types'

export * from './external-cli-hibernation-types'
export * from './external-cli-shell-return'
export * from './phone-alert-gate'

const DEFAULT_MAX_PER_SWEEP = 4
// 100% ASCII-safe regexes so headless orcad bundles remain strictly ASCII-clean.
const GOAL_COMMAND_RE = /(?:^|\s)\/goal(?:\s|$)/i
const LOOP_COMMAND_RE = /(?:^|\s)\/loop(?:\s|$)/i
const GENERIC_SHELL_OR_AGENT_TITLE_RE =
  /^(?:claude(?:\s+code)?|codex|pi|omp|agy|antigravity|opencode|amp|devin|hermes|grok|gemini|zsh|bash|fish|sh|dash|pwsh|powershell|cmd|~.*|\/.*|[a-z]:\\.*|.*\.exe(?:\s.*)?)$/i

/**
 * Reclaims memory from long-idle external CLI PTYs while strictly protecting `/goal`, `/loop`,
 * and Company Mode delegated tasks, preserving 60s anti-flash state across wake/reconnects,
 * and reconciling stuck agents that exit back to a bare shell.
 */
export class ExternalCliHibernationController {
  private idleTimeoutMs: number | null
  private readonly carryMs: number
  private readonly maxPerSweep: number
  private readonly hibernated = new Map<string, HibernatedCliRecord>()
  private readonly carried = new Map<string, CarrySnapshot>()

  constructor(private readonly options: ExternalCliHibernationOptions = {}) {
    this.idleTimeoutMs =
      options.idleTimeoutMs === undefined
        ? DEFAULT_EXTERNAL_CLI_IDLE_TIMEOUT_MS
        : options.idleTimeoutMs
    this.carryMs = options.carryMs ?? HIBERNATION_CARRY_MS
    this.maxPerSweep = Math.max(1, options.maxPerSweep ?? DEFAULT_MAX_PER_SWEEP)
  }

  getIdleTimeoutMs(): number | null {
    return this.idleTimeoutMs
  }

  setIdleTimeoutMs(timeoutMs: number | null): void {
    this.idleTimeoutMs = timeoutMs !== null && timeoutMs > 0 ? timeoutMs : null
  }

  isHibernated(paneKey: string): boolean {
    return this.hibernated.has(paneKey)
  }

  getHibernated(paneKey: string): HibernatedCliRecord | undefined {
    return this.hibernated.get(paneKey)
  }

  listHibernated(): HibernatedCliRecord[] {
    return [...this.hibernated.values()]
  }

  evaluate(session: ExternalCliSessionSnapshot, now = Date.now()): HibernationEvaluation {
    if (this.idleTimeoutMs === null || this.idleTimeoutMs <= 0) {
      return { hibernate: false, reason: 'disabled' }
    }
    if (this.hibernated.has(session.paneKey)) {
      return { hibernate: false, reason: 'already_hibernated' }
    }
    const commandText = session.activeCommandText ?? ''
    if (session.activeGoal === true || GOAL_COMMAND_RE.test(commandText)) {
      return { hibernate: false, reason: 'active_goal' }
    }
    if (session.activeLoop === true || LOOP_COMMAND_RE.test(commandText)) {
      return { hibernate: false, reason: 'active_loop' }
    }
    if (session.activeCompanyTask === true) {
      return { hibernate: false, reason: 'active_company_task' }
    }
    if (session.hasBackgroundWork === true) {
      return { hibernate: false, reason: 'background_work' }
    }
    if (session.state === 'working') {
      return { hibernate: false, reason: 'working' }
    }
    if (session.state === 'blocked') {
      return { hibernate: false, reason: 'blocked' }
    }
    if (session.isFocused === true) {
      return { hibernate: false, reason: 'focused' }
    }
    const resumable =
      session.resumable !== false &&
      typeof session.providerSessionId === 'string' &&
      session.providerSessionId.trim().length > 0
    if (!resumable) {
      return { hibernate: false, reason: 'not_resumable' }
    }
    if (now - session.lastActivityAt < this.idleTimeoutMs) {
      return { hibernate: false, reason: 'below_idle_threshold' }
    }
    return { hibernate: true, reason: 'idle_timeout' }
  }

  sweep(
    sessions: readonly ExternalCliSessionSnapshot[],
    now = Date.now()
  ): {
    hibernated: HibernatedCliRecord[]
    skipped: { paneKey: string; reason: HibernationDecisionReason }[]
  } {
    const eligible: ExternalCliSessionSnapshot[] = []
    const skipped: { paneKey: string; reason: HibernationDecisionReason }[] = []
    for (const session of sessions) {
      const verdict = this.evaluate(session, now)
      if (verdict.hibernate) {
        eligible.push(session)
      } else {
        skipped.push({ paneKey: session.paneKey, reason: verdict.reason })
      }
    }
    eligible.sort((left, right) => left.lastActivityAt - right.lastActivityAt)
    const hibernated: HibernatedCliRecord[] = []
    for (const session of eligible.slice(0, this.maxPerSweep)) {
      const record: HibernatedCliRecord = {
        paneKey: session.paneKey,
        agentType: session.agentType,
        providerSessionId: session.providerSessionId!,
        state: 'idle',
        cwd: session.cwd ?? null,
        args: [...(session.args ?? [])],
        terminalTitle: session.terminalTitle ?? null,
        hibernatedAt: now
      }
      this.hibernated.set(session.paneKey, record)
      this.carried.delete(session.paneKey)
      this.options.onHibernate?.(record)
      hibernated.push(record)
    }
    return { hibernated, skipped }
  }

  wake(paneKey: string, now = Date.now()): HibernatedCliRecord | null {
    const record = this.hibernated.get(paneKey)
    if (!record) {
      return null
    }
    this.hibernated.delete(paneKey)
    this.carried.set(paneKey, {
      agentType: record.agentType,
      providerSessionId: record.providerSessionId,
      state: record.state,
      terminalTitle: record.terminalTitle,
      carriedAt: now
    })
    this.options.onWake?.(record)
    return record
  }

  beginReconnectTransition(
    snapshot: Pick<
      ExternalCliSessionSnapshot,
      'paneKey' | 'agentType' | 'providerSessionId' | 'state' | 'terminalTitle'
    >,
    now = Date.now()
  ): void {
    this.carried.set(snapshot.paneKey, {
      agentType: snapshot.agentType,
      providerSessionId: snapshot.providerSessionId,
      state: snapshot.state,
      terminalTitle: snapshot.terminalTitle ?? null,
      carriedAt: now
    })
  }

  applyCarry(
    paneKey: string,
    live: LiveTerminalOverlayInput,
    now = Date.now()
  ): Partial<Pick<CarrySnapshot, 'agentType' | 'providerSessionId' | 'state' | 'terminalTitle'>> | null {
    const carry = this.carried.get(paneKey)
    if (!carry) {
      return null
    }
    if (now - carry.carriedAt > this.carryMs || (live.agentType && live.agentType !== carry.agentType)) {
      this.carried.delete(paneKey)
      return null
    }
    const out: Partial<
      Pick<CarrySnapshot, 'agentType' | 'providerSessionId' | 'state' | 'terminalTitle'>
    > = {}
    if (!live.agentType) {
      out.agentType = carry.agentType
    }
    const liveSession = live.providerSessionId ?? null
    const trustLive = live.trustLiveSession === true
    if (carry.providerSessionId && (!liveSession || (!trustLive && liveSession !== carry.providerSessionId))) {
      out.providerSessionId = carry.providerSessionId
    }
    if (!live.state || (!live.agentType && (live.state === 'exited' || live.state === 'idle'))) {
      out.state = carry.state
    }
    const liveTitle = (live.terminalTitle ?? '').trim()
    if (carry.terminalTitle && (!liveTitle || GENERIC_SHELL_OR_AGENT_TITLE_RE.test(liveTitle))) {
      out.terminalTitle = carry.terminalTitle
    }
    if (Object.keys(out).length === 0 && trustLive) {
      this.carried.delete(paneKey)
      return null
    }
    return Object.keys(out).length > 0 ? out : null
  }

  resolveDisplayState(
    paneKey: string,
    live: LiveTerminalOverlayInput,
    now = Date.now()
  ): ResolvedExternalCliDisplayState {
    const sleeping = this.hibernated.get(paneKey)
    if (sleeping) {
      if (live.agentType) {
        this.wake(paneKey, now)
      } else {
        return {
          sleeping: true,
          carried: false,
          agentType: sleeping.agentType,
          providerSessionId: sleeping.providerSessionId,
          state: 'idle',
          terminalTitle: sleeping.terminalTitle
        }
      }
    }
    const carried = this.applyCarry(paneKey, live, now)
    return {
      sleeping: false,
      carried: carried !== null,
      agentType: carried?.agentType ?? live.agentType ?? null,
      providerSessionId: carried?.providerSessionId ?? live.providerSessionId ?? null,
      state: carried?.state ?? live.state ?? 'idle',
      terminalTitle: carried?.terminalTitle ?? live.terminalTitle ?? null
    }
  }

  reconcileShellReturn(paneKey: string, probe: ShellReturnProbeInput): ShellReturnReconciliation {
    const result = reconcileExternalCliShellReturn(probe)
    if (result.returnedToShell && !this.hibernated.has(paneKey)) {
      this.carried.delete(paneKey)
    }
    return result
  }

  prune(activePaneKeys: ReadonlySet<string>): void {
    for (const key of this.hibernated.keys()) {
      if (!activePaneKeys.has(key)) {
        this.hibernated.delete(key)
      }
    }
    for (const key of this.carried.keys()) {
      if (!activePaneKeys.has(key)) {
        this.carried.delete(key)
      }
    }
  }
}
