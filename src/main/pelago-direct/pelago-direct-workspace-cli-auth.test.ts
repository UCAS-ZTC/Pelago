// Regression tests verifying Pelago Direct `run_shell` cliAuthMode fail-closed gating:
// - Ordinary verified workspace chats (`isWorkspaceCliAuthEligible: true`, non-bot, non-worker,
//   non-group, non-persona, non-readonly) select `cliAuthMode: 'workspace'` (which seals to
//   an isolated `kind: 'workspace'` bot-cli dir, NEVER host userData).
// - Missing/false `isWorkspaceCliAuthEligible` or any employee/worker/group/persona/readonly/
//   botToolsToken marker fails closed to `cliAuthMode: 'bot'`.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { executeDirectSandboxedTool, type DirectToolRunContext } from './pelago-direct-tool-runner'
import {
  registerSessionWorkspaceBridge,
  unregisterSessionWorkspaceBridge,
  type DirectBridgeRunCommandArgs,
  type DirectWorkspaceBridge
} from './workspace-bridge/direct-workspace-bridge'

const registeredSessions: string[] = []

function registerSpyBridge(sessionId: string) {
  const runCommand = vi.fn(async (_args: DirectBridgeRunCommandArgs) => ({
    combinedText: 'ok',
    isError: false,
    exitCode: 0
  }))
  const bridge = {
    kind: 'local',
    rootPath: '/repo/project',
    runCommand
  } as unknown as DirectWorkspaceBridge
  registerSessionWorkspaceBridge(sessionId, bridge)
  registeredSessions.push(sessionId)
  return runCommand
}

afterEach(() => {
  while (registeredSessions.length > 0) {
    unregisterSessionWorkspaceBridge(registeredSessions.pop()!)
  }
})

describe('Pelago Direct run_shell least-privilege cliAuthMode gating', () => {
  it('selects cliAuthMode:workspace ONLY for positively verified ordinary workspace chats and fails closed to bot otherwise', async () => {
    const baseCtx: Omit<DirectToolRunContext, 'sessionId'> = {
      launchDirectory: '/repo/project',
      isWorkspaceCliAuthEligible: true,
      isBotHomeSession: false,
      hasBoundPersona: false,
      isStructuredWorkerSession: false,
      readOnlyMode: null
    }

    const okRun = registerSpyBridge('direct-ws-1')
    const okOut = await executeDirectSandboxedTool(
      'run_shell',
      { command: 'git status' },
      { ...baseCtx, sessionId: 'direct-ws-1' }
    )
    expect(okOut.isError).toBe(false)
    expect(okRun).toHaveBeenCalledTimes(1)
    expect(okRun.mock.calls[0]?.[0].cliAuthMode).toBe('workspace')

    const deniedCases: { name: string; ctx: DirectToolRunContext }[] = [
      {
        name: 'eligibility omitted (fail-closed)',
        ctx: { ...baseCtx, sessionId: 'direct-omit-elig', isWorkspaceCliAuthEligible: undefined }
      },
      {
        name: 'eligibility false (e.g., recorded post-restart worker or pipeline)',
        ctx: { ...baseCtx, sessionId: 'direct-false-elig', isWorkspaceCliAuthEligible: false }
      },
      {
        name: 'bot home session',
        ctx: { ...baseCtx, sessionId: 'direct-bot-home', isBotHomeSession: true }
      },
      {
        name: 'employee botId present',
        ctx: { ...baseCtx, sessionId: 'direct-bot-id', botId: 'bot-a' }
      },
      {
        name: 'initialBotId present',
        ctx: { ...baseCtx, sessionId: 'direct-init-bot', initialBotId: 'bot-a' }
      },
      {
        name: 'bound employee persona',
        ctx: { ...baseCtx, sessionId: 'direct-persona', hasBoundPersona: true }
      },
      {
        name: 'structured coding worker',
        ctx: { ...baseCtx, sessionId: 'direct-worker', isStructuredWorkerSession: true }
      },
      {
        name: 'read-only look-around session',
        ctx: { ...baseCtx, sessionId: 'direct-look', readOnlyMode: 'look-around' }
      },
      {
        name: 'bot tools token present',
        ctx: { ...baseCtx, sessionId: 'direct-tok', botToolsToken: ['bot', 'tok', '1'].join('-') }
      },
      {
        name: 'bot group member session',
        ctx: { ...baseCtx, sessionId: 'bot-group-member-grp-1-bot-a' }
      }
    ]

    for (const c of deniedCases) {
      const spy = registerSpyBridge(c.ctx.sessionId)
      const res = await executeDirectSandboxedTool('run_shell', { command: 'git status' }, c.ctx)
      expect(res.isError, c.name).toBe(false)
      expect(spy, c.name).toHaveBeenCalledTimes(1)
      expect(spy.mock.calls[0]?.[0].cliAuthMode, c.name).toBe('bot')
    }
  })
})
