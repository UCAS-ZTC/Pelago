// An employee without staff may hand in a workflow plan of their own; everything beyond that goes to a manager.
import { describe, expect, it } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { evaluatePelagoGovernanceAccess } from './pelago-governance-gate'
import type { PelagoGovernanceEvalInput, PelagoGovernanceRequest } from './pelago-governance-types'

const bot = (id: string, name: string): Bot =>
  ({ id, name, agent: 'pelago-direct', org: { role: 'member', managerBotId: null } }) as unknown as Bot
const me = bot('me', 'Ann')
const other = bot('other', 'Ben')

const ask = (
  request: Partial<PelagoGovernanceRequest>,
  input: Partial<PelagoGovernanceEvalInput> = {}
): string =>
  evaluatePelagoGovernanceAccess({
    isOwnerCaller: false,
    callerBot: me,
    turnActsForOwner: true,
    ownerIsAsking: true,
    bots: [me, other],
    departments: [],
    policy: 'balanced',
    activeDelegation: null,
    request: {
      action: 'pipeline.upsert',
      pipelineOwnerBotId: 'me',
      pipelineBotTargets: ['me'],
      ...request
    },
    ...input
  }).verdict

describe('a workflow plan by an employee without staff', () => {
  it('waits for the owner, never allowed at once, in every approval mode', () => {
    for (const policy of ['balanced', 'autonomous', 'approval'] as const) {
      expect(ask({}, { policy })).toBe('propose')
    }
    expect(ask({ pipelineContainsSchedule: true })).toBe('propose')
    expect(ask({ pipelineBotTargets: ['Ann'] })).toBe('propose')
    expect(ask({ pipelineContainsSharedSink: true, pipelineSharesOnlyCards: true })).toBe('propose')
    expect(ask({ pipelineExistingOwnerBotId: 'me' })).toBe('propose')
  })

  it.each<[string, Partial<PelagoGovernanceRequest>]>([
    ['a step for somebody else', { pipelineBotTargets: ['me', 'other'] }],
    ['no employee at all', { pipelineBotTargets: [] }],
    ['a workflow of somebody else', { pipelineExistingOwnerBotId: 'other' }],
    ['a workflow of the owner', { pipelineExistingOwnerBotId: null }],
    ['a command', { pipelineContainsShell: true }],
    ['a file', { pipelineContainsWriteFile: true }],
    ['a message to a chat app', { pipelineContainsImSink: true }],
    ['another computer', { pipelineContainsRemoteAgent: true }],
    ['another workflow', { pipelineContainsSubpipeline: true }],
    ['the shared memory', { pipelineContainsSharedSink: true }],
    ['switching a workflow', { action: 'pipeline.toggle' }]
  ])('is refused with %s', (_label, request) => {
    expect(ask(request)).toBe('deny')
  })

  it('is refused when the owner did not ask for it here, or a name means two employees', () => {
    expect(ask({}, { ownerIsAsking: false })).toBe('deny')
    expect(ask({}, { turnActsForOwner: false })).toBe('deny')
    expect(ask({ pipelineBotTargets: ['Ann'] }, { bots: [me, bot('two', 'ann')] })).toBe('deny')
  })
})
