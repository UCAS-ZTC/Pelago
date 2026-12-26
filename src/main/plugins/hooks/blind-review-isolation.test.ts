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
})
