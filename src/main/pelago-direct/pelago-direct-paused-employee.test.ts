import { describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import { PAUSED_EMPLOYEE_TOOL_REASON } from './pelago-direct-paused-employee'
import { dispatchDirectToolCall } from './pelago-direct-tool-dispatch'
import { resolveDirectTurnAccessSnapshot } from './pelago-direct-turn-prompts'

const instructionsFor = (paused: boolean, personaUnavailable = false) =>
  resolveDirectTurnAccessSnapshot({
    refreshedStanding: '## SOUL\nYou are Ada.',
    standingInstructions: null,
    hasRefreshStandingInstructions: true,
    isBotHomeSession: true,
    actsForOwner: true,
    liveBot: { id: 'ada', paused } as Bot,
    personaUnavailable
  }).liveStandingInstructions

describe('a paused employee the owner writes to', () => {
  it('knows that it is paused and keeps its own instructions', () => {
    expect(instructionsFor(false)).toBe('## SOUL\nYou are Ada.')
    expect(instructionsFor(true)).toMatch(/^## SOUL\nYou are Ada\.\n\n## Your role right now: paused\n/)
    expect(instructionsFor(true, true)).toBeNull()
  })

  it.each([
    ['read_file', { path: 'MEMORY.md' }],
    ['write_file', { path: 'MEMORY.md', content: 'x' }],
    ['run_shell', { command: 'echo hi' }]
  ])('%s is refused with the real reason, not as an outside request', async (name, args) => {
    const result = await dispatchDirectToolCall(
      { callId: 'c1', name, argsJson: JSON.stringify(args) },
      {
        sessionId: `paused-${name}`,
        agent: 'pelago-direct',
        botId: 'ada',
        launchDirectory: process.cwd(),
        turnScope: { kind: 'turn', turnItemId: 't-1' },
        permissionMode: 'accept-edits',
        interactionMode: 'default',
        readOnlyMode: null,
        alwaysAllowed: new Set<string>(),
        secrets: [],
        prompts: new PelagoDirectPromptRegistry(),
        sink: { appendItem: vi.fn(), publish: vi.fn() } as never,
        signal: new AbortController().signal,
        isBotHomeSession: true,
        actsForOwner: false,
        pelagoDirectCollab: {
          readGovernancePolicy: async () => 'balanced',
          executionGovernance: { isBotActive: () => false }
        } as never
      }
    )
    expect(result).toMatchObject({ kind: 'result', part: { isError: true } })
    expect(JSON.stringify(result)).toContain(JSON.stringify(PAUSED_EMPLOYEE_TOOL_REASON).slice(1, -1))
  })
})
