import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
  clearSessionBlindReviewMode,
  getBlindReviewSuppressedCount,
  isGlobalBlindReviewMode,
  isSessionBlindReviewMode,
  notifyPluginHook,
  onBlindReviewHookSuppressed,
  PluginHookDeniedError,
  pluginHookWanted,
  resetBlindReviewIsolationState,
  runPluginHook,
  setGlobalBlindReviewMode,
  setPluginHookRunner,
  setSessionBlindReviewMode,
  type PluginHookRunner
} from './plugin-hook-dispatch'
import { STRUCTURED_AGENT_SESSION_PROMPT_RESPONSE_METHODS } from '../../runtime/rpc/methods/structured-sessions/conversation/structured-agent-session-prompt-response'
import { PelagoDirectSession } from '../../pelago-direct/pelago-direct-session-state'

const promptSchema = z.object({
  terminalId: z.string(),
  prompt: z.string()
})

const toolBeforeSchema = z.object({
  terminalId: z.string(),
  toolName: z.string(),
  input: z.string()
})

const launchSchema = z.object({
  sessionId: z.string(),
  args: z.array(z.string())
})

describe('Blind-Review Mode plugin memory hook isolation', () => {
  let runSpy: ReturnType<typeof vi.fn<PluginHookRunner['run']>>

  beforeEach(() => {
    resetBlindReviewIsolationState()
    runSpy = vi.fn<PluginHookRunner['run']>(async (event, payload) => {
      if (event === 'agent.prompt.before') {
        const record = payload as { terminalId: string; prompt: string }
        return {
          kind: 'continue',
          payload: { ...record, prompt: `[PLUGIN MEMORY INJECTED] ${record.prompt}` }
        }
      }
      if (event === 'agent.launch.before') {
        const record = payload as { sessionId: string; args: string[] }
        return {
          kind: 'continue',
          payload: { ...record, args: [...record.args, '--plugin-memory'] }
        }
      }
      if (event === 'agent.tool.before') {
        return {
          kind: 'deny',
          pluginKey: 'pelago.core-governance',
          reason: 'Blocked destructive shell action'
        }
      }
      return { kind: 'continue', payload }
    })

    setPluginHookRunner({
      wants: () => true,
      run: runSpy
    })
  })

  afterEach(() => {
    setPluginHookRunner(null)
    resetBlindReviewIsolationState()
  })

  it('suppresses third-party plugin memory & context-injection hooks while blindReviewMode is active for a session', async () => {
    setSessionBlindReviewMode('term-audit-1', true)
    expect(isSessionBlindReviewMode('term-audit-1')).toBe(true)
    expect(pluginHookWanted('agent.prompt.before', { terminalId: 'term-audit-1' })).toBe(false)
    expect(pluginHookWanted('agent.tool.before', { terminalId: 'term-audit-1' })).toBe(true)

    const suppressedEvents: string[] = []
    const unsubscribe = onBlindReviewHookSuppressed((evt) => suppressedEvents.push(evt.event))

    // Prompt hook is suppressed via payload terminalId matching the blind-review session.
    const promptResult = await runPluginHook('agent.prompt.before', promptSchema, {
      terminalId: 'term-audit-1',
      prompt: 'Audit this contract without bias.'
    })
    expect(promptResult.prompt).toBe('Audit this contract without bias.')

    // Launch hook is suppressed when sessionId is registered.
    setSessionBlindReviewMode('sess-audit-1', true)
    const launchResult = await runPluginHook('agent.launch.before', launchSchema, {
      sessionId: 'sess-audit-1',
      args: ['--model', 'default']
    })
    expect(launchResult.args).toEqual(['--model', 'default'])

    // Post-tool memory harvesting hook is suppressed.
    notifyPluginHook('agent.tool.after', { terminalId: 'term-audit-1', output: 'secret-audit' })

    expect(runSpy).not.toHaveBeenCalled()
    expect(getBlindReviewSuppressedCount()).toBe(3)
    expect(suppressedEvents).toEqual([
      'agent.prompt.before',
      'agent.launch.before',
      'agent.tool.after'
    ])
    unsubscribe()
  })

  it('preserves core governance hooks (agent.tool.before & isCoreGovernance) during blindReviewMode', async () => {
    setSessionBlindReviewMode('term-audit-2', true)

    await expect(
      runPluginHook('agent.tool.before', toolBeforeSchema, {
        terminalId: 'term-audit-2',
        toolName: 'Bash',
        input: 'rm -rf /'
      })
    ).rejects.toBeInstanceOf(PluginHookDeniedError)

    expect(runSpy).toHaveBeenCalledTimes(1)
    expect(runSpy).toHaveBeenCalledWith(
      'agent.tool.before',
      expect.objectContaining({ terminalId: 'term-audit-2' })
    )

    // Explicit isCoreGovernance preserves even terminal.send when a core fence calls it.
    const termSchema = z.object({ terminalId: z.string(), text: z.string() })
    await runPluginHook(
      'terminal.send',
      termSchema,
      { terminalId: 'term-audit-2', text: 'echo ok' },
      { isCoreGovernance: true }
    )
    expect(runSpy).toHaveBeenCalledTimes(2)
  })

  it('isolates blind-review sessions from normal sibling sessions and supports global default', async () => {
    setSessionBlindReviewMode('term-blind', true)

    const normal = await runPluginHook('agent.prompt.before', promptSchema, {
      terminalId: 'term-normal',
      prompt: 'Hello'
    })
    expect(normal.prompt).toBe('[PLUGIN MEMORY INJECTED] Hello')
    expect(runSpy).toHaveBeenCalledTimes(1)

    // Turning on global blindReviewMode suppresses normal sessions too unless explicitly overridden.
    setGlobalBlindReviewMode(true)
    expect(isGlobalBlindReviewMode()).toBe(true)

    const blockedByGlobal = await runPluginHook('agent.prompt.before', promptSchema, {
      terminalId: 'term-normal',
      prompt: 'Hello again'
    })
    expect(blockedByGlobal.prompt).toBe('Hello again')
    expect(runSpy).toHaveBeenCalledTimes(1)

    // Clearing session flag removes it from session registry.
    clearSessionBlindReviewMode('term-blind')
    expect(isSessionBlindReviewMode('term-blind')).toBe(false)
  })

  it('wires agentSession.setBlindReview RPC (human-owner gated) and PelagoDirectSession.setOption("blindReviewMode") into plugin-hook-dispatch', async () => {
    const setRpc = STRUCTURED_AGENT_SESSION_PROMPT_RESPONSE_METHODS.find(
      (m) => m.name === 'agentSession.setBlindReview'
    )!
    const getRpc = STRUCTURED_AGENT_SESSION_PROMPT_RESPONSE_METHODS.find(
      (m) => m.name === 'agentSession.getBlindReview'
    )!
    const desktopOwnerCtx = { caller: { kind: 'desktop' }, callerScope: { kind: 'owner' } } as never
    const mobileOwnerCtx = {
      caller: { kind: 'paired-device', agent: false },
      callerScope: { kind: 'mobile' }
    } as never

    // Human desktop owner can enable Blind-Review isolation.
    await setRpc.handler({ sessionKey: 'sess-rpc-blind', enabled: true }, desktopOwnerCtx)
    const status = await getRpc.handler({ sessionKey: 'sess-rpc-blind' }, desktopOwnerCtx)
    expect(status.enabled).toBe(true)

    // Non-human workspace/agent/CLI/plugin/browser callers MUST be rejected and cannot disable Blind-Review!
    const unauthorizedCallers = [
      {},
      { caller: { kind: 'agent', agent: 'claude' } },
      { caller: { kind: 'local-cli' } },
      { caller: { kind: 'paired-device', agent: true }, callerScope: { kind: 'runtime-paired' } },
      { caller: { kind: 'paired-device', agent: false }, callerScope: { kind: 'runtime-paired', browser: true } },
      { caller: { kind: 'desktop' }, callerScope: { kind: 'bot-cli' } },
      { caller: { kind: 'desktop' }, plugin: { key: 'third-party' } }
    ]
    for (const badCtx of unauthorizedCallers) {
      await expect(
        setRpc.handler({ sessionKey: 'sess-rpc-blind', enabled: false }, badCtx as never)
      ).rejects.toThrow(/human owner/i)
    }
    expect(isSessionBlindReviewMode('sess-rpc-blind')).toBe(true)

    const sessionPromptSchema = z.object({ sessionId: z.string(), prompt: z.string() })
    const suppressed = await runPluginHook('agent.prompt.before', sessionPromptSchema, {
      sessionId: 'sess-rpc-blind',
      prompt: 'Audit this secret diff'
    })
    expect(suppressed.prompt).toBe('Audit this secret diff')
    expect(runSpy).not.toHaveBeenCalled()

    // Authenticated paired mobile human owner can toggle Blind-Review mode.
    await setRpc.handler({ sessionKey: 'sess-rpc-blind', enabled: false }, mobileOwnerCtx)
    expect(isSessionBlindReviewMode('sess-rpc-blind')).toBe(false)

    const directSession = new PelagoDirectSession({
      sessionId: 'sess-direct-blind',
      fence: 1,
      spawnToken: 'tok',
      generation: 'g1',
      launchDirectory: process.cwd(),
      sink: {
        appendItem: vi.fn(),
        bindLiveText: vi.fn(() => () => undefined),
        publishLiveText: vi.fn(() => ({ accepted: true as const })),
        publish: vi.fn(() => ({ accepted: true as const }))
      } as never,
      reads: () => ({ contextFloor: null, visitItems: vi.fn(), cursor: { epoch: 'e', sequence: 0 } }) as never,
      readRecord: () => null,
      readBot: () => null,
      readOnlyMode: null,
      standingInstructions: null,
      initialOptions: {},
      onLifecycle: vi.fn()
    })
    directSession.setOption('blindReviewMode', 'true')
    expect(isSessionBlindReviewMode('sess-direct-blind')).toBe(true)
    directSession.setOption('blindReviewMode', 'false')
    expect(isSessionBlindReviewMode('sess-direct-blind')).toBe(false)
  })
})
