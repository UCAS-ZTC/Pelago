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
        title: t('pelago.pipelines.bp.audit.gatherBranchTitle', 'Collect figures if none were given'),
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
            title: t('pelago.pipelines.bp.audit.gatherTitle', 'Collect figures and anything unusual'),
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
        title: t('pelago.pipelines.bp.audit.loopTitle', 'Pull out figures and check the source'),
        maxIterations: 2,
        onExhausted: 'escalate',
        injectFeedback: true,
        body: [
          {
            id: 'analyst-extract',
            kind: 'agent_step',
            title: t('pelago.pipelines.bp.audit.extractTitle', 'Pull out figures'),
            botTarget: roles.analyst ?? '$chief',
            executionMode: 'direct_http',
            tier: 'balanced',
            outputMode: 'verified_artifact',
            outputKey: 'audit',
            promptTemplate: t('pelago.pipelines.bp.audit.extractPrompt', 'Find the key figures about "{{input.topic}}" in the source, and anything that looks wrong. Quote each one word for word. {{loop.feedback}}'),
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
            title: t('pelago.pipelines.bp.audit.gateTitle', 'Every figure must match the source'),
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
        title: t('pelago.pipelines.bp.audit.signoffTitle', 'Wait for your approval'),
        gate: {
          kind: 'human_approval',
          title: t('pelago.pipelines.bp.audit.approvalTitle', 'Publish this figure check?'),
          promptTemplate: t('pelago.pipelines.bp.audit.approvalPrompt', 'Verified audit summary ready: {{prev.summary}}'),
          timeoutMs: 86_400_000
        },
        onFail: 'pause'
      },
      {
        id: 'publish-audit-alert',
        kind: 'agent_step',
        title: t('pelago.pipelines.bp.audit.publishTitle', 'Publish the result and notify'),
        botTarget: roles.analyst ?? '$chief',
        executionMode: 'direct_http',
        tier: 'economy',
        outputMode: 'json',
        promptTemplate: t('pelago.pipelines.bp.audit.publishPrompt', 'These figures were checked against the source and approved: {{prev.summary}}\nWrite the result for the owner of the company. Return strict JSON {"status": "warn" | "ok", "summary": "..."}: "warn" when anything looks wrong, else "ok". "summary" is plain Markdown for a reader without technical knowledge: first the conclusion in one sentence, then a table of the figures, then what looks wrong (or that nothing does). No code and no technical words in it.'),
        sinks: [
          {
            kind: 'upsert_card',
            cardId: 'sop-grounded-audit',
            shared: true,
            titleTemplate: t('pelago.pipelines.bp.audit.cardTitle', 'Figure check result'),
            statusTemplate: '{{prev.status}}',
            markdownTemplate: '{{prev.summary}}',
            tags: ['audit', 'grounded', 'sop'],
            attachEvidence: true
          },
          {
            kind: 'notify_im',
            titleTemplate: t('pelago.pipelines.bp.audit.imTitle', 'Figure check notice'),
            messageTemplate: '{{prev.summary}}',
            severity: 'warning'
          }
        ]
      }
    ]
  }
}
