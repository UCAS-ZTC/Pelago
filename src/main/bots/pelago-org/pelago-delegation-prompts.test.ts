import { describe, expect, it } from 'vitest'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { buildPelagoBatchCompletePrompt } from './pelago-delegation-prompts'

function makeDelegation(over: Partial<PelagoDelegationRecord> = {}): PelagoDelegationRecord {
  return {
    delegationId: 'D-1',
    batchId: 'batch-1',
    parentDelegationId: null,
    issuerBotId: 'chief',
    issuerSessionId: null,
    assigneeBotId: 'fe',
    assigneeSessionId: null,
    title: 'Task',
    body: 'Do work',
    acceptanceCriteria: null,
    notifyPolicy: 'fail_fast_cancel',
    grantScopes: [],
    status: 'submitted',
    autoCaptured: false,
    depth: 1,
    revisionCount: 0,
    maxRevisions: 3,
    timeoutMs: 60_000,
    stallNotifiedAt: null,
    summary: 'Done',
    resultJson: null,
    lastError: null,
    feedback: null,
    lastActivityAt: 1,
    createdAt: 1,
    updatedAt: 1,
    settledAt: 1,
    ...over
  }
}

const bots = new Map([
  ['fe', 'Frontend'],
  ['be', 'Backend'],
  ['qa', 'QA']
])

describe('buildPelagoBatchCompletePrompt footer matches actual delegation statuses', () => {
  it('does NOT tell superior to accept/reject when a fail-fast batch stopped with failed & canceled items only', () => {
    const siblings = [
      makeDelegation({ delegationId: 'D-1', assigneeBotId: 'fe', status: 'failed', summary: null, lastError: 'Build failed' }),
      makeDelegation({ delegationId: 'D-2', assigneeBotId: 'be', status: 'canceled', summary: null, feedback: 'Fail-fast canceled' })
    ]
    for (const useNativeCollabTools of [false, true]) {
      const prompt = buildPelagoBatchCompletePrompt('batch-ff', siblings, bots, { useNativeCollabTools })
      const footer = prompt.split('\n\n').at(-1) ?? ''
      expect(footer).not.toMatch(/\baccept\b|\breject\b|delegation_action/i)
      expect(footer).toMatch(/stopped/i)
      expect(footer).toMatch(/dispatch|reassign|another/i)
    }
  })

  it('mentions batch accept when two or more items are awaiting review (submitted)', () => {
    const siblings = [
      makeDelegation({ delegationId: 'D-1', assigneeBotId: 'fe', status: 'submitted', notifyPolicy: 'batch_all' }),
      makeDelegation({ delegationId: 'D-2', assigneeBotId: 'be', status: 'submitted', notifyPolicy: 'batch_all' })
    ]
    const cliPrompt = buildPelagoBatchCompletePrompt('batch-2', siblings, bots, { useNativeCollabTools: false })
    expect(cliPrompt).toContain('bot delegation accept --batch batch-2')

    const nativePrompt = buildPelagoBatchCompletePrompt('batch-2', siblings, bots, { useNativeCollabTools: true })
    expect(nativePrompt).toContain('batch_id')
    expect(nativePrompt).toContain('batch-2')
  })

  it('mentions single accept for one submitted item and stopped notice for failed/escalated/canceled siblings', () => {
    const siblings = [
      makeDelegation({ delegationId: 'D-1', assigneeBotId: 'fe', status: 'submitted' }),
      makeDelegation({ delegationId: 'D-2', assigneeBotId: 'be', status: 'escalated', summary: null, lastError: 'Need access' }),
      makeDelegation({ delegationId: 'D-3', assigneeBotId: 'qa', status: 'canceled', summary: null })
    ]
    const cliPrompt = buildPelagoBatchCompletePrompt('batch-mix', siblings, bots, { useNativeCollabTools: false })
    const footer = cliPrompt.split('\n\n').at(-1) ?? ''
    expect(footer).toContain('D-1')
    expect(footer).toMatch(/accept/i)
    expect(footer).not.toContain('--batch')
    expect(footer).toMatch(/stopped/i)
    expect(footer).toContain('D-2')
    expect(footer).toContain('D-3')
  })
})
