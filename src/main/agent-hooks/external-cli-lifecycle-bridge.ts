// Live production lifecycle bridge wiring ExternalCliHibernationController, shell-return reconciliation,
// and PhoneAlertGate into AgentHookServer and terminal phone push notifications.
import type { EnrichedAgentHookEventPayload } from './server/server-types'
import {
  ExternalCliHibernationController,
  type ExternalCliSessionSnapshot,
  type HibernatedCliRecord,
  type LiveTerminalOverlayInput,
  type ResolvedExternalCliDisplayState
} from './external-cli-hibernation'
import {
  reconcileExternalCliShellReturn,
  type ExternalCliStatus,
  type ShellReturnProbeInput,
  type ShellReturnReconciliation
} from './external-cli-shell-return'
import {
  PhoneAlertGate,
  type ExternalCliBlockedKind,
  type PhoneAlertDecision
} from './phone-alert-gate'

export function mapHookStateToExternalCliStatus(state: string | undefined): ExternalCliStatus {
  if (state === 'working' || state === 'running') {
    return 'working'
  }
  if (state === 'waiting' || state === 'blocked' || state === 'permission' || state === 'needs-input') {
    return 'blocked'
  }
  if (state === 'done' || state === 'completed') {
    return 'done'
  }
  if (state === 'error' || state === 'failed') {
    return 'error'
  }
  if (state === 'exited') {
    return 'exited'
  }
  return 'idle'
}

export function buildHibernationSnapshotFromHookRow(
  row: EnrichedAgentHookEventPayload,
  overrides: Partial<ExternalCliSessionSnapshot> = {}
): ExternalCliSessionSnapshot {
  const promptText = row.payload.prompt ?? ''
  const toolInput = row.payload.toolInput ?? ''
  const activeCommandText = [promptText, toolInput].filter(Boolean).join(' ')
  return {
    paneKey: row.paneKey,
    agentType: row.payload.agentType ?? 'external-cli',
    providerSessionId: row.providerSession?.id ?? null,
    state: mapHookStateToExternalCliStatus(row.payload.state),
    lastActivityAt: row.receivedAt,
    isFocused: false,
    activeCommandText,
    activeGoal: overrides.activeGoal,
    activeLoop: overrides.activeLoop,
    activeCompanyTask: overrides.activeCompanyTask ?? Boolean(row.structuredHost),
    hasBackgroundWork: overrides.hasBackgroundWork ?? Boolean(row.claudeRunningNonAgentTask),
    terminalTitle: overrides.terminalTitle ?? null,
    ...overrides
  }
}

export class ExternalCliLifecycleBridge {
  readonly hibernation: ExternalCliHibernationController
  readonly phoneAlertGate: PhoneAlertGate
  private readonly lastStatusByPane = new Map<string, ExternalCliStatus>()

  constructor(options?: {
    hibernation?: ExternalCliHibernationController
    phoneAlertGate?: PhoneAlertGate
  }) {
    this.hibernation = options?.hibernation ?? new ExternalCliHibernationController()
    this.phoneAlertGate = options?.phoneAlertGate ?? new PhoneAlertGate()
  }

  /** Evaluates and records hibernation when an external CLI pane enters reversible sleep (protects /goal, /loop, Company tasks). */
  notePaneSleep(
    row: EnrichedAgentHookEventPayload,
    now = Date.now(),
    overrides?: Partial<ExternalCliSessionSnapshot>
  ): { hibernated: HibernatedCliRecord | null; protectedReason?: string } {
    const snapshot = buildHibernationSnapshotFromHookRow(row, {
      lastActivityAt: Math.min(row.receivedAt, now - (this.hibernation.getIdleTimeoutMs() ?? 0)),
      ...overrides
    })
    const verdict = this.hibernation.evaluate(snapshot, now)
    if (!verdict.hibernate) {
      // Even when protected or below threshold, arm 60s carry if the process is stopping reversibly.
      this.hibernation.beginReconnectTransition(snapshot, now)
      return { hibernated: null, protectedReason: verdict.reason }
    }
    const result = this.hibernation.sweep([snapshot], now)
    return { hibernated: result.hibernated[0] ?? null }
  }

  /** Wakes a hibernated pane on spawn/reconnect and activates the 60s anti-flash carry window. */
  notePaneSpawnWake(paneKey: string, now = Date.now()): HibernatedCliRecord | null {
    return this.hibernation.wake(paneKey, now)
  }

  /** Resolves live display state with 60s anti-flash carry over generic shell titles or transient gaps. */
  resolveDisplayState(
    paneKey: string,
    live: LiveTerminalOverlayInput,
    now = Date.now()
  ): ResolvedExternalCliDisplayState {
    return this.hibernation.resolveDisplayState(paneKey, live, now)
  }

  /** Projects an external CLI status/title payload through the 60s anti-flash carry window. */
  projectStatusPayload<
    T extends {
      paneKey: string
      structuredHost?: unknown
      paneSleep?: unknown
      agentType?: string
      providerSession?: { id: string }
      state: string
      prompt?: string
    }
  >(row: T, liveTitle?: string | null, now = Date.now()): T {
    if (row.structuredHost) {
      return row
    }
    const liveAgentType = row.agentType && row.agentType !== 'unknown' ? row.agentType : null
    const resolved = this.resolveDisplayState(
      row.paneKey,
      {
        agentType: row.paneSleep ? null : liveAgentType,
        providerSessionId: row.providerSession?.id ?? null,
        state: mapHookStateToExternalCliStatus(row.state),
        terminalTitle: liveTitle ?? row.prompt ?? null
      },
      now
    )
    if (!resolved.carried && !resolved.sleeping) {
      return row
    }
    const nextAgentType = liveAgentType ?? resolved.agentType ?? row.agentType
    const nextProviderSession =
      row.providerSession ??
      (resolved.providerSessionId ? { id: resolved.providerSessionId } : undefined)
    const nextPrompt =
      resolved.carried && resolved.terminalTitle && resolved.terminalTitle !== row.prompt
        ? resolved.terminalTitle
        : row.prompt
    if (
      nextAgentType === row.agentType &&
      nextProviderSession === row.providerSession &&
      nextPrompt === row.prompt
    ) {
      return row
    }
    return {
      ...row,
      ...(nextAgentType !== undefined ? { agentType: nextAgentType } : {}),
      ...(nextProviderSession !== undefined ? { providerSession: nextProviderSession } : {}),
      ...(nextPrompt !== undefined ? { prompt: nextPrompt } : {})
    }
  }

  /** Projects an enriched hook row through the 60s anti-flash carry window before listener/window fanout. */
  projectEnrichedRow(row: EnrichedAgentHookEventPayload, now = Date.now()): EnrichedAgentHookEventPayload {
    if (row.structuredHost) {
      return row
    }
    const projected = this.projectStatusPayload(
      {
        paneKey: row.paneKey,
        structuredHost: row.structuredHost,
        paneSleep: row.paneSleep,
        agentType: row.payload.agentType,
        providerSession: row.providerSession,
        state: row.payload.state,
        prompt: row.payload.prompt
      },
      null,
      now
    )
    if (
      projected.agentType === row.payload.agentType &&
      projected.providerSession === row.providerSession &&
      projected.prompt === row.payload.prompt
    ) {
      return row
    }
    return {
      ...row,
      ...(projected.providerSession ? { providerSession: projected.providerSession } : {}),
      payload: {
        ...row.payload,
        ...(projected.agentType !== undefined ? { agentType: projected.agentType } : {}),
        ...(projected.prompt !== undefined ? { prompt: projected.prompt } : {})
      }
    }
  }

  /** Reconciles an external CLI that exited or crashed back to a bare interactive shell. */
  reconcileShellReturn(paneKey: string, probe: ShellReturnProbeInput): ShellReturnReconciliation {
    const result = this.hibernation.reconcileShellReturn(paneKey, probe)
    if (result.returnedToShell) {
      this.lastStatusByPane.set(paneKey, result.reconciledState)
    }
    return result
  }

  /** Evaluates whether a status change should trigger a phone/IM alert (urgent approvals always punch through). */
  evaluatePhoneAlert(input: {
    paneKey: string
    toState: ExternalCliStatus
    blockedKind?: ExternalCliBlockedKind
    urgent?: boolean
    approvalId?: string
    summary?: string
    now?: number
  }): PhoneAlertDecision {
    const now = input.now ?? Date.now()
    const from = this.lastStatusByPane.get(input.paneKey) ?? 'idle'
    this.lastStatusByPane.set(input.paneKey, input.toState)
    return this.phoneAlertGate.evaluate(
      {
        paneId: input.paneKey,
        from,
        to: input.toState,
        ...(input.blockedKind ? { blockedKind: input.blockedKind } : {}),
        ...(input.urgent !== undefined ? { urgent: input.urgent } : {}),
        ...(input.approvalId ? { approvalId: input.approvalId } : {}),
        ...(input.summary ? { summary: input.summary } : {})
      },
      now
    )
  }

  prune(activePaneKeys: ReadonlySet<string>, now = Date.now()): void {
    this.hibernation.prune(activePaneKeys)
    this.phoneAlertGate.seen([...activePaneKeys], now)
    for (const key of this.lastStatusByPane.keys()) {
      if (!activePaneKeys.has(key)) {
        this.lastStatusByPane.delete(key)
      }
    }
  }
}

export { reconcileExternalCliShellReturn }
