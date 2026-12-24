// Pure AST builder for the built-in Grounded Data Audit & Regression Alert SOP blueprint.
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type { PelagoPipelineSequenceNode } from '../../../../shared/ztc-bots/pelago-pipeline-contract'

export function buildExtractAuditAlertRoot(
  roles: Readonly<Record<string, string>>,
  t: Translate = translate
): PelagoPipelineSequenceNode {
  return {
    id: 'root',
    kind: 'sequence',
    steps: [
      {
        id: 'audit-gather-if-missing',
        kind: 'branch',
        title: t('pelago.pipelines.bp.audit.gatherBranchTitle', 'Gather Primary Metrics When No Source Provided'),
        when: {
          all: [
            { any: [{ path: 'input.filePath', op: '!exists' }, { path: 'input.filePath', op: '=', value: '' }] },
            { any: [{ path: 'input.sourceText', op: '!exists' }, { path: 'input.sourceText', op: '=', value: '' }] }
          ]
        },
        thenSteps: [
          {
            id: 'analyst-gather',
            kind: 'agent_step',
            title: t('pelago.pipelines.bp.audit.gatherTitle', 'Gather Numeric Source Data'),
            botTarget: roles.analyst ?? '$chief',
            executionMode: 'delegation',
            personaMode: 'inherit',
            tier: 'balanced',
            outputMode: 'text',
            outputKey: 'gatheredAuditSource',
            promptTemplate: t(
              'pelago.pipelines.bp.audit.gatherPrompt',
              'Use your available workspace/card/web tools to collect primary numeric metrics and anomalies for "{{input.topic}}". Include exact figures and labels verbatim.'
            )
          }
        ]
      },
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
            promptTemplate: t('pelago.pipelines.bp.audit.extractPrompt', 'Audit metrics in source document for {{input.topic}}. {{loop.feedback}}'),
            extractConfig: {
              textTemplate: '{{input.sourceText}}{{steps.analyst-gather.summary}}',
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
          promptTemplate: t('pelago.pipelines.bp.audit.approvalPrompt', 'Verified audit summary ready: {{prev.summary}}'),
          timeoutMs: 86_400_000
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
        outputMode: 'json',
        promptTemplate: t('pelago.pipelines.bp.audit.publishPrompt', 'Summarize the approved grounded numeric audit findings and any flagged anomalies concisely: {{prev.summary}}. Return strict JSON {"status": "warn" | "ok", "summary": "..."}.'),
        sinks: [
          {
            kind: 'upsert_card',
            cardId: 'sop-grounded-audit',
            shared: true,
            titleTemplate: t('pelago.pipelines.bp.audit.cardTitle', 'Grounded Data Audit Summary'),
            statusTemplate: '{{prev.status}}',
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
