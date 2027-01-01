// Regression tests for D061:
// - Leader-first group triage preserves remote members on paired hosts instead of dropping them.
// - UI audience label accurately describes lead-first triage instead of claiming "All bots".
import { describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type { BotGroup } from '../../../shared/bots/bot-group'
import {
  botGroupDraftAudience,
  formatBotGroupAudience,
  remoteMemberKey
} from '../../../shared/bots/bot-group-mentions'

vi.mock('../ztc-shared/ztc-shared-defaults-and-skills', () => ({
  readZtcSharedDefaults: vi.fn(async () => ({ chiefGroupTriage: true }))
}))

import { resolvePelagoGroupAudience } from './pelago-group-triage'

function makeBot(id: string, name: string, role: 'chief' | 'member' = 'member'): Bot {
  return {
    id,
    name,
    hostId: 'local',
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'codex',
    avatar: null,
    paused: false,
    org: { role },
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    chatSessionId: null,
    linear: null,
    github: null,
    createdAt: 0,
    updatedAt: 0
  }
}

describe('group triage remote member delivery and truthful audience label (D061)', () => {
  it('keeps remote members in the resolved audience alongside the chosen local leader', async () => {
    const lead = makeBot('bot-chief', 'Chief', 'chief')
    const worker = makeBot('bot-worker', 'Worker', 'member')
    const remoteMember = {
      environmentId: 'env-mac-studio',
      botId: 'remote-bot-1',
      chatSessionId: 'remote-sess-1',
      computer: 'Mac Studio',
      joinedAfter: 1_000,
      name: 'MacAnalyst',
      avatar: null,
      agent: 'claude' as const
    }
    const group: Pick<BotGroup, 'id' | 'members' | 'replyMode' | 'remoteMembers'> = {
      id: 'grp-1',
      members: [
        { botId: lead.id, sessionId: 's-chief' },
        { botId: worker.id, sessionId: 's-worker' }
      ],
      remoteMembers: [remoteMember],
      replyMode: { kind: 'all' }
    }

    const resolved = await resolvePelagoGroupAudience(
      'Please review the Q4 launch checklist.',
      group,
      [lead, worker],
      { departments: [], groupMeta: null }
    )

    expect(resolved).toContain(lead.id)
    expect(resolved).not.toContain(worker.id)
    expect(resolved).toContain(remoteMemberKey(remoteMember))
  })

  it('labels replyMode=all truthfully as lead-first when chiefGroupTriage is enabled', () => {
    const lead = makeBot('bot-chief', 'Chief', 'chief')
    const worker = makeBot('bot-worker', 'Worker', 'member')
    const group = {
      members: [
        { botId: lead.id, sessionId: 's-chief' },
        { botId: worker.id, sessionId: 's-worker' }
      ],
      replyMode: { kind: 'all' as const }
    }
    const draft = botGroupDraftAudience('Please inspect the outage', group, [lead, worker])
    const label = formatBotGroupAudience(
      draft,
      group,
      [lead, worker],
      (_key, fallback) => fallback,
      { leadFirstTriage: true } as never
    )
    expect(label).not.toBe('All bots')
    expect(label.toLowerCase()).toContain('lead')
  })
})
