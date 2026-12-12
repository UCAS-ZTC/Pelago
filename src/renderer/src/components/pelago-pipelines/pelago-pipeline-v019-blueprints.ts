// Pure AST builders for v0.1.9 built-in SOP blueprints (Scheduled Risk-Triage Branch & Cross-Team A2A Partner Audit).
import type { PelagoPipelineSequenceNode } from '../../../../shared/ztc-bots/pelago-pipeline-contract'

export function buildRiskTriageBranchRoot(
  roles: Readonly<Record<string, string>>
): PelagoPipelineSequenceNode {
  return {
    id: 'root',
    kind: 'sequence',
    steps: [
      {
        id: 'triage-score',
        kind: 'agent_step',
        title: 'Score Daily Risk Signals',
        botTarget: roles.analyst ?? '$chief',
        executionMode: 'direct_http',
        tier: 'economy',
        specialty: 'speed',
        outputMode: 'json',
        outputKey: 'triage',
        promptTemplate:
          'Analyze incoming daily updates for {{input.topic}} and return strict JSON {"risk": "high" | "normal", "summary": "...", "drivers": []}.'
      },
      {
        id: 'risk-branch',
        kind: 'branch',
        title: 'High-Risk Escalation Branch',
        when: { path: 'prev.risk', op: '=', value: 'high' },
        thenSteps: [
          {
            id: 'chief-escalate',
            kind: 'agent_step',
            title: 'Chief Escalation Plan',
            botTarget: roles.chief ?? '$chief',
            executionMode: 'direct_http',
            tier: 'balanced',
            specialty: 'writing',
            promptTemplate:
              'Draft an urgent 3-bullet mitigation action plan for this high-risk signal: {{steps.triage-score.summary}}',
            sinks: [
              {
                kind: 'upsert_card',
                cardId: 'sop-daily-risk-triage',
                shared: true,
                titleTemplate: 'Daily Risk Triage · HIGH RISK',
                statusTemplate: 'alert',
                markdownTemplate: '{{prev.summary}}',
                tags: ['risk', 'escalation', 'sop']
              },
              {
                kind: 'notify_im',
                titleTemplate: 'High-Risk Triage Alert',
                messageTemplate: '{{prev.summary}}',
                severity: 'critical'
              }
            ]
          }
        ],
        elseSteps: [
          {
            id: 'quiet-digest',
            kind: 'agent_step',
            title: 'Publish Quiet Digest',
            botTarget: roles.analyst ?? '$chief',
            executionMode: 'direct_http',
            tier: 'economy',
            promptTemplate:
              'Write a concise 2-sentence status-normal update from: {{steps.triage-score.summary}}',
            sinks: [
              {
                kind: 'upsert_card',
                cardId: 'sop-daily-risk-triage',
                shared: true,
                titleTemplate: 'Daily Risk Triage · Normal',
                statusTemplate: 'ok',
                markdownTemplate: '{{prev.summary}}',
                tags: ['risk', 'digest', 'sop']
              }
            ]
          }
        ]
      }
    ]
  }
}

export function buildPartnerA2aAuditRoot(
  roles: Readonly<Record<string, string>>
): PelagoPipelineSequenceNode {
  return {
    id: 'root',
    kind: 'sequence',
    steps: [
      {
        id: 'partner-verify-loop',
        kind: 'loop',
        title: 'Partner A2A Grounded Audit Loop',
        maxIterations: 2,
        onExhausted: 'escalate',
        escalateBotTarget: '$chief',
        injectFeedback: true,
        body: [
          {
            id: 'remote-partner-audit',
            kind: 'remote_agent_step',
            title: 'Request Partner A2A Audit',
            peerId: roles.a2aPeer?.trim() || 'a2apeer_partner',
            promptTemplate:
              'Audit the submitted artifact for {{input.topic}} and quote verbatim evidence from the source.',
            verifyAgainstSourcePathTemplate: '{{input.sourceFile}}',
            outputKey: 'partnerAudit'
          },
          {
            id: 'local-grounding-gate',
            kind: 'gate_step',
            title: 'Local 0-Token Grounding Gate (>= 95%)',
            gate: {
              kind: 'grounding',
              minGroundingRate: 0.95,
              maxUngroundedCount: 0,
              requireSchemaValid: true
            },
            onFail: 'loop_continue'
          }
        ]
      },
      {
        id: 'chief-partner-brief',
        kind: 'agent_step',
        title: 'Chief Verified Partner Summary',
        botTarget: roles.chief ?? '$chief',
        executionMode: 'direct_http',
        tier: 'balanced',
        promptTemplate:
          'Summarize the locally verified cross-team partner audit findings into executive takeaways: {{prev.summary}}',
        sinks: [
          {
            kind: 'upsert_card',
            cardId: 'sop-partner-a2a-audit',
            shared: true,
            titleTemplate: 'Verified Partner Audit · {{input.topic}}',
            statusTemplate: 'ok',
            markdownTemplate: '{{prev.summary}}',
            tags: ['a2a', 'grounded', 'sop'],
            attachEvidence: true
          }
        ]
      }
    ]
  }
}

/** Read-only stateless `direct_http` SOP blueprint safe for 1-click Cross-Team A2A Agent Card exposure & Sandbox Eval. */
export function buildA2aReadOnlyBriefRoot(
  roles: Readonly<Record<string, string>>
): PelagoPipelineSequenceNode {
  return {
    id: 'root',
    kind: 'sequence',
    steps: [
      {
        id: 'a2a-brief-draft',
        kind: 'agent_step',
        title: 'Synthesize Read-Only Structured Brief',
        botTarget: roles.analyst ?? '$chief',
        executionMode: 'direct_http',
        tier: 'economy',
        outputMode: 'json',
        outputKey: 'brief',
        promptTemplate:
          'Prepare a concise read-only executive brief on "{{input.topic}}" (context: {{input.context}}). Return strict JSON: {"summary": "...", "keyPoints": ["..."], "confidence": "high|medium|low"}.'
      },
      {
        id: 'a2a-brief-gate',
        kind: 'gate_step',
        title: '0-Token JSON Structure Gate',
        gate: {
          kind: 'json_path',
          condition: { path: 'prev.summary', op: 'exists' },
          requiredKeys: ['summary', 'keyPoints']
        },
        onFail: 'fail'
      }
    ]
  }
}
