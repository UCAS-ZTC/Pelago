// Unit tests for W0-04: Update-quit recovery snapshot, manual-cancel distinction, window-all-closed recovery guard, and packaged devTools gate.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  _resetActivePelagoPipelineRunsForTests,
  registerActivePelagoPipelineRun
} from '../../bots/pelago-pipelines/pelago-pipeline-active-registry'
import {
  _resetActivePelagoDirectTurnsForTests,
  isPelagoDirectTurnInterruptedByUpdate,
  markPelagoDirectTurnManuallyAborted,
  registerActivePelagoDirectTurn
} from '../../pelago-direct/pelago-direct-active-turns-registry'
import { PelagoDirectSession } from '../../pelago-direct/pelago-direct-session-state'
import {
  captureAndPersistUpdateQuitRecoverySnapshot,
  findUpdateInterruptedPipelineRun,
  pruneUpdateQuitRecoverySnapshot,
  readUpdateQuitRecoverySnapshot,
  UPDATE_QUIT_RECOVERY_TTL_MS
} from '../../runtime/recovery/update-quit-recovery-snapshot'
import { isWindowDevToolsEnabled } from '../../window/security/window-devtools-policy'
import { mainProcessState, runWithMainWindowRecovery } from '../main-process-state'
import { createWebContentsTimedFlag } from '../main-window/web-contents-timed-flag'
import { installWindowAllClosedHandler } from './window-all-closed-quit-handler'
import { shouldQuitWhenAllWindowsClosed } from './window-all-closed-quit-policy'

const mockElectronApp = vi.hoisted(() => {
  const listeners = new Map<string, (() => void)[]>()
  return {
    listeners,
    on: vi.fn((event: string, cb: () => void) => {
      const list = listeners.get(event) ?? []
      list.push(cb)
      listeners.set(event, list)
    }),
    quit: vi.fn(),
    getVersion: () => '0.1.32'
  }
})

vi.mock('electron', () => ({
  app: mockElectronApp
}))

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-w0-04-'))
  tempDirs.push(dir)
  return dir
}

describe('W0-04: Update-quit recovery snapshot & manual abort distinction', () => {
  beforeEach(() => {
    _resetActivePelagoDirectTurnsForTests()
    _resetActivePelagoPipelineRunsForTests()
  })

  afterEach(() => {
    _resetActivePelagoDirectTurnsForTests()
    _resetActivePelagoPipelineRunsForTests()
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true })
    }
  })

  it('atomically persists active Direct + Pipeline sessions with interruptedByUpdate=true and excludes manual user cancels', async () => {
    const dataDir = makeTempDir()
    const startedAt = 1_700_000_000_000
    const interruptedAt = startedAt + 3 * 60 * 60 * 1000 // 3 hours after start (Alma PM-467 check)

    const releaseRunningDirect = registerActivePelagoDirectTurn({
      sessionId: 'sess-direct-running',
      turnId: 'turn-running',
      workspaceId: 'ws-alpha',
      title: 'Refactor auth module',
      promptText: 'Refactor the auth module cleanly\nwith unit tests',
      botId: 'bot-1',
      startedAt
    })
    const releaseCancelledDirect = registerActivePelagoDirectTurn({
      sessionId: 'sess-direct-cancelled',
      turnId: 'turn-cancelled',
      workspaceId: 'ws-alpha',
      title: 'Aborted chat',
      promptText: 'Stop me manually',
      botId: null,
      startedAt
    })
    markPelagoDirectTurnManuallyAborted('sess-direct-cancelled', 'turn-cancelled')

    const releasePipeline = registerActivePelagoPipelineRun({
      runId: 'prun-update-1',
      pipelineId: 'pipe-qa',
      pipelineName: 'Release QA Pipeline',
      worktreeId: 'ws-alpha',
      startedAt
    })

    try {
      const saved = await captureAndPersistUpdateQuitRecoverySnapshot({
        dataDir,
        appVersion: '0.1.33',
        now: () => interruptedAt
      })
      expect(saved).not.toBeNull()
      expect(saved?.interruptedByUpdate).toBe(true)
      expect(saved?.interruptedAt).toBe(interruptedAt)
      expect(saved?.directSessions).toHaveLength(1)
      expect(saved?.directSessions[0]).toMatchObject({
        sessionId: 'sess-direct-running',
        turnId: 'turn-running',
        workspaceId: 'ws-alpha',
        title: 'Refactor auth module',
        promptPreview: 'Refactor the auth module cleanly',
        interruptedByUpdate: true,
        interruptedAt
      })
      expect(saved?.pipelineRuns).toHaveLength(1)
      expect(saved?.pipelineRuns[0]).toMatchObject({
        runId: 'prun-update-1',
        pipelineId: 'pipe-qa',
        pipelineName: 'Release QA Pipeline',
        interruptedByUpdate: true,
        interruptedAt
      })

      // Running Direct turn is flagged interruptedByUpdate; manually aborted turn is NOT.
      expect(isPelagoDirectTurnInterruptedByUpdate('sess-direct-running', 'turn-running')).toBe(true)
      expect(isPelagoDirectTurnInterruptedByUpdate('sess-direct-cancelled', 'turn-cancelled')).toBe(
        false
      )

      // Read back 1 hour after quit (4 hours after start) -> still valid because TTL anchors on interruptedAt!
      const loaded = await readUpdateQuitRecoverySnapshot({
        dataDir,
        now: () => interruptedAt + 60 * 60 * 1000
      })
      expect(loaded?.directSessions.map((s) => s.sessionId)).toEqual(['sess-direct-running'])
      expect(loaded?.pipelineRuns.map((r) => r.runId)).toEqual(['prun-update-1'])

      const foundPipe = await findUpdateInterruptedPipelineRun('prun-update-1', {
        dataDir,
        now: () => interruptedAt + 1_000
      })
      expect(foundPipe?.interruptedByUpdate).toBe(true)

      // Prune resumed Direct session -> Pipeline run remains.
      const afterDirect = await pruneUpdateQuitRecoverySnapshot(
        { sessionIds: ['sess-direct-running'] },
        { dataDir, now: () => interruptedAt + 2_000 }
      )
      expect(afterDirect?.directSessions).toHaveLength(0)
      expect(afterDirect?.pipelineRuns).toHaveLength(1)

      // Prune remaining Pipeline run -> snapshot deleted cleanly.
      const afterAll = await pruneUpdateQuitRecoverySnapshot(
        { runIds: ['prun-update-1'] },
        { dataDir, now: () => interruptedAt + 3_000 }
      )
      expect(afterAll).toBeNull()
      expect(await readUpdateQuitRecoverySnapshot({ dataDir })).toBeNull()
    } finally {
      releaseRunningDirect()
      releaseCancelledDirect()
      releasePipeline()
    }
  })

  it('expires snapshots strictly relative to interruptedAt TTL', async () => {
    const dataDir = makeTempDir()
    const interruptedAt = 1_700_000_000_000
    const release = registerActivePelagoPipelineRun({
      runId: 'prun-exp',
      pipelineId: 'pipe-exp',
      pipelineName: 'Expiring Run',
      worktreeId: null,
      startedAt: interruptedAt - 10_000
    })
    try {
      await captureAndPersistUpdateQuitRecoverySnapshot({ dataDir, now: () => interruptedAt })
      const expired = await readUpdateQuitRecoverySnapshot({
        dataDir,
        now: () => interruptedAt + UPDATE_QUIT_RECOVERY_TTL_MS + 1
      })
      expect(expired).toBeNull()
    } finally {
      release()
    }
  })

  it('distinguishes manual user-cancelled abort from update-quit abort on PelagoDirectSession', async () => {
    const makeSession = (sessionId: string) =>
      new PelagoDirectSession({
        sessionId,
        fence: 1,
        spawnToken: 'sp-1',
        generation: 'gen-1',
        launchDirectory: process.cwd(),
        sink: {
          appendItem: vi.fn(),
          bindLiveText: vi.fn(),
          publishLiveText: vi.fn(),
          setContextUsage: vi.fn(),
          publish: vi.fn()
        } as never,
        reads: vi.fn() as never,
        readRecord: () => null,
        readBot: () => null,
        readOnlyMode: null,
        standingInstructions: null,
        initialOptions: {},
        onLifecycle: vi.fn()
      })

    // Manual interrupt -> aborts with 'user-cancelled' and marks turn manually aborted.
    const manualSession = makeSession('sess-manual-abort')
    const manualCtrl = new AbortController()
    const releaseManual = registerActivePelagoDirectTurn({
      sessionId: 'sess-manual-abort',
      turnId: 'turn-m1',
      workspaceId: null,
      startedAt: Date.now()
    })
    manualSession.activeTurn = {
      turnId: 'turn-m1',
      controller: manualCtrl,
      done: Promise.resolve(),
      releaseRegistry: releaseManual
    }
    const res = manualSession.interruptActiveTurn('turn-m1')
    expect(res).toEqual({ cancelled: true, turnId: 'turn-m1' })
    expect(manualCtrl.signal.aborted).toBe(true)
    expect(manualCtrl.signal.reason).toBe('user-cancelled')
    releaseManual()

    // Update-quit close -> aborts with 'update-quit' (distinct from manual 'user-cancelled').
    const dataDir = makeTempDir()
    const updateSession = makeSession('sess-update-abort')
    const updateCtrl = new AbortController()
    const releaseUpdate = registerActivePelagoDirectTurn({
      sessionId: 'sess-update-abort',
      turnId: 'turn-u1',
      workspaceId: null,
      startedAt: Date.now()
    })
    updateSession.activeTurn = {
      turnId: 'turn-u1',
      controller: updateCtrl,
      done: Promise.resolve(),
      releaseRegistry: releaseUpdate
    }
    await captureAndPersistUpdateQuitRecoverySnapshot({ dataDir })
    await updateSession.close(true)
    expect(updateCtrl.signal.aborted).toBe(true)
    expect(updateCtrl.signal.reason).toBe('update-quit')
  })
})

describe('W0-04: window-all-closed recovery guard & packaged devTools gate', () => {
  it('prevents app quit on Windows/Linux when isRecoveringMainWindow is true unless already quitting', () => {
    expect(
      shouldQuitWhenAllWindowsClosed({
        platform: 'win32',
        isQuitting: false,
        isServeMode: false,
        hasOpenedMainWindow: true,
        isRecoveringMainWindow: true
      })
    ).toBe(false)

    expect(
      shouldQuitWhenAllWindowsClosed({
        platform: 'linux',
        isQuitting: false,
        isServeMode: false,
        hasOpenedMainWindow: true,
        isRecoveringMainWindow: true
      })
    ).toBe(false)

    expect(
      shouldQuitWhenAllWindowsClosed({
        platform: 'win32',
        isQuitting: false,
        isServeMode: false,
        hasOpenedMainWindow: true,
        isRecoveringMainWindow: false
      })
    ).toBe(true)

    expect(
      shouldQuitWhenAllWindowsClosed({
        platform: 'win32',
        isQuitting: true,
        isServeMode: false,
        hasOpenedMainWindow: true,
        isRecoveringMainWindow: true
      })
    ).toBe(true)

    const timed = createWebContentsTimedFlag(500)
    expect(timed.isActive()).toBe(false)
    timed.mark(42, 5_000)
    expect(timed.isActive()).toBe(true)
    timed.clear(42)
    expect(timed.isActive()).toBe(false)
  })

  it('allows normal user X close within 10s of recoveryReloadInFlight and only blocks quit during runWithMainWindowRecovery', async () => {
    const prevPlatform = Object.getOwnPropertyDescriptor(process, 'platform')
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    mockElectronApp.listeners.clear()
    mockElectronApp.on.mockClear()
    mockElectronApp.quit.mockClear()

    mainProcessState.isQuitting = false
    mainProcessState.isServeMode = false
    mainProcessState.hasOpenedMainWindow = true
    mainProcessState.isRecoveringMainWindow = false
    mainProcessState.recoveryReloadInFlight.clear()

    try {
      installWindowAllClosedHandler()
      const handlers = mockElectronApp.listeners.get('window-all-closed') ?? []
      expect(handlers).toHaveLength(1)
      const fireWindowAllClosed = handlers[0]!

      // 1. In-place recovery reload is active (10s TTL), user clicks X (isQuitting === false) -> MUST quit!
      mainProcessState.recoveryReloadInFlight.mark(77, 10_000)
      expect(mainProcessState.recoveryReloadInFlight.isActive()).toBe(true)
      fireWindowAllClosed()
      expect(mockElectronApp.quit).toHaveBeenCalledTimes(1)

      // 2. Genuine destroy+recreate recovery via runWithMainWindowRecovery -> MUST NOT quit mid-recovery!
      mockElectronApp.quit.mockClear()
      await runWithMainWindowRecovery(async () => {
        expect(mainProcessState.isRecoveringMainWindow).toBe(true)
        fireWindowAllClosed()
        expect(mockElectronApp.quit).not.toHaveBeenCalled()
        // Nested recovery preserves true until outer completes.
        await runWithMainWindowRecovery(() => {
          expect(mainProcessState.isRecoveringMainWindow).toBe(true)
        })
        expect(mainProcessState.isRecoveringMainWindow).toBe(true)
      })
      expect(mainProcessState.isRecoveringMainWindow).toBe(false)

      // 3. Even if destroy+recreate throws, isRecoveringMainWindow resets cleanly to false so user X close works.
      await expect(
        runWithMainWindowRecovery(async () => {
          expect(mainProcessState.isRecoveringMainWindow).toBe(true)
          throw new Error('window recreate failed')
        })
      ).rejects.toThrow('window recreate failed')
      expect(mainProcessState.isRecoveringMainWindow).toBe(false)
      fireWindowAllClosed()
      expect(mockElectronApp.quit).toHaveBeenCalledTimes(1)
    } finally {
      mainProcessState.recoveryReloadInFlight.clear()
      mainProcessState.isRecoveringMainWindow = false
      if (prevPlatform) {
        Object.defineProperty(process, 'platform', prevPlatform)
      }
    }
  })

  it('disables devTools in packaged builds unless explicitly opted in via PELAGO_ALLOW_DEVTOOLS=1', () => {
    expect(isWindowDevToolsEnabled({ isPackaged: false, env: {} })).toBe(true)
    expect(isWindowDevToolsEnabled({ isPackaged: true, env: {} })).toBe(false)
    expect(isWindowDevToolsEnabled({ isPackaged: true, env: { PELAGO_ALLOW_DEVTOOLS: '0' } })).toBe(
      false
    )
    expect(isWindowDevToolsEnabled({ isPackaged: true, env: { PELAGO_ALLOW_DEVTOOLS: '1' } })).toBe(
      true
    )
    expect(isWindowDevToolsEnabled({ isPackaged: true, env: { PELAGO_DEVTOOLS: '1' } })).toBe(true)
  })
})
