import { describe, expect, it } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { buildPelagoOrgRosterSection } from './pelago-org-preamble'

function bot(id: string, name: string, org: Bot['org'], extra: Partial<Bot> = {}): Bot {
  return {
    id,
    name,
    hostId: 'local',
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'pelago-direct',
    avatar: null,
    chatSessionId: null,
    paused: false,
    members: [],
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    slack: null,
    linear: null,
    github: null,
    createdAt: 1,
    updatedAt: 1,
    org,
    ...extra
  } as Bot
}

const company = [
  bot('chief', 'Chief', { role: 'chief', managerBotId: null }),
  bot('lead', 'Ops Lead', { role: 'lead', managerBotId: 'chief' }),
  bot('writer', 'Writer', { role: 'member', managerBotId: 'lead' }),
  bot('intern', 'Intern', { role: 'member', managerBotId: 'writer' }, { paused: true }),
  bot('loner', 'Loner', { role: 'member', managerBotId: null })
]

function roster(selfBotId: string, includeTeamRoster = true): Promise<string | null> {
  return buildPelagoOrgRosterSection({
    selfBotId,
    allBots: company,
    includeTeamRoster,
    policy: 'balanced',
    fs: { readText: async () => null },
    botsRoot: '/bots'
  })
}

/** The lines under one `###` heading. */
function section(text: string | null, heading: string): string {
  return text?.split('\n### ').find((part) => part.startsWith(heading)) ?? ''
}

describe('indirect reports in the team roster', () => {
  it('names every employee below the direct reports, with the manager to go through', async () => {
    const text = await roster('chief')
    const indirect = section(text, 'Your Indirect Reports')
    expect(indirect).toContain('- **Writer** (member, reports to Ops Lead)')
    expect(indirect).toContain('- **Intern** (member, reports to Writer, paused)')
    expect(indirect).not.toContain('Loner')
    for (const { name, id } of company) {
      expect(id === 'chief' || text?.includes(`**${name}**`), name).toBe(true)
    }
  })

  it('is left out when there is nobody further down, or the roster is turned off', async () => {
    expect(await roster('writer')).not.toContain('Indirect Reports')
    expect(await roster('chief', false)).not.toContain('Indirect Reports')
  })
})
