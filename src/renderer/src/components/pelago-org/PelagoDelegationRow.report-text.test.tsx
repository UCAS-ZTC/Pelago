// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import { PelagoDelegationRow } from './PelagoDelegationRow'

afterEach(cleanup)

const ITEM: PelagoDelegationRecord = {
  delegationId: 'D-1',
  batchId: null,
  parentDelegationId: null,
  issuerBotId: 'chief',
  issuerSessionId: null,
  assigneeBotId: 'control',
  assigneeSessionId: null,
  title: '第三轮复测',
  body: '只读检查',
  acceptanceCriteria: null,
  notifyPolicy: 'each',
  grantScopes: [],
  status: 'submitted',
  autoCaptured: false,
  depth: 1,
  revisionCount: 0,
  maxRevisions: 2,
  timeoutMs: 60_000,
  stallNotifiedAt: null,
  summary: '本次为**只读复测**。\n\n- 部门记忆：正常\n- 事件规则：正常',
  resultJson: null,
  lastError: null,
  feedback: null,
  lastActivityAt: 1,
  createdAt: 1,
  updatedAt: 1,
  settledAt: 1
}

function draw(
  expanded: boolean,
  summary = ITEM.summary,
  overrides: Partial<PelagoDelegationRecord> = {}
) {
  const nothing = (): void => {}
  return render(
    <PelagoDelegationRow
      item={{ ...ITEM, summary, ...overrides }}
      issuerName="幕僚长"
      assigneeName="系统控制专员"
      busy={false}
      expanded={expanded}
      reworkOpen={false}
      reworkFeedback=""
      onToggleExpand={nothing}
      onOpenSession={nothing}
      onAction={nothing}
      onReworkOpenChange={nothing}
      onReworkFeedbackChange={nothing}
    />
  )
}

it('shows the report as plain words while the card is closed', () => {
  const { container } = draw(false)
  expect(screen.getByText('本次为只读复测。 部门记忆：正常 事件规则：正常')).toBeTruthy()
  expect(container.textContent).not.toContain('**')
})

it('lays the report out when the card is open', () => {
  const { container } = draw(true)
  expect(container.querySelector('strong')?.textContent).toBe('只读复测')
  expect([...container.querySelectorAll('li')].map((e) => e.textContent)).toEqual([
    '部门记忆：正常',
    '事件规则：正常'
  ])
})

it('still shows a report that holds only a table', () => {
  const { container } = draw(false, '| 项目 | 结果 |')
  expect(container.textContent).toContain('| 项目 | 结果 |')
})

it('hides routing model info while collapsed and explains it when expanded', () => {
  const routing = {
    taskKind: 'delegation_general' as const,
    tier: 'economy' as const,
    agent: 'pelago-direct',
    model: 'group/gm',
    routingSource: 'tier_chain'
  }
  const closed = draw(false, null, { routing })
  expect(closed.container.textContent).not.toContain('group/gm')
  expect(closed.container.textContent).not.toContain('Economy')

  cleanup()
  const opened = draw(true, null, { routing })
  expect(opened.container.textContent).toContain('Model used: group/gm (Economy)')
})

it('shows tier escalation only inside expanded delegation details', () => {
  const routing = {
    taskKind: 'delegation_code' as const,
    tier: 'balanced' as const,
    escalatedFromTier: 'economy' as const,
    agent: 'pelago-direct',
    model: 'openai/gpt-5',
    routingSource: 'escalation'
  }
  const closed = draw(false, null, { routing })
  expect(closed.container.textContent).not.toContain('openai/gpt-5')
  expect(closed.container.textContent).not.toContain('Economy')
  expect(closed.container.textContent).not.toContain('Balanced')

  cleanup()
  const opened = draw(true, null, { routing })
  expect(opened.container.textContent).toContain(
    'Model used: openai/gpt-5 (upgraded from Economy to Balanced)'
  )
})

it('shows tier details cleanly when routing omits a model id', () => {
  const routing = {
    taskKind: 'delegation_general' as const,
    tier: 'frontier' as const,
    escalatedFromTier: 'economy' as const,
    agent: 'pelago-direct',
    routingSource: 'escalation'
  }
  const closed = draw(false, null, { routing })
  expect(closed.container.textContent).not.toContain('Frontier')

  cleanup()
  const opened = draw(true, null, { routing })
  expect(opened.container.textContent).toContain(
    'Model used: upgraded from Economy to Frontier'
  )
})
