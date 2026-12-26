import { describe, expect, it } from 'vitest'
import type {
  AgentJournalApprovalItem,
  AgentJournalQuestionItem
} from '../agent-session/journal/agent-session-journal-types'
import type { PelagoGovernanceProposalRecord } from '../ztc-bots/pelago-governance-contract'
import {
  assertMatchingScreenAskId,
  canonicalizeScreenAskValue,
  computeScreenAskId,
  computeScreenAskIdForApprovalItem,
  computeScreenAskIdForExternalCliGate,
  computeScreenAskIdForProposal,
  computeScreenAskIdForQuestionItem,
  isScreenAskConflictError,
  readScreenAskConflictFacts,
  SCREEN_ASK_CONFLICT_CODE,
  SCREEN_ASK_CONFLICT_STATUS,
  type ScreenAskConflictError
} from './screen-ask-id'

function makeApprovalItem(
  overrides: Partial<AgentJournalApprovalItem> = {}
): AgentJournalApprovalItem {
  return {
    kind: 'approval',
    title: 'Run shell command',
    toolName: 'Bash',
    detail: 'git status --short',
    options: [
      { id: 'allow_once', label: 'Allow once', intent: 'allow_once' },
      { id: 'deny', label: 'Deny', intent: 'reject_once' }
    ],
    resolution: { state: 'pending', selectedOptionId: null, resolvedBy: null, resolvedAt: null },
    ...overrides
  }
}

function makeQuestionItem(
  overrides: Partial<AgentJournalQuestionItem> = {}
): AgentJournalQuestionItem {
  return {
    kind: 'question',
    question: 'Choose deployment environment',
    options: [
      { id: 'staging', label: 'Staging' },
      { id: 'prod', label: 'Production' }
    ],
    resolution: { state: 'pending', selectedOptionId: null, resolvedBy: null, resolvedAt: null },
    ...overrides
  }
}

function makeProposal(
  overrides: Partial<PelagoGovernanceProposalRecord> = {}
): PelagoGovernanceProposalRecord {
  return {
    proposalId: 'prop-abc-1234',
    action: 'exec.shell',
    actorBotId: 'bot-dev',
    actorBotName: 'Dev Bot',
    authorizedByBotId: null,
    delegationId: null,
    targetId: 'sess-1',
    summary: 'Run deployment check',
    reason: 'Release preflight',
    payloadJson: JSON.stringify({
      sessionId: 'sess-1',
      toolName: 'Bash',
      command: 'pnpm test',
      args: { cwd: '/repo', timeoutMs: 30_000 }
    }),
    status: 'pending',
    createdAt: 1_000,
    decidedAt: null,
    decisionNote: null,
    ...overrides
  }
}

describe('screenAskId deterministic content hash and 409 anti-race helpers', () => {
  it('produces deterministic ask-<16 hex> IDs invariant to nested object key order', () => {
    const first = computeScreenAskId({
      sessionId: 'sess-42',
      toolName: 'Bash',
      command: 'git diff --stat',
      args: { b: 2, nested: { z: true, a: [1, { k2: 'v2', k1: 'v1' }] }, a: 'hello' },
      options: [
        { id: 'allow', label: 'Allow' },
        { id: 'deny', label: 'Deny' }
      ]
    })
    const reordered = computeScreenAskId({
      sessionId: '  sess-42 ',
      toolName: 'Bash',
      command: 'git diff --stat',
      args: { a: 'hello', nested: { a: [1, { k1: 'v1', k2: 'v2' }], z: true }, b: 2 },
      options: [
        { id: 'allow', label: 'Allow' },
        { id: 'deny', label: 'Deny' }
      ]
    })

    expect(first).toMatch(/^ask-[0-9a-f]{16}$/)
    expect(reordered).toBe(first)
  })

  it('produces distinct hashes whenever session, tool, command, args, or options change', () => {
    const baseInput = {
      sessionId: 'sess-1',
      toolName: 'Bash',
      command: 'echo safe',
      args: { command: 'echo safe', dryRun: true },
      options: [
        { id: 'allow', label: 'Allow' },
        { id: 'deny', label: 'Deny' }
      ]
    }
    const base = computeScreenAskId(baseInput)
    expect(computeScreenAskId({ ...baseInput, sessionId: 'sess-2' })).not.toBe(base)
    expect(computeScreenAskId({ ...baseInput, toolName: 'Write' })).not.toBe(base)
    expect(computeScreenAskId({ ...baseInput, command: 'rm -rf /tmp/x' })).not.toBe(base)
    expect(
      computeScreenAskId({ ...baseInput, args: { command: 'echo safe', dryRun: false } })
    ).not.toBe(base)
    expect(
      computeScreenAskId({
        ...baseInput,
        options: [
          { id: 'allow_always', label: 'Always allow' },
          { id: 'deny', label: 'Deny' }
        ]
      })
    ).not.toBe(base)
  })

  it('canonicalizes circular structures, bigint, and non-finite numbers safely', () => {
    const circular: Record<string, unknown> = { count: 9n, badNum: Number.NaN, skip: undefined }
    circular.self = circular
    const serialized = canonicalizeScreenAskValue(circular)
    expect(serialized).toContain('"count":"9"')
    expect(serialized).toContain('"badNum":null')
    expect(serialized).toContain('"self":"[Circular]"')
    expect(serialized).not.toContain('skip')
  })

  it('keeps approval/question/proposal/external-cli hashes stable across transient state changes', () => {
    const approvalA = computeScreenAskIdForApprovalItem('sess-a', makeApprovalItem())
    const approvalB = computeScreenAskIdForApprovalItem(
      'sess-a',
      makeApprovalItem({
        resolution: {
          state: 'resolved',
          selectedOptionId: 'allow_once',
          resolvedBy: 'owner',
          resolvedAt: 2000
        }
      })
    )
    const approvalChanged = computeScreenAskIdForApprovalItem(
      'sess-a',
      makeApprovalItem({ detail: 'rm -rf build' })
    )
    expect(approvalA).toBe(approvalB)
    expect(approvalChanged).not.toBe(approvalA)

    const qA = computeScreenAskIdForQuestionItem('sess-a', makeQuestionItem())
    const qMulti = computeScreenAskIdForQuestionItem(
      'sess-a',
      makeQuestionItem({
        questions: [
          {
            id: 'env',
            question: 'Environment?',
            multiSelect: false,
            options: [{ id: 'staging', label: 'Staging' }]
          }
        ]
      })
    )
    expect(qA).toMatch(/^ask-[0-9a-f]{16}$/)
    expect(qMulti).not.toBe(qA)

    const propA = computeScreenAskIdForProposal(makeProposal({ createdAt: 1_000 }))
    const propLater = computeScreenAskIdForProposal(makeProposal({ createdAt: 9_999 }))
    const propMutated = computeScreenAskIdForProposal(
      makeProposal({
        payloadJson: JSON.stringify({
          sessionId: 'sess-1',
          toolName: 'Bash',
          command: 'rm -rf /'
        })
      })
    )
    const propBadJson = computeScreenAskIdForProposal(makeProposal({ payloadJson: '{malformed' }))
    expect(propA).toBe(propLater)
    expect(propMutated).not.toBe(propA)
    expect(propBadJson).toMatch(/^ask-[0-9a-f]{16}$/)

    const cliA = computeScreenAskIdForExternalCliGate({
      sessionId: 'pane-1',
      toolName: 'Bash',
      command: 'git push',
      args: { command: 'git push', force: false }
    })
    const cliB = computeScreenAskIdForExternalCliGate({
      sessionId: 'pane-1',
      toolName: 'Bash',
      command: 'git push',
      args: { force: false, command: 'git push' }
    })
    expect(cliA).toBe(cliB)
  })

  it('enforces 409 ScreenAskConflictError on stale or missing prompts', () => {
    expect(() => assertMatchingScreenAskId(undefined, 'ask-0123456789abcdef')).not.toThrow()
    expect(() =>
      assertMatchingScreenAskId(' ask-0123456789abcdef ', 'ask-0123456789abcdef')
    ).not.toThrow()

    let replacedError: unknown
    try {
      assertMatchingScreenAskId('ask-1111111111111111', 'ask-2222222222222222')
    } catch (error) {
      replacedError = error
    }
    expect(isScreenAskConflictError(replacedError)).toBe(true)
    const replaced = replacedError as ScreenAskConflictError
    expect(replaced.statusCode).toBe(SCREEN_ASK_CONFLICT_STATUS)
    expect(replaced.code).toBe(SCREEN_ASK_CONFLICT_CODE)
    expect(replaced.data).toEqual({
      statusCode: 409,
      code: 'screen_ask_conflict',
      expectedScreenAskId: 'ask-1111111111111111',
      actualScreenAskId: 'ask-2222222222222222',
      reason: 'prompt_replaced'
    })

    let goneError: unknown
    try {
      assertMatchingScreenAskId('ask-1111111111111111', null)
    } catch (error) {
      goneError = error
    }
    expect(isScreenAskConflictError(goneError)).toBe(true)
    expect((goneError as ScreenAskConflictError).data).toMatchObject({
      statusCode: 409,
      actualScreenAskId: null,
      reason: 'prompt_gone'
    })

    expect(
      readScreenAskConflictFacts({
        statusCode: 409,
        expectedScreenAskId: 'ask-a',
        actualScreenAskId: 'ask-b'
      })
    ).toEqual({
      statusCode: 409,
      expectedScreenAskId: 'ask-a',
      actualScreenAskId: 'ask-b'
    })
    expect(readScreenAskConflictFacts({ statusCode: 400 })).toBeUndefined()
  })
})
