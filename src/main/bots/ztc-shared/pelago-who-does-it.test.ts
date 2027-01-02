// Trials of 2027-01-02: left to judge for itself the chief took the right way each time, but when the owner named
// departments it made a second time itself what they were at work on. Our own rules had pushed it to hand work out.
import { describe, expect, it } from 'vitest'
import type { Bot, BotAgent } from '../../../shared/bot-types'
import { HANDED_OUT_WORDS, JUDGE_RESULT_WORDS } from '../../../shared/ztc-bots/pelago-handed-out-words'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { whichWayLine } from '../bot-preamble-items-rules'
import { buildPelagoBatchCompletePrompt } from '../pelago-org/pelago-delegation-batch-complete-prompt'
import { buildPelagoBatchInterimReviewPrompt } from '../pelago-org/pelago-delegation-batch-interim-prompt'
import { buildPelagoSuperiorWakePrompt } from '../pelago-org/pelago-delegation-prompts'
import { buildPelagoOrgRosterSection } from './pelago-org-preamble'

const ENGINES = ['pelago-direct', 'codex', 'antigravity', 'claude'] as const

const bot = (id: string, role: 'chief' | 'lead' | 'member', managerBotId: string | null): Bot =>
  ({
    id,
    name: id,
    agent: 'pelago-direct',
    purpose: '',
    folder: `/bots/${id}`,
    org: { role, managerBotId }
  }) as unknown as Bot

const company = [bot('chief', 'chief', null), bot('lead', 'lead', 'chief'), bot('member', 'member', 'lead')]

const rosterOf = async (selfBotId: string, sessionAgent: BotAgent): Promise<string> =>
  (await buildPelagoOrgRosterSection({
    selfBotId,
    sessionAgent,
    allBots: company,
    departments: [],
    policy: 'balanced',
    fs: { readText: async () => null },
    botsRoot: '/virtual-bots'
  })) ?? ''

describe('who does it is decided before work is handed out', () => {
  it.each(ENGINES)('everybody with people below them reads the same rule once (%s)', async (agent) => {
    for (const id of ['chief', 'lead']) {
      const text = await rosterOf(id, agent)
      expect(text.split('**Who does it**').length, id).toBe(2)
      expect(text).toContain('do it yourself when you have what it takes')
      // Reading it all first and handing it on then is making it twice as well.
      expect(text).toContain('settled before you open the material')
      expect(text).toContain('goes with its files')
      // The other direction: what somebody else knows, may or has to do stays theirs.
      expect(text).toContain('whose knowledge, tools, rights or standing duty it needs')
      expect(text).toContain('do not look it up or make it yourself meanwhile')
    }
    expect(await rosterOf('member', agent)).not.toContain('**Who does it**')
  })

  it.each(ENGINES)('nothing tells a manager to cut work up for its own sake (%s)', async (agent) => {
    const text = `${await rosterOf('chief', agent)}\n${whichWayLine(agent, 'chief')}`
    expect(text).not.toMatch(/break multi-step/i)
    expect(text).not.toMatch(/always, also for a small job/i)
  })
})

describe('at the moment a result comes back', () => {
  const record = (status: PelagoDelegationRecord['status']): PelagoDelegationRecord =>
    ({
      delegationId: 'D-1',
      assigneeBotId: 'lead',
      issuerBotId: 'chief',
      title: 'Read the March records',
      status,
      summary: 'Done.',
      batchId: 'B-1',
      notifyPolicy: 'batch_all',
      resultJson: null,
      acceptanceCriteria: null
    }) as unknown as PelagoDelegationRecord

  it.each([true, false])('the manager judges it and does not make it again (tools=%s)', (useNativeCollabTools) => {
    const options = { useNativeCollabTools }
    const names = new Map([['lead', 'Lead']])
    expect(buildPelagoSuperiorWakePrompt(record('submitted'), 'Lead', 'reported', 'Done.', options)).toContain(
      JUDGE_RESULT_WORDS
    )
    expect(buildPelagoBatchCompletePrompt('B-1', [record('submitted')], names, options)).toContain(JUDGE_RESULT_WORDS)
    expect(
      buildPelagoBatchInterimReviewPrompt({
        batchId: 'B-1',
        pendingItems: [record('submitted')],
        allSiblings: [record('submitted'), record('in_progress')],
        botsById: names,
        useNativeCollabTools
      })
    ).toContain(JUDGE_RESULT_WORDS)
    // Nothing came back: there is nothing to judge.
    expect(buildPelagoSuperiorWakePrompt(record('failed'), 'Lead', 'failed', 'No.', options)).not.toContain(
      JUDGE_RESULT_WORDS
    )
    expect(buildPelagoBatchCompletePrompt('B-1', [record('failed')], names, options)).not.toContain(JUDGE_RESULT_WORDS)
  })

  it('the receipt says the same as the rule: theirs, go on or end the turn', () => {
    expect(HANDED_OUT_WORDS).toContain('do not look it up or make it yourself as well')
    expect(HANDED_OUT_WORDS).toContain('end your turn')
  })
})
