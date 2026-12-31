// Who answers an approval request: the employee's managers for ordinary work and department notes, the owner
// for everything else.
import { describe, expect, it } from 'vitest'
import type { Bot } from '../bot-types'
import {
  managerMayAnswer,
  managersForRequest,
  type ManagedRequest
} from './pelago-approval-managers'
import type { PelagoDepartmentRecord } from './pelago-department-schema'
import { memoryNotesFields } from './pelago-memory-notes'

type TestBot = Pick<Bot, 'id' | 'name' | 'agent' | 'paused' | 'org'>

const bot = (id: string, over: Record<string, unknown> = {}): TestBot =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the rules read only these members.
  ({ id, name: id, agent: 'pelago-direct', paused: false, ...over }) as TestBot

const BOTS = [
  bot('chief', { org: { role: 'chief' } }),
  bot('lead', { org: { role: 'lead', managerBotId: 'chief', departmentId: 'dept-web' } }),
  bot('writer', { org: { role: 'member', managerBotId: 'lead', departmentId: 'dept-web' } })
]
const DEPARTMENTS = [
  { deptId: 'dept-web', name: 'Web', headBotId: 'lead', parentDeptId: null }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the rules read only these members.
] as unknown as PelagoDepartmentRecord[]

const NOTE = { text: 'Ship on Mondays', sourceLabel: null, reason: null }

function notes(over: Partial<ManagedRequest> = {}): ManagedRequest {
  return {
    action: 'department.memory.set',
    targetId: 'dept-web',
    actorBotId: 'writer',
    payloadJson: JSON.stringify({ op: 'append', ...memoryNotesFields([NOTE]) }),
    ...over
  }
}

function work(payload: Record<string, unknown> = {}, over: Partial<ManagedRequest> = {}): ManagedRequest {
  return {
    action: 'exec.shell',
    targetId: 'npm test',
    actorBotId: 'writer',
    delegationId: 'D-1',
    payloadJson: JSON.stringify({
      kind: 'exec_approval',
      toolName: 'run_shell',
      command: 'npm test',
      matterScope: 'work',
      ...payload
    }),
    ...over
  }
}

const askedFor = (request: ManagedRequest, bots = BOTS, taskIssuerBotId: string | null = null) =>
  managersForRequest({
    request,
    bots,
    departments: DEPARTMENTS,
    policy: 'balanced',
    taskIssuerBotId
  }).map((manager) => manager.id)

describe('what a manager may answer', () => {
  it('covers a scheduled task, where the owner is not in the chat', () => {
    const alone = { delegationId: null }
    expect(managerMayAnswer(work({}, alone), 'balanced')).toBe(false)
    const scheduled = work({ scheduledTask: 'Morning report' }, alone)
    expect(managerMayAnswer(scheduled, 'balanced')).toBe(true)
    expect(askedFor(scheduled)).toEqual(['lead', 'chief'])
    // The usual limits stay: what always stands alone, and an owner who wants to approve everything.
    expect(managerMayAnswer(work({ scheduledTask: 'x', matterScope: undefined }, alone), 'balanced')).toBe(false)
    expect(managerMayAnswer(scheduled, 'approval')).toBe(false)
  })

  it('covers notes for a department and ordinary work inside a task', () => {
    expect(managerMayAnswer(notes(), 'balanced')).toBe(true)
    expect(managerMayAnswer(work(), 'balanced')).toBe(true)
    expect(managerMayAnswer(work(), 'autonomous')).toBe(true)
    // `classifyApprovalBoundary` marks a delete as work only when Pelago can put the file back.
    expect(managerMayAnswer(work({}, { action: 'exec.file_delete' }), 'balanced')).toBe(true)
  })

  it('leaves everything to the owner in the mode where the owner approves everything', () => {
    expect(managerMayAnswer(notes(), 'approval')).toBe(false)
    expect(managerMayAnswer(work(), 'approval')).toBe(false)
  })

  it.each([
    ['publishing or using the network', work({ matterScope: undefined })],
    ['a delete for good', work({ matterScope: undefined }, { action: 'exec.file_delete' })],
    ['an external tool', work({ matterScope: 'tool' }, { action: 'exec.mcp_tool' })],
    ['a website', work({ matterScope: 'site' }, { action: 'exec.web_access' })],
    ['a chat the owner is having with the employee', work({}, { delegationId: null })],
    [
      'a script that runs later',
      work(
        { impactSummary: 'Modifying build, test, or hook scripts can run later.' },
        { action: 'exec.file_write' }
      )
    ],
    ['the company memory', notes({ action: 'shared_memory.edit', targetId: '_shared/MEMORY.md' })],
    ['replacing a whole department memory', notes({ payloadJson: '{"text":"new"}' })],
    ['hiring', work({ kind: undefined }, { action: 'bot.create' })],
    ['an unreadable request', work({}, { payloadJson: '{' })]
  ])('leaves %s to the owner', (_what, request) => {
    expect(managerMayAnswer(request, 'balanced')).toBe(false)
    expect(askedFor(request)).toEqual([])
  })
})

describe('which manager is asked', () => {
  it('goes up the line, nearest first', () => {
    expect(askedFor(notes())).toEqual(['lead', 'chief'])
    expect(askedFor(work())).toEqual(['lead', 'chief'])
  })

  it('starts with whoever gave the task when they stand above the employee', () => {
    expect(askedFor(work(), BOTS, 'chief')).toEqual(['chief'])
    expect(askedFor(work(), BOTS, 'someone-else')).toEqual(['lead', 'chief'])
  })

  it('never asks the employee about their own request', () => {
    expect(askedFor(notes({ actorBotId: 'lead' }))).toEqual(['chief'])
    expect(askedFor(notes({ actorBotId: 'chief' }))).toEqual(['lead'])
  })

  it('skips managers who are paused, have no answering tool, or may not manage others', () => {
    const swap = (over: Record<string, unknown>) =>
      BOTS.map((entry) => (entry.id === 'lead' ? { ...entry, ...over } : entry)) as TestBot[]
    expect(askedFor(work(), swap({ paused: true }))).toEqual(['chief'])
    expect(askedFor(work(), swap({ agent: 'claude' }))).toEqual(['chief'])
    // These answer with `pelago bot approval decide`.
    for (const agent of ['antigravity', 'codex'] as const) {
      expect(askedFor(work(), swap({ agent }))).toEqual(['lead', 'chief'])
    }
    const lead = BOTS[1]!
    expect(
      askedFor(work(), swap({ org: { ...lead.org, authority: { manageSubordinates: false } } }))
    ).toEqual(['chief'])
  })
})
