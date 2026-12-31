import { describe, expect, it } from 'vitest'
import { resolveComposerModalQuickAgent } from './new-workspace-pelago-direct-eligibility'

describe('resolveComposerModalQuickAgent inherited local preferences on remote targets', () => {
  it('preserves an explicit user quickAgentOverride disabled locally when preferences are inherited on a remote host', () => {
    const result = resolveComposerModalQuickAgent({
      allowPelagoDirect: false,
      defaultTuiAgent: 'claude',
      detectedAgentIds: new Set(['claude', 'codex']),
      offeredAgentIds: new Set(['claude', 'codex']),
      preferredDisabledTuiAgents: ['codex'],
      overrideDisabledTuiAgents: [],
      pelagoEnabledExternalAgents: ['claude', 'codex'],
      quickAgentOverride: 'codex',
      choicePending: () => false
    })

    // Inherited local disabledTuiAgents may guide auto-pick, but MUST NOT clear explicit user override on remote host.
    expect(result.quickAgentOverride).toBe('codex')
    expect(result.quickAgent).toBe('codex')
    expect(result.offeredAgentIds?.has('codex')).toBe(true)
  })

  it('still uses preferredDisabledTuiAgents to avoid auto-picking a locally disabled agent when user made no override', () => {
    const result = resolveComposerModalQuickAgent({
      allowPelagoDirect: false,
      defaultTuiAgent: 'codex',
      detectedAgentIds: new Set(['claude', 'codex']),
      offeredAgentIds: new Set(['claude', 'codex']),
      preferredDisabledTuiAgents: ['codex'],
      overrideDisabledTuiAgents: [],
      pelagoEnabledExternalAgents: ['claude', 'codex'],
      quickAgentOverride: undefined,
      choicePending: () => false
    })

    expect(result.quickAgent).toBe('claude')
  })
})
