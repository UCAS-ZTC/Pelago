// Regression fence: a new installation asks before commands; a profile that already works without
// asking keeps doing so after an update.
import { describe, expect, it } from 'vitest'
import { getDefaultSettings } from '../../orca-profiles/constants'
import { seedPermissionUpdates } from '../choices/agent-launch-permission-seed'
import { newChatPermissionModeForSettings } from './agent-chat-permission-mode'
import {
  agentPermissionArgs,
  applyFullAccessSwitch,
  resolveAgentPermission,
  type AgentPermissionChoice
} from './tui-agent-permission-choice'

const fresh = getDefaultSettings('/home/new')
const untouched = (choice: AgentPermissionChoice) => ({
  agentPermissionDefault: choice,
  agentPermissionOverrides: {}
})

describe('a new installation', () => {
  it('starts chats of the built-in engine in Accept edits, never in Full access', () => {
    expect(newChatPermissionModeForSettings('pelago-direct', fresh)).toBe('accept-edits')
    expect(fresh.nativeChatPermissionMode).toBe('accept-edits')
    // An agent that has no such mode asks for more, never for less.
    expect(newChatPermissionModeForSettings('codex', fresh)).toBe('ask')
  })

  it('adds no flag that skips approvals to an agent in a terminal', () => {
    const { choice } = resolveAgentPermission('claude', fresh)
    expect(agentPermissionArgs('claude', choice)).toBe('--permission-mode acceptEdits')
    expect(agentPermissionArgs('codex', resolveAgentPermission('codex', fresh).choice)).toBe('')
  })

  it('ends where it began when the switch is turned on and off again', () => {
    const on = applyFullAccessSwitch(fresh, true)
    expect(on.agentPermissionDefault).toBe('full-access')
    expect(applyFullAccessSwitch(on, false).agentPermissionDefault).toBe('accept-edits')
  })
})

it('keeps a choice that already asks when the switch is turned off', () => {
  expect(applyFullAccessSwitch(untouched('ask'), false).agentPermissionDefault).toBe('ask')
  expect(applyFullAccessSwitch(untouched('own'), false).agentPermissionDefault).toBe('own')
  expect(applyFullAccessSwitch(untouched('auto'), false).agentPermissionDefault).toBe(
    'accept-edits'
  )
})

it('lets a new WSL host take the choice of the desktop, whichever version set the host up', () => {
  const seed = { choice: 'ask', overrides: {} } as const
  for (const start of ['accept-edits', 'full-access'] as const) {
    expect(seedPermissionUpdates(untouched(start), seed).agentPermissionDefault).toBe('ask')
  }
  expect(seedPermissionUpdates(untouched('own'), seed)).toEqual({})
})
