import { describe, expect, it, vi } from 'vitest'
import { AgentHookServer } from './server/agent-hook-server'
import { agentHookRuntimeDeps } from './runtime/agent-hook-runtime-deps'
import { admitLegacyAgentStatus } from '../../shared/agent-hook-listener/listener-state'
import { AGENT_STATUS_2A_CURRENT_PRODUCER_MODE } from '../../shared/agent-status/transport/agent-status-legacy-adapter'
import { TerminalAgentPhonePush } from '../runtime/push/notifications/terminal-agent-phone-push'
import type { MobileNotificationDispatchEvent } from '../runtime/push/notifications/runtime-mobile-notification-controller'
import {
  DEFAULT_EXTERNAL_CLI_IDLE_TIMEOUT_MS,
  detectDisconnectedAgentBanner,
  ExternalCliHibernationController,
  HIBERNATION_CARRY_MS,
  isBareInteractiveShellScreen,
  isBareShellProcessName,
  PHONE_ALERT_BLOCKED_AFTER_WORK_MS,
  PHONE_ALERT_DONE_COOLDOWN_MS,
  PHONE_ALERT_STARTUP_MS,
  PhoneAlertGate,
  reconcileExternalCliShellReturn,
  type ExternalCliSessionSnapshot
} from './external-cli-hibernation'

function makeSession(
  overrides: Partial<ExternalCliSessionSnapshot> = {}
): ExternalCliSessionSnapshot {
  return {
    paneKey: 'pane-1',
    agentType: 'claude',
    providerSessionId: 'sess-123',
    state: 'idle',
    lastActivityAt: 1_000,
    isFocused: false,
    cwd: '/workspace/pelago',
    args: ['--resume', 'sess-123'],
    terminalTitle: 'Auth refactor',
    ...overrides
  }
}

describe('ExternalCliHibernationController: idle sweep & strict /goal, /loop, Company Mode protection', () => {
  it('never hibernates sessions with active /goal, /loop, or Company Mode delegated tasks', () => {
    const controller = new ExternalCliHibernationController({ idleTimeoutMs: 60_000 })
    const now = 1_000_000

    expect(controller.evaluate(makeSession({ activeGoal: true }), now)).toEqual({
      hibernate: false,
      reason: 'active_goal'
    })
    expect(
      controller.evaluate(makeSession({ activeCommandText: '/goal ship v0.1.34 cleanly' }), now)
    ).toEqual({
      hibernate: false,
      reason: 'active_goal'
    })
    expect(controller.evaluate(makeSession({ activeLoop: true }), now)).toEqual({
      hibernate: false,
      reason: 'active_loop'
    })
    expect(
      controller.evaluate(makeSession({ activeCommandText: '/loop 5m check ci' }), now)
    ).toEqual({
      hibernate: false,
      reason: 'active_loop'
    })
    expect(controller.evaluate(makeSession({ activeCompanyTask: true }), now)).toEqual({
      hibernate: false,
      reason: 'active_company_task'
    })
    expect(controller.evaluate(makeSession({ state: 'working' }), now)).toEqual({
      hibernate: false,
      reason: 'working'
    })
    expect(controller.evaluate(makeSession({ state: 'blocked' }), now)).toEqual({
      hibernate: false,
      reason: 'blocked'
    })
    expect(controller.evaluate(makeSession({ isFocused: true }), now)).toEqual({
      hibernate: false,
      reason: 'focused'
    })
    expect(controller.evaluate(makeSession({ providerSessionId: null }), now)).toEqual({
      hibernate: false,
      reason: 'not_resumable'
    })
  })

  it('reclaims longest-idle eligible sessions up to maxPerSweep and supports configurable timeout', () => {
    const onHibernate = vi.fn()
    const controller = new ExternalCliHibernationController({
      idleTimeoutMs: DEFAULT_EXTERNAL_CLI_IDLE_TIMEOUT_MS,
      maxPerSweep: 2,
      onHibernate
    })

    const now = 2_000_000
    const result = controller.sweep(
      [
        makeSession({ paneKey: 'recent', lastActivityAt: now - 5_000 }),
        makeSession({ paneKey: 'oldest', lastActivityAt: now - 40 * 60_000 }),
        makeSession({ paneKey: 'middle', lastActivityAt: now - 25 * 60_000 }),
        makeSession({ paneKey: 'third-idle', lastActivityAt: now - 20 * 60_000 }),
        makeSession({ paneKey: 'goal-protected', lastActivityAt: now - 60 * 60_000, activeGoal: true })
      ],
      now
    )

    expect(result.hibernated.map((r) => r.paneKey)).toEqual(['oldest', 'middle'])
    expect(onHibernate).toHaveBeenCalledTimes(2)
    expect(controller.isHibernated('oldest')).toBe(true)
    expect(controller.isHibernated('goal-protected')).toBe(false)

    // Setting timeout to 0 disables automatic hibernation.
    controller.setIdleTimeoutMs(0)
    expect(controller.evaluate(makeSession({ paneKey: 'third-idle', lastActivityAt: 0 }), now)).toEqual({
      hibernate: false,
      reason: 'disabled'
    })
  })

  it('preserves terminal status, session, and title via 60s carry anti-flash guard across wake/reconnect', () => {
    const onWake = vi.fn()
    const controller = new ExternalCliHibernationController({
      idleTimeoutMs: 60_000,
      onWake
    })
    const t0 = 100_000
    controller.sweep([makeSession({ paneKey: 'p1', lastActivityAt: 0 })], t0)

    // While asleep, resolveDisplayState returns sleeping overlay without blank flash.
    expect(controller.resolveDisplayState('p1', { agentType: null, terminalTitle: 'pwsh' }, t0 + 1_000)).toEqual({
      sleeping: true,
      carried: false,
      agentType: 'claude',
      providerSessionId: 'sess-123',
      state: 'idle',
      terminalTitle: 'Auth refactor'
    })

    // Wake arms 60s carry guard so transient blank/pwsh states never flash blank or offline.
    const wakeAt = t0 + 5_000
    controller.wake('p1', wakeAt)
    expect(onWake).toHaveBeenCalledTimes(1)

    const duringReconnect = controller.resolveDisplayState(
      'p1',
      { agentType: null, providerSessionId: null, state: 'exited', terminalTitle: 'pwsh.exe' },
      wakeAt + 15_000
    )
    expect(duringReconnect).toEqual({
      sleeping: false,
      carried: true,
      agentType: 'claude',
      providerSessionId: 'sess-123',
      state: 'idle',
      terminalTitle: 'Auth refactor'
    })

    // Still active right at the 60s boundary (carries missing state + session + non-generic title).
    const atBoundary = controller.applyCarry(
      'p1',
      { agentType: 'claude', providerSessionId: null, terminalTitle: 'claude' },
      wakeAt + HIBERNATION_CARRY_MS
    )
    expect(atBoundary).toEqual({
      providerSessionId: 'sess-123',
      state: 'idle',
      terminalTitle: 'Auth refactor'
    })

    // When live state is already reported, carry preserves only missing session/title.
    const withLiveState = controller.applyCarry(
      'p1',
      { agentType: 'claude', providerSessionId: null, state: 'working', terminalTitle: 'claude' },
      wakeAt + HIBERNATION_CARRY_MS
    )
    expect(withLiveState).toEqual({
      providerSessionId: 'sess-123',
      terminalTitle: 'Auth refactor'
    })

    // Expires strictly past 60s.
    const afterExpiry = controller.applyCarry(
      'p1',
      { agentType: 'claude', providerSessionId: null, terminalTitle: 'claude' },
      wakeAt + HIBERNATION_CARRY_MS + 1
    )
    expect(afterExpiry).toBeNull()
  })

  it('supports carry anti-flash guard on brief non-hibernation reconnect transitions', () => {
    const controller = new ExternalCliHibernationController()
    const t0 = 50_000
    controller.beginReconnectTransition(
      {
        paneKey: 'ssh-pane',
        agentType: 'codex',
        providerSessionId: 'codex-77',
        state: 'working',
        terminalTitle: 'DB migration'
      },
      t0
    )

    const carried = controller.resolveDisplayState(
      'ssh-pane',
      { agentType: null, state: null, terminalTitle: 'bash' },
      t0 + 10_000
    )
    expect(carried).toEqual({
      sleeping: false,
      carried: true,
      agentType: 'codex',
      providerSessionId: 'codex-77',
      state: 'working',
      terminalTitle: 'DB migration'
    })
  })
})

describe('External CLI shell-return health detector', () => {
  it('detects bare shell processes and prompts across bash, zsh, pwsh, and cmd.exe', () => {
    expect(isBareShellProcessName('/bin/zsh')).toBe(true)
    expect(isBareShellProcessName('-bash')).toBe(true)
    expect(isBareShellProcessName('C:\\Program Files\\PowerShell\\7\\pwsh.exe')).toBe(true)
    expect(isBareShellProcessName('cmd.exe')).toBe(true)
    expect(isBareShellProcessName('claude')).toBe(false)

    expect(isBareInteractiveShellScreen('PS C:\\Users\\founder\\Pelago> ')).toBe(true)
    expect(isBareInteractiveShellScreen('C:\\Projects\\Pelago>')).toBe(true)
    expect(isBareInteractiveShellScreen('founder@workstation:~/pelago$ ')).toBe(true)
    expect(isBareInteractiveShellScreen('founder@mac ~ % ')).toBe(true)

    // Reject active agent UIs and XML tags.
    expect(
      isBareInteractiveShellScreen('Working on patch...\n? for shortcuts\nPS C:\\Users\\x>')
    ).toBe(false)
    expect(isBareInteractiveShellScreen('<tool_output>\n</tool_output>')).toBe(false)
  })

  it('reconciles stuck working state when CLI exits cleanly or crashes back to a bare shell', () => {
    // Clean exit to bare bash shell.
    const clean = reconcileExternalCliShellReturn({
      currentState: 'working',
      foregroundProcess: 'bash',
      screen: 'All tasks done.\nfounder@host:~/repo$ '
    })
    expect(clean).toMatchObject({
      returnedToShell: true,
      reconciledState: 'exited',
      crashed: false,
      shellName: 'bash'
    })

    // Disconnected Codex crash banner above PowerShell prompt.
    const codexScreen = [
      'Disconnected from this task.',
      'To reconnect, run: codex resume 019c5555-abcd',
      'PS C:\\Users\\founder\\Pelago>'
    ].join('\n')
    const banner = detectDisconnectedAgentBanner(codexScreen)
    expect(banner).toMatchObject({
      agent: 'codex',
      sessionId: '019c5555-abcd',
      resumeCommand: 'codex resume 019c5555-abcd'
    })

    const crashed = reconcileExternalCliShellReturn({
      currentState: 'working',
      foregroundProcess: 'pwsh.exe',
      screen: codexScreen
    })
    expect(crashed).toMatchObject({
      returnedToShell: true,
      reconciledState: 'error',
      crashed: true,
      reason: 'disconnected_banner',
      shellName: 'pwsh.exe',
      sessionId: '019c5555-abcd',
      resumeCommand: 'codex resume 019c5555-abcd'
    })

    // Non-zero exit code without banner also reconciles to error.
    const nonZero = reconcileExternalCliShellReturn({
      currentState: 'working',
      exitCode: 137,
      foregroundProcess: 'zsh'
    })
    expect(nonZero).toMatchObject({
      returnedToShell: true,
      reconciledState: 'error',
      crashed: true,
      reason: 'non_zero_exit'
    })

    // Still inside exit grace period keeps current state.
    const inGrace = reconcileExternalCliShellReturn({
      currentState: 'working',
      foregroundProcess: 'bash',
      goneForMs: 2_000,
      exitGraceMs: 10_000
    })
    expect(inGrace).toMatchObject({
      returnedToShell: false,
      reconciledState: 'working',
      reason: 'within_exit_grace'
    })
  })
})

describe('PhoneAlertGate: non-urgent rate-limiting/coalescing & urgent approval punch-through', () => {
  it('suppresses startup churn and stale blocked redraws while rate-limiting non-urgent bursts', () => {
    const gate = new PhoneAlertGate({
      coalesceWindowMs: 15_000,
      maxNonUrgentPerWindow: 2
    })
    const t0 = 100_000
    // Initial snapshot registers pre-existing panes (born=0); later panes get born=now.
    gate.seen(['existing-1', 'existing-2', 'existing-3'], t0)
    gate.seen(['existing-1', 'existing-2', 'existing-3', 'new-pane'], t0 + 1_000)

    // Newly opened pane within startup window is suppressed for non-urgent done.
    expect(
      gate.evaluate({ paneId: 'new-pane', from: 'working', to: 'done' }, t0 + 5_000)
    ).toMatchObject({ allow: false, reason: 'startup_suppressed' })

    // After startup window passes, non-urgent done succeeds.
    expect(
      gate.evaluate(
        { paneId: 'new-pane', from: 'working', to: 'done' },
        t0 + 1_000 + PHONE_ALERT_STARTUP_MS + 100
      )
    ).toMatchObject({ allow: true, reason: 'turn_finished' })

    // Second done on same pane within 60s cooldown is coalesced.
    const dup = gate.evaluate(
      { paneId: 'new-pane', from: 'working', to: 'done' },
      t0 + 1_000 + PHONE_ALERT_STARTUP_MS + 2_000
    )
    expect(dup).toMatchObject({
      allow: false,
      reason: 'done_cooldown_coalesced',
      coalescedCount: 1
    })

    // Stale blocked redraw long after work ended is suppressed.
    const tWork = t0 + 200_000
    gate.evaluate({ paneId: 'existing-1', from: 'idle', to: 'working' }, tWork)
    expect(
      gate.evaluate(
        { paneId: 'existing-1', from: 'idle', to: 'blocked' },
        tWork + PHONE_ALERT_BLOCKED_AFTER_WORK_MS + 1_000
      )
    ).toMatchObject({ allow: false, reason: 'stale_blocked_suppressed' })
  })

  it('rate-limits non-urgent completions across panes while letting urgent blocking approvals punch straight through', () => {
    const gate = new PhoneAlertGate({
      coalesceWindowMs: 30_000,
      maxNonUrgentPerWindow: 2
    })
    const t = 500_000
    gate.seen(['p1', 'p2', 'p3', 'p4'], t)

    // Saturate the 2-per-window non-urgent rate limit.
    expect(gate.allow({ paneId: 'p1', from: 'working', to: 'done' }, t + 1_000)).toBe(true)
    expect(gate.allow({ paneId: 'p2', from: 'working', to: 'done' }, t + 2_000)).toBe(true)

    const throttled = gate.evaluate({ paneId: 'p3', from: 'working', to: 'done' }, t + 3_000)
    expect(throttled).toMatchObject({
      allow: false,
      urgent: false,
      reason: 'rate_limited_coalesced',
      coalescedCount: 1
    })

    // Urgent blocking approval punches straight through even while non-urgent bucket is full!
    const urgentApproval = gate.evaluate(
      {
        paneId: 'p3',
        from: 'working',
        to: 'blocked',
        blockedKind: 'permission',
        approvalId: 'apr-42',
        summary: 'Approve git push --force?'
      },
      t + 3_500
    )
    expect(urgentApproval).toMatchObject({
      allow: true,
      urgent: true,
      reason: 'urgent_approval_punch_through',
      coalescedCount: 1
    })

    // Exact duplicate approvalId is suppressed.
    expect(
      gate.evaluate(
        {
          paneId: 'p3',
          from: 'working',
          to: 'blocked',
          blockedKind: 'permission',
          approvalId: 'apr-42'
        },
        t + 4_000
      )
    ).toMatchObject({ allow: false, reason: 'duplicate_approval_suppressed' })

    // Explicit urgent: true punches through even during pane cooldown.
    expect(
      gate.evaluate(
        {
          paneId: 'p1',
          from: 'idle',
          to: 'blocked',
          blockedKind: 'approval',
          urgent: true,
          approvalId: 'apr-99'
        },
        t + PHONE_ALERT_DONE_COOLDOWN_MS / 2
      )
    ).toMatchObject({ allow: true, urgent: true, reason: 'urgent_approval_punch_through' })
  })

  it('wires ExternalCliLifecycleBridge into AgentHookServer and PhoneAlertGate into TerminalAgentPhonePush live', () => {
    const server = new AgentHookServer()
    try {
      // /goal and Company Mode structured tasks are protected from hibernation on pane sleep, while normal idle CLI hibernates with 60s carry on wake.
      const goalProtected = server.externalCliLifecycle.notePaneSleep(
        {
          paneKey: 'pane-goal',
          tabId: 'tab-1',
          worktreeId: 'wt-1',
          connectionId: null,
          receivedAt: 1_000,
          stateStartedAt: 1_000,
          providerSession: { id: 'prov-goal' },
          payload: { agentType: 'claude', state: 'idle', prompt: '/goal ship release' }
        } as never,
        5_000_000
      )
      expect(goalProtected.hibernated).toBeNull()
      expect(goalProtected.protectedReason).toBe('active_goal')

      const normalSleep = server.externalCliLifecycle.notePaneSleep(
        {
          paneKey: 'pane-idle',
          tabId: 'tab-2',
          worktreeId: 'wt-1',
          connectionId: null,
          receivedAt: 1_000,
          stateStartedAt: 1_000,
          providerSession: { id: 'prov-idle' },
          payload: { agentType: 'codex', state: 'idle' }
        } as never,
        5_000_000
      )
      expect(normalSleep.hibernated?.providerSessionId).toBe('prov-idle')
      expect(server.externalCliLifecycle.hibernation.isHibernated('pane-idle')).toBe(true)

      const woke = server.externalCliLifecycle.notePaneSpawnWake('pane-idle', 5_000_500)
      expect(woke?.providerSessionId).toBe('prov-idle')
      const carried = server.externalCliLifecycle.resolveDisplayState(
        'pane-idle',
        { agentType: null, state: 'idle', terminalTitle: 'pwsh.exe' },
        5_010_000
      )
      expect(carried.carried).toBe(true)
      expect(carried.providerSessionId).toBe('prov-idle')

      // Shell-return reconciliation via AgentHookServer detects Codex disconnect banner.
      const exitCheck = server.reconcileExternalCliShellExit('pane-idle', {
        currentState: 'working',
        foregroundProcess: 'pwsh.exe',
        screen: 'Disconnected from this task.\nTo reconnect, run: codex resume 019c9999\nPS C:\\repo>'
      })
      expect(exitCheck.returnedToShell).toBe(true)
      expect(exitCheck.crashed).toBe(true)
      expect(exitCheck.resumeCommand).toBe('codex resume 019c9999')
    } finally {
      server.stop()
    }

    // Live TerminalAgentPhonePush gates non-urgent done churn via PhoneAlertGate while allowing urgent blocking approvals to punch through.
    let now = 500_000
    const dispatched: MobileNotificationDispatchEvent[] = []
    let currentRow: Record<string, unknown> = {
      paneKey: 'pane-push-1',
      tabId: 'tab-push',
      worktreeId: 'wt-push',
      connectionId: null,
      receivedAt: now,
      stateStartedAt: now,
      state: 'done',
      agentType: 'claude'
    }
    const push = new TerminalAgentPhonePush({
      hasWindow: () => false,
      readNotificationSettings: () => undefined,
      readWorkspaceLabels: () => ({ repoLabel: 'pelago', worktreeLabel: 'main' }),
      isWorkspaceMuted: () => false,
      readOrchestration: () => undefined,
      readTerminalTitle: () => null,
      readHookRow: () => currentRow as never,
      dispatch: (ev) => dispatched.push(ev),
      onClientEvent: () => () => {},
      setTimer: (run) => {
        run()
        return { cancel: () => {} }
      },
      now: () => now
    })
    const ws = { worktreeId: 'wt-push', sshHostId: null }
    push.observe({ kind: 'moved', paneKey: 'pane-push-1', workspace: ws, from: 'rest', to: 'working', at: now, transition: 'prompt-submitted' })
    push.observe({ kind: 'moved', paneKey: 'pane-push-1', workspace: ws, from: 'working', to: 'rest', at: now + 100, transition: 'turn-finished' })
    expect(dispatched).toHaveLength(1)

    // Second done within 60s cooldown is coalesced by PhoneAlertGate.
    now += 10_000
    currentRow = { ...currentRow, receivedAt: now, stateStartedAt: now, state: 'done' }
    push.observe({ kind: 'moved', paneKey: 'pane-push-1', workspace: ws, from: 'rest', to: 'working', at: now, transition: 'prompt-submitted' })
    push.observe({ kind: 'moved', paneKey: 'pane-push-1', workspace: ws, from: 'working', to: 'rest', at: now + 100, transition: 'turn-finished' })
    expect(dispatched).toHaveLength(1)

    // Urgent blocking approval punches straight through cooldown immediately!
    now += 5_000
    currentRow = { ...currentRow, receivedAt: now, stateStartedAt: now, state: 'waiting', toolName: 'Bash' }
    push.observe({ kind: 'moved', paneKey: 'pane-push-1', workspace: ws, from: 'working', to: 'needs-you', at: now, transition: 'needs-input' })
    expect(dispatched).toHaveLength(2)
    expect(dispatched[1]?.agentState).toBe('waiting')
  })

  it('invokes live reconcileExternalCliShellExit on PTY/hook exit and resolveDisplayState 60s anti-flash carry on status/title projection', async () => {
    const server = new AgentHookServer()
    try {
      const paneKey = 'tab-live:11111111-1111-4111-8111-111111111111'
      const resolveSpy = vi.spyOn(server.externalCliLifecycle, 'resolveDisplayState')
      const shellExitSpy = vi.spyOn(server, 'reconcileExternalCliShellExit')

      // 1. Sleep and wake pane to activate 60s anti-flash carry with a meaningful title and session identity.
      const sleepAt = Date.now()
      server.externalCliLifecycle.notePaneSleep(
        {
          paneKey,
          tabId: 'tab-live',
          worktreeId: 'wt-live',
          connectionId: null,
          receivedAt: sleepAt - 30 * 60_000,
          stateStartedAt: sleepAt - 30 * 60_000,
          providerSession: { id: 'prov-carry-42' },
          payload: { agentType: 'codex', state: 'idle' }
        } as never,
        sleepAt,
        { terminalTitle: 'Refactor auth guard' }
      )
      server.externalCliLifecycle.notePaneSpawnWake(paneKey, sleepAt + 100)

      // Seed a transient live row with a generic shell title ("pwsh.exe") and unknown agentType during the 60s carry window.
      const transientRow = {
        paneKey,
        tabId: 'tab-live',
        worktreeId: 'wt-live',
        connectionId: null,
        receivedAt: sleepAt + 500,
        stateStartedAt: sleepAt + 500,
        payload: { agentType: 'unknown' as const, state: 'working' as const, prompt: 'pwsh.exe' }
      }
      admitLegacyAgentStatus(
        server._getStateForTests(),
        'main-status-cleanup',
        transientRow,
        AGENT_STATUS_2A_CURRENT_PRODUCER_MODE
      )

      // Live getStatusSnapshot() and getStatusSnapshotForPane() consult externalCliLifecycle.resolveDisplayState!
      const snapRow = server.getStatusSnapshot().find((r) => r.paneKey === paneKey)
      const paneRow = server.getStatusSnapshotForPane(paneKey)[0]
      expect(resolveSpy).toHaveBeenCalled()
      expect(snapRow?.agentType).toBe('codex')
      expect(snapRow?.providerSession?.id).toBe('prov-carry-42')
      expect(snapRow?.prompt).toBe('Refactor auth guard')
      expect(paneRow?.prompt).toBe('Refactor auth guard')

      // Live emitEnrichedStatus() (main window + title subscribers) also projects through externalCliLifecycle.resolveDisplayState!
      const recordedTitles: { prompt?: string; agentType?: string; providerSessionId?: string }[] = []
      const unsub = server.subscribeEnrichedStatus((row) =>
        recordedTitles.push({
          prompt: row.payload.prompt,
          agentType: row.payload.agentType,
          providerSessionId: row.providerSession?.id
        })
      )
      ;(server as unknown as { emitEnrichedStatus: (row: unknown) => void }).emitEnrichedStatus({
        paneKey,
        tabId: 'tab-live',
        worktreeId: 'wt-live',
        connectionId: null,
        receivedAt: sleepAt + 600,
        stateStartedAt: sleepAt + 600,
        payload: { agentType: 'unknown', state: 'working', prompt: 'pwsh.exe' }
      })
      unsub()
      expect(recordedTitles.at(-1)).toEqual({
        prompt: 'Refactor auth guard',
        agentType: 'codex',
        providerSessionId: 'prov-carry-42'
      })

      // 2. Live reconcilePaneProcessExit() invokes server.reconcileExternalCliShellExit when host confirms shell exit!
      server.setTerminalPaneLifecycle({
        confirmProcessExit: async () => true,
        ownsProcess: () => false,
        isStopping: () => false,
        isReversibleStop: () => false,
        isPlaced: () => true
      })
      await server.reconcilePaneProcessExit(paneKey)
      expect(shellExitSpy).toHaveBeenCalledWith(
        paneKey,
        expect.objectContaining({ foregroundProcess: 'sh' })
      )

      // 3. Live agentHookRuntimeDeps.reconcileAgentStatusForEndedProcess invokes server.reconcileExternalCliShellExit on PTY exit!
      shellExitSpy.mockClear()
      const runtimeDeps = agentHookRuntimeDeps(
        server,
        { read: () => ({}) as never },
        () => ({}) as never
      )
      runtimeDeps.reconcileAgentStatusForEndedProcess([paneKey], undefined)
      expect(shellExitSpy).toHaveBeenCalledWith(paneKey, expect.objectContaining({ exitCode: 0 }))
    } finally {
      server.stop()
    }
  })
})
