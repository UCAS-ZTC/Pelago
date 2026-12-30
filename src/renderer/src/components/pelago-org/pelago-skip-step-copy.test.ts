// Verifies owner approval sheet copy clearly states what check is skipped when approving skip-step requests.
import { describe, expect, it } from 'vitest'
import { PELAGO_MATTER_REQUEST_ACTION } from '../../../../shared/ztc-bots/pelago-matter-request-contract'
import { describeApproval } from './pelago-approval-copy'

const englishT: Parameters<typeof describeApproval>[2] = (_key, fallback, vars) =>
  fallback.replace(/\{\{(\w+)\}\}/g, (_, k: string) =>
    String((vars as Record<string, unknown> | undefined)?.[k] ?? '')
  )

describe('skip-step approval sheet copy', () => {
  it('explains the exact check that will be skipped for each skip-step target kind', () => {
    const cases: {
      label: string
      payload: Record<string, unknown>
      expected: RegExp
    }[] = [
      {
        label: 'human_approval workflow gate',
        payload: {
          kind: 'matter_request',
          requestKind: 'skip-step',
          boundary: 'skip_step',
          targetKind: 'pipeline_gate',
          gateKind: 'human_approval',
          displayTarget: 'Owner sign-off',
          why: 'Urgent',
          ownerOnlyApproval: true
        },
        expected: /manual review checkpoint/i
      },
      {
        label: 'grounding workflow gate',
        payload: {
          kind: 'matter_request',
          requestKind: 'skip-step',
          boundary: 'skip_step',
          targetKind: 'pipeline_gate',
          gateKind: 'grounding',
          displayTarget: 'Fact check',
          why: 'Draft only',
          ownerOnlyApproval: true
        },
        expected: /fact and source verification check/i
      },
      {
        label: 'automated workflow gate',
        payload: {
          kind: 'matter_request',
          requestKind: 'skip-step',
          boundary: 'skip_step',
          targetKind: 'pipeline_gate',
          gateKind: 'json_path',
          displayTarget: 'JSON check',
          why: 'Optional field'
        },
        expected: /automatic quality check/i
      },
      {
        label: 'required tool check',
        payload: {
          kind: 'matter_request',
          requestKind: 'skip-step',
          boundary: 'skip_step',
          targetKind: 'pipeline_must_use_tools',
          displayTarget: 'Shop tool check',
          why: 'Offline'
        },
        expected: /required tool/i
      },
      {
        label: 'presentation grounding check',
        payload: {
          kind: 'matter_request',
          requestKind: 'skip-step',
          boundary: 'skip_step',
          targetKind: 'presentation_grounding',
          displayTarget: 'Deck grounding',
          why: 'Illustrative numbers'
        },
        expected: /fact and citation check/i
      },
      {
        label: 'delegation superior review',
        payload: {
          kind: 'matter_request',
          requestKind: 'skip-step',
          boundary: 'skip_step',
          targetKind: 'delegation_review',
          displayTarget: 'Superior review',
          why: 'Already checked'
        },
        expected: /superior review/i
      }
    ]

    for (const c of cases) {
      const desc = describeApproval(
        {
          proposalId: 'P-skip',
          actorBotId: 'alice',
          actorBotName: 'Alice',
          action: PELAGO_MATTER_REQUEST_ACTION,
          targetId: String(c.payload.displayTarget),
          summary: 'Skip check',
          reason: String(c.payload.why),
          payloadJson: JSON.stringify(c.payload)
        } as never,
        false,
        englishT
      )
      expect(desc.approveEffect, c.label).toMatch(c.expected)
    }
  })
})
