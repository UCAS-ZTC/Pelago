// Pure AST builders for v0.1.9 built-in SOP blueprints (Risk-Triage Branch, A2A Partner Audit, A2A Read-Only Brief, and Grounded Data Audit).
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type { PelagoPipelineSequenceNode } from '../../../../shared/ztc-bots/pelago-pipeline-contract'

export function buildRiskTriageBranchRoot(
  roles: Readonly<Record<string, string>>,
  t: Translate = translate
): PelagoPipelineSequenceNode {
  return {
    id: 'root',
    kind: 'sequence',
    steps: [
      {
        id: 'triage-score',
        kind: 'agent_step',
        title: t('pelago.pipelines.bp.risk.scoreTitle', 'Look for risks today'),
        botTarget: roles.analyst ?? '$chief',
        executionMode: 'delegation',
        personaMode: 'inherit',
        tier: 'economy',
        specialty: 'speed',
        outputMode: 'json',
        outputKey: 'triage',
        promptTemplate: t('pelago.pipelines.bp.risk.scorePrompt', 'Use your available workspace, card, memory, or web tools to inspect real operational risk signals for "{{input.topic}}" and return strict JSON {"risk": "high" | "normal", "summary": "...", "drivers": ["..."]}.')
      },
      {
        id: 'triage-schema-gate',
        kind: 'gate_step',
        title: t('pelago.pipelines.bp.risk.schemaGateTitle', 'Check the result is complete'),
        gate: {
          kind: 'json_path',
          condition: { path: 'steps.triage-score.risk', op: 'in', value: ['high', 'normal'] },
          requiredKeys: ['steps.triage-score.risk', 'steps.triage-score.summary']
        },
        onFail: 'fail'
      },
      {
        id: 'risk-branch',
        kind: 'branch',
        title: t('pelago.pipelines.bp.risk.branchTitle', 'Act on the level of risk'),
        when: { path: 'steps.triage-score.risk', op: '=', value: 'high' },
        thenSteps: [
          {
            id: 'chief-escalate',
            kind: 'agent_step',
            title: t('pelago.pipelines.bp.risk.escalateTitle', 'Chief of Staff writes a plan'),
            botTarget: roles.chief ?? '$chief',
            executionMode: 'direct_http',
            tier: 'balanced',
            specialty: 'writing',
            promptTemplate: t('pelago.pipelines.bp.risk.escalatePrompt', 'Draft an urgent 3-bullet mitigation action plan for this high-risk signal: {{steps.triage-score.summary}}'),
            sinks: [
              {
                kind: 'upsert_card',
                cardId: 'sop-daily-risk-triage',
                shared: true,
                titleTemplate: t('pelago.pipelines.bp.risk.highCardTitle', 'Daily risk check · High risk'),
                statusTemplate: 'error',
                markdownTemplate: '{{prev.summary}}',
                tags: ['risk', 'escalation', 'sop']
              },
              {
                kind: 'notify_im',
                titleTemplate: t('pelago.pipelines.bp.risk.imTitle', 'High risk found'),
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
            title: t('pelago.pipelines.bp.risk.digestTitle', 'Leave a short note'),
            botTarget: roles.analyst ?? '$chief',
            executionMode: 'direct_http',
            tier: 'economy',
            promptTemplate: t('pelago.pipelines.bp.risk.digestPrompt', 'Write a concise 2-sentence status-normal update from: {{steps.triage-score.summary}}'),
            sinks: [
              {
                kind: 'upsert_card',
                cardId: 'sop-daily-risk-triage',
                shared: true,
                titleTemplate: t('pelago.pipelines.bp.risk.normalCardTitle', 'Daily risk check · Normal'),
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
  roles: Readonly<Record<string, string>>,
  t: Translate = translate
): PelagoPipelineSequenceNode {
  return {
    id: 'root',
    kind: 'sequence',
    steps: [
      {
        id: 'partner-gather-if-missing',
        kind: 'branch',
        title: t('pelago.pipelines.bp.partnerA2a.gatherBranchTitle', 'Prepare material if none was given'),
        when: {
          all: [
            { any: [{ path: 'input.sourceFile', op: '!exists' }, { path: 'input.sourceFile', op: '=', value: '' }] },
            { any: [{ path: 'input.sourceText', op: '!exists' }, { path: 'input.sourceText', op: '=', value: '' }] }
          ]
        },
        thenSteps: [
          {
            id: 'partner-source-gather',
            kind: 'agent_step',
            title: t('pelago.pipelines.bp.partnerA2a.gatherTitle', 'Prepare the material to check'),
            botTarget: roles.chief ?? '$chief',
            executionMode: 'delegation',
            personaMode: 'inherit',
            tier: 'balanced',
            outputMode: 'text',
            outputKey: 'partnerSource',
            promptTemplate: t(
              'pelago.pipelines.bp.partnerA2a.gatherPrompt',
              'Use your available workspace/card/memory tools to compile a factual source excerpt for "{{input.topic}}" (context: {{input.context}}) so the remote partner A2A peer can audit and quote it verbatim.'
            )
          }
        ]
      },
      {
        id: 'partner-verify-loop',
        kind: 'loop',
        title: t('pelago.pipelines.bp.partnerA2a.loopTitle', 'Partner check, then source check'),
        maxIterations: 2,
        onExhausted: 'escalate',
        escalateBotTarget: '$chief',
        injectFeedback: true,
        body: [
          {
            id: 'remote-partner-audit',
            kind: 'remote_agent_step',
            title: t('pelago.pipelines.bp.partnerA2a.remoteTitle', 'Send to the partner team'),
            peerId: roles.a2aPeer?.trim() || 'a2apeer_partner',
            promptTemplate: t('pelago.pipelines.bp.partnerA2a.remotePrompt', 'Check the submitted material about "{{input.topic}}" (context: {{input.context}}), and quote the evidence word for word from the source excerpt. {{loop.feedback}}'),
            inputTemplate: {
              topic: '{{input.topic}}',
              context: '{{input.context}}',
              sourceText: '{{input.sourceText}}{{steps.partner-source-gather.summary}}'
            },
            verifyAgainstSourcePathTemplate: '{{input.sourceFile}}',
            outputKey: 'partnerAudit'
          },
          {
            id: 'local-grounding-gate',
            kind: 'gate_step',
            title: t('pelago.pipelines.bp.partnerA2a.gateTitle', 'Check sources on this computer'),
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
        title: t('pelago.pipelines.bp.partnerA2a.briefTitle', 'Chief of Staff writes the summary'),
        botTarget: roles.chief ?? '$chief',
        executionMode: 'direct_http',
        tier: 'balanced',
        promptTemplate: t('pelago.pipelines.bp.partnerA2a.briefPrompt', 'Summarize the locally verified cross-team partner audit findings into executive takeaways: {{prev.summary}}'),
        sinks: [
          {
            kind: 'upsert_card',
            cardId: 'sop-partner-a2a-audit',
            shared: true,
            titleTemplate: t('pelago.pipelines.bp.partnerA2a.cardTitle', 'Partner check result · {{input.topic}}'),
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
  roles: Readonly<Record<string, string>>,
  t: Translate = translate
): PelagoPipelineSequenceNode {
  return {
    id: 'root',
    kind: 'sequence',
    steps: [
      {
        id: 'a2a-brief-draft',
        kind: 'agent_step',
        title: t('pelago.pipelines.bp.a2aReadOnly.draftTitle', 'Write the answer'),
        botTarget: roles.analyst ?? '$chief',
        executionMode: 'direct_http',
        personaMode: 'stateless',
        tier: 'economy',
        outputMode: 'json',
        outputKey: 'brief',
        promptTemplate: t('pelago.pipelines.bp.a2aReadOnly.draftPrompt', 'Prepare a concise read-only executive brief on "{{input.topic}}". Additional context (optional): {{input.context}}\nReturn strict JSON: {"summary": "...", "keyPoints": ["..."], "confidence": "high|medium|low"}.')
      },
      {
        id: 'a2a-brief-gate',
        kind: 'gate_step',
        title: t('pelago.pipelines.bp.a2aReadOnly.gateTitle', 'Check the answer is complete'),
        gate: {
          kind: 'json_path',
          condition: { path: 'prev.summary', op: 'exists' },
          requiredKeys: ['prev.summary', 'prev.keyPoints', 'prev.confidence']
        },
        onFail: 'fail'
      }
    ]
  }
}

export { buildExtractAuditAlertRoot } from './pelago-pipeline-audit-blueprint'
