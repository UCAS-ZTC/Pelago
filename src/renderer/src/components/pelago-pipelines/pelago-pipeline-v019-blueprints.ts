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
        title: t('pelago.pipelines.bp.risk.scoreTitle', 'Score Daily Risk Signals'),
        botTarget: roles.analyst ?? '$chief',
        executionMode: 'direct_http',
        tier: 'economy',
        specialty: 'speed',
        outputMode: 'json',
        outputKey: 'triage',
        promptTemplate: t('pelago.pipelines.bp.risk.scorePrompt', 'Analyze incoming daily updates for {{input.topic}} and return strict JSON {"risk": "high" | "normal", "summary": "...", "drivers": []}.')
      },
      {
        id: 'risk-branch',
        kind: 'branch',
        title: t('pelago.pipelines.bp.risk.branchTitle', 'High-Risk Escalation Branch'),
        when: { path: 'prev.risk', op: '=', value: 'high' },
        thenSteps: [
          {
            id: 'chief-escalate',
            kind: 'agent_step',
            title: t('pelago.pipelines.bp.risk.escalateTitle', 'Chief Escalation Plan'),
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
                titleTemplate: t('pelago.pipelines.bp.risk.highCardTitle', 'Daily Risk Triage · HIGH RISK'),
                statusTemplate: 'alert',
                markdownTemplate: '{{prev.summary}}',
                tags: ['risk', 'escalation', 'sop']
              },
              {
                kind: 'notify_im',
                titleTemplate: t('pelago.pipelines.bp.risk.imTitle', 'High-Risk Triage Alert'),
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
            title: t('pelago.pipelines.bp.risk.digestTitle', 'Publish Quiet Digest'),
            botTarget: roles.analyst ?? '$chief',
            executionMode: 'direct_http',
            tier: 'economy',
            promptTemplate: t('pelago.pipelines.bp.risk.digestPrompt', 'Write a concise 2-sentence status-normal update from: {{steps.triage-score.summary}}'),
            sinks: [
              {
                kind: 'upsert_card',
                cardId: 'sop-daily-risk-triage',
                shared: true,
                titleTemplate: t('pelago.pipelines.bp.risk.normalCardTitle', 'Daily Risk Triage · Normal'),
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
        id: 'partner-verify-loop',
        kind: 'loop',
        title: t('pelago.pipelines.bp.partnerA2a.loopTitle', 'Partner A2A Grounded Audit Loop'),
        maxIterations: 2,
        onExhausted: 'escalate',
        escalateBotTarget: '$chief',
        injectFeedback: true,
        body: [
          {
            id: 'remote-partner-audit',
            kind: 'remote_agent_step',
            title: t('pelago.pipelines.bp.partnerA2a.remoteTitle', 'Request Partner A2A Audit'),
            peerId: roles.a2aPeer?.trim() || 'a2apeer_partner',
            promptTemplate: t('pelago.pipelines.bp.partnerA2a.remotePrompt', 'Audit the submitted artifact for {{input.topic}} and quote verbatim evidence from the source.'),
            verifyAgainstSourcePathTemplate: '{{input.sourceFile}}',
            outputKey: 'partnerAudit'
          },
          {
            id: 'local-grounding-gate',
            kind: 'gate_step',
            title: t('pelago.pipelines.bp.partnerA2a.gateTitle', 'Local 0-Token Grounding Gate (>= 95%)'),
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
        title: t('pelago.pipelines.bp.partnerA2a.briefTitle', 'Chief Verified Partner Summary'),
        botTarget: roles.chief ?? '$chief',
        executionMode: 'direct_http',
        tier: 'balanced',
        promptTemplate: t('pelago.pipelines.bp.partnerA2a.briefPrompt', 'Summarize the locally verified cross-team partner audit findings into executive takeaways: {{prev.summary}}'),
        sinks: [
          {
            kind: 'upsert_card',
            cardId: 'sop-partner-a2a-audit',
            shared: true,
            titleTemplate: t('pelago.pipelines.bp.partnerA2a.cardTitle', 'Verified Partner Audit · {{input.topic}}'),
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
        title: t('pelago.pipelines.bp.a2aReadOnly.draftTitle', 'Synthesize Read-Only Structured Brief'),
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
        title: t('pelago.pipelines.bp.a2aReadOnly.gateTitle', '0-Token JSON Structure Gate'),
        gate: {
          kind: 'json_path',
          condition: { path: 'prev.summary', op: 'exists' },
          requiredKeys: ['prev.summary', 'prev.keyPoints']
        },
        onFail: 'fail'
      }
    ]
  }
}

/** Grounded numeric audit loop + Founder sign-off + live audit summary card + optional IM alert. */
export function buildExtractAuditAlertRoot(
  roles: Readonly<Record<string, string>>,
  t: Translate = translate
): PelagoPipelineSequenceNode {
  return {
    id: 'root',
    kind: 'sequence',
    steps: [
      {
        id: 'audit-loop',
        kind: 'loop',
        title: t('pelago.pipelines.bp.audit.loopTitle', 'Strict Numeric Audit Loop'),
        maxIterations: 2,
        onExhausted: 'escalate',
        injectFeedback: true,
        body: [
          {
            id: 'analyst-extract',
            kind: 'agent_step',
            title: t('pelago.pipelines.bp.audit.extractTitle', 'Grounded Metric Extraction'),
            botTarget: roles.analyst ?? '$chief',
            executionMode: 'auto',
            tier: 'balanced',
            outputMode: 'verified_artifact',
            outputKey: 'audit',
            promptTemplate: t('pelago.pipelines.bp.audit.extractPrompt', 'Audit metrics in source document. {{loop.feedback}}'),
            extractConfig: {
              textTemplate: '{{input.sourceText}}',
              filePathTemplate: '{{input.filePath}}',
              instructions: t('pelago.pipelines.bp.audit.extractInstructions', 'Extract exact numbers, rates, and anomalies verbatim without rounding. {{loop.feedback}}'),
              classes: ['kpi', 'anomaly', 'currency', 'percent'],
              groundingPolicy: 'strict',
              passes: 1
            }
          },
          {
            id: 'zero-ungrounded-gate',
            kind: 'gate_step',
            title: t('pelago.pipelines.bp.audit.gateTitle', '0-Token Strict Zero-Ungrounded Gate'),
            gate: {
              kind: 'grounding',
              minGroundingRate: 1,
              maxUngroundedCount: 0,
              requireSchemaValid: true,
              requiredVerdict: 'verified'
            },
            onFail: 'loop_continue'
          }
        ]
      },
      {
        id: 'owner-signoff',
        kind: 'gate_step',
        title: t('pelago.pipelines.bp.audit.signoffTitle', 'Founder Sign-off (Desktop / IM)'),
        gate: {
          kind: 'human_approval',
          title: t('pelago.pipelines.bp.audit.approvalTitle', 'Approve Grounded Audit Publication'),
          promptTemplate: t('pelago.pipelines.bp.audit.approvalPrompt', 'Verified audit summary ready: {{prev.summary}}')
        },
        onFail: 'pause'
      },
      {
        id: 'publish-audit-alert',
        kind: 'agent_step',
        title: t('pelago.pipelines.bp.audit.publishTitle', 'Publish Audit Summary & Alert'),
        botTarget: roles.analyst ?? '$chief',
        executionMode: 'direct_http',
        tier: 'economy',
        promptTemplate: t('pelago.pipelines.bp.audit.publishPrompt', 'Summarize the approved grounded numeric audit findings and any flagged anomalies concisely: {{prev.summary}}'),
        sinks: [
          {
            kind: 'upsert_card',
            cardId: 'sop-grounded-audit',
            shared: true,
            titleTemplate: t('pelago.pipelines.bp.audit.cardTitle', 'Grounded Data Audit Summary'),
            statusTemplate: 'ok',
            markdownTemplate: '{{prev.summary}}',
            tags: ['audit', 'grounded', 'sop'],
            attachEvidence: true
          },
          {
            kind: 'notify_im',
            titleTemplate: t('pelago.pipelines.bp.audit.imTitle', 'Grounded Data Audit Alert'),
            messageTemplate: '{{prev.summary}}',
            severity: 'warning'
          }
        ]
      }
    ]
  }
}
