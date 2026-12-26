// Unit tests for W0-04 startup recovery RPCs & W0-05 revokeToolPermissions RPC.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  _resetActivePelagoPipelineRunsForTests,
  registerActivePelagoPipelineRun
} from '../../../../../bots/pelago-pipelines/pelago-pipeline-active-registry'
import { setStructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  _resetActivePelagoDirectTurnsForTests,
  registerActivePelagoDirectTurn
} from '../../../../../pelago-direct/pelago-direct-active-turns-registry'
import { captureAndPersistUpdateQuitRecoverySnapshot } from '../../../../recovery/update-quit-recovery-snapshot'
import type * as ProfileStoragePaths from '../../../../../orca-profiles/profile-storage-paths'
import { STRUCTURED_AGENT_SESSION_REVOKE_PERMISSIONS_METHODS } from './structured-agent-session-revoke-permissions'
import { STRUCTURED_AGENT_SESSION_UPDATE_RECOVERY_METHODS } from './structured-agent-session-update-recovery'

vi.mock('../../../../../orca-profiles/profile-storage-paths', async (importOriginal) => {
  const original = await importOriginal<typeof ProfileStoragePaths>()
  return {
    ...original,
    getProfileUserDataPath: () => activeTestDataDir
  }
})

let activeTestDataDir = ''
const tempDirs: string[] = []

type RpcMethodLike = {
  name: string
  handler: (params: never, ctx: never) => Promise<unknown>
}

function findMethod(methods: readonly RpcMethodLike[], name: string): RpcMethodLike {
  const found = methods.find((m) => m.name === name)
  if (!found) {
    throw new Error(`Method not found: ${name}`)
  }
  return found
}

describe('W0-04 & W0-05 structured session RPCs', () => {
  beforeEach(() => {
    activeTestDataDir = mkdtempSync(join(tmpdir(), 'pelago-w0-rpc-'))
    tempDirs.push(activeTestDataDir)
    _resetActivePelagoDirectTurnsForTests()
    _resetActivePelagoPipelineRunsForTests()
    setStructuredAgentSessionHost(null)
  })

  afterEach(() => {
    _resetActivePelagoDirectTurnsForTests()
    _resetActivePelagoPipelineRunsForTests()
    setStructuredAgentSessionHost(null)
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true })
    }
  })

  it('agentSession.revokeToolPermissions invokes adapter.revokeSessionPermissions for Direct and ACP sessions', async () => {
    const directRevoke = vi.fn(() => ({ revokedCount: 3 }))
    const acpRevoke = vi.fn(() => ({ revokedCount: 2 }))
    const records = new Map<string, { provider: string }>([
      ['sess-direct-1234', { provider: 'pelago-direct' }],
      ['sess-acp-1234567', { provider: 'opencode' }],
      ['sess-claude-1234', { provider: 'claude' }]
    ])
    setStructuredAgentSessionHost({
      sessionAgent: (id: string) => records.get(id)?.provider ?? null,
      deps: {
        store: {
          getRecord: (id: string) => records.get(id) ?? null
        },
        agents: {
          registration: (provider: string) => {
            if (provider === 'pelago-direct') {
              return { adapter: { revokeSessionPermissions: directRevoke } }
            }
            if (provider === 'opencode') {
              return { adapter: { revokeSessionPermissions: acpRevoke } }
            }
            return { adapter: {} }
          }
        }
      }
    } as never)

    const method = findMethod(
      STRUCTURED_AGENT_SESSION_REVOKE_PERMISSIONS_METHODS,
      'agentSession.revokeToolPermissions'
    )
    const fakeCtx = { runtime: {} }

    const rDirect = await method.handler({ sessionId: 'sess-direct-1234' } as never, fakeCtx as never)
    expect(rDirect).toEqual({
      ok: true,
      sessionId: 'sess-direct-1234',
      revokedCount: 3,
      supported: true
    })
    expect(directRevoke).toHaveBeenCalledWith('sess-direct-1234')

    const rAcp = await method.handler({ sessionId: 'sess-acp-1234567' } as never, fakeCtx as never)
    expect(rAcp).toEqual({
      ok: true,
      sessionId: 'sess-acp-1234567',
      revokedCount: 2,
      supported: true
    })
    expect(acpRevoke).toHaveBeenCalledWith('sess-acp-1234567')

    const rClaude = await method.handler({ sessionId: 'sess-claude-1234' } as never, fakeCtx as never)
    expect(rClaude).toEqual({
      ok: true,
      sessionId: 'sess-claude-1234',
      revokedCount: 0,
      supported: false
    })
  })

  it('updateRecoverySnapshot, updateRecoveryResume, and updateRecoveryDismiss manage Direct + Pipeline recovery cleanly', async () => {
    const releaseDirect = registerActivePelagoDirectTurn({
      sessionId: 'sess-upd-123456',
      turnId: 'turn-upd-1',
      workspaceId: 'ws-1',
      title: 'Fix flaky tests',
      promptText: 'Fix all flaky tests',
      startedAt: Date.now() - 60_000
    })
    const releasePipe = registerActivePelagoPipelineRun({
      runId: 'prun-upd-1',
      pipelineId: 'pipe-1',
      pipelineName: 'Release Check',
      worktreeId: 'ws-1',
      startedAt: Date.now() - 60_000
    })
    await captureAndPersistUpdateQuitRecoverySnapshot({ dataDir: activeTestDataDir })
    releaseDirect()
    releasePipe()

    const sendMock = vi.fn(async () => ({ ok: true as const, value: {} }))
    const continueAfterRestartMock = vi.fn(async () => ({ continued: [], resumed: [] }))
    const recoverRunsMock = vi.fn(async () => 1)
    const resumeRunMock = vi.fn(async (runId: string) => ({ runId, status: 'working' }))

    setStructuredAgentSessionHost({
      knownAgentIds: () => ['pelago-direct'],
      restartResume: { continueAfterRestart: continueAfterRestartMock },
      send: sendMock,
      deps: {
        store: {
          getConversation: (id: string) =>
            id === 'sess-upd-123456' ? { currentFence: 4 } : null
        }
      }
    } as never)

    const ctx = {
      callerKey: 'desktop-owner',
      runtime: {
        ensureStructuredAgentSessionHost: vi.fn(),
        pelagoPipelines: {
          engine: {
            recoverInterruptedRuns: recoverRunsMock,
            resumeRun: resumeRunMock
          }
        }
      }
    }

    const getMethod = findMethod(
      STRUCTURED_AGENT_SESSION_UPDATE_RECOVERY_METHODS,
      'agentSession.updateRecoverySnapshot'
    )
    const resumeMethod = findMethod(
      STRUCTURED_AGENT_SESSION_UPDATE_RECOVERY_METHODS,
      'agentSession.updateRecoveryResume'
    )
    const dismissMethod = findMethod(
      STRUCTURED_AGENT_SESSION_UPDATE_RECOVERY_METHODS,
      'agentSession.updateRecoveryDismiss'
    )

    const initial = (await getMethod.handler({} as never, ctx as never)) as {
      snapshot: { interruptedByUpdate: boolean; directSessions: unknown[]; pipelineRuns: unknown[] } | null
    }
    expect(initial.snapshot?.interruptedByUpdate).toBe(true)
    expect(initial.snapshot?.directSessions).toHaveLength(1)
    expect(initial.snapshot?.pipelineRuns).toHaveLength(1)

    // Resume all interrupted sessions & pipelines in one click:
    const resumed = (await resumeMethod.handler({} as never, ctx as never)) as {
      directResults: unknown[]
      pipelineResults: unknown[]
      snapshot: unknown
    }
    expect(resumed.directResults).toEqual([{ sessionId: 'sess-upd-123456', resumed: true }])
    expect(resumed.pipelineResults).toEqual([{ runId: 'prun-upd-1', resumed: true }])
    expect(resumed.snapshot).toBeNull()
    expect(sendMock).toHaveBeenCalledTimes(1)
    expect(recoverRunsMock).toHaveBeenCalledTimes(1)
    expect(resumeRunMock).toHaveBeenCalledWith('prun-upd-1', 'Resumed after Pelago update')

    // Re-seed and test dismiss:
    const r2 = registerActivePelagoPipelineRun({
      runId: 'prun-upd-2',
      pipelineId: 'pipe-2',
      pipelineName: 'Nightly',
      worktreeId: null,
      startedAt: Date.now()
    })
    await captureAndPersistUpdateQuitRecoverySnapshot({ dataDir: activeTestDataDir })
    r2()
    const beforeDismiss = (await getMethod.handler({} as never, ctx as never)) as {
      snapshot: { pipelineRuns: unknown[] } | null
    }
    expect(beforeDismiss.snapshot?.pipelineRuns).toHaveLength(1)
    const dismissed = await dismissMethod.handler({} as never, ctx as never)
    expect(dismissed).toEqual({ ok: true, snapshot: null })
    const afterDismiss = (await getMethod.handler({} as never, ctx as never)) as {
      snapshot: unknown
    }
    expect(afterDismiss.snapshot).toBeNull()
  })
})
