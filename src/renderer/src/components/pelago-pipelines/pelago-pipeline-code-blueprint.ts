// Pure AST builder for the built-in Code, Parallel Review & Fix Loop SOP blueprint.
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type { PelagoPipelineSequenceNode } from '../../../../shared/ztc-bots/pelago-pipeline-contract'

export function buildCodeReviewLoopRoot(
  roles: Readonly<Record<string, string>>,
  t: Translate = translate
): PelagoPipelineSequenceNode {
  return {
    id: 'root',
    kind: 'sequence',
    steps: [
      {
        id: 'fix-loop',
        kind: 'loop',
        title: t('pelago.pipelines.bp.code.loopTitle', 'Build-Verify-Fix Loop'),
        maxIterations: 3,
        onExhausted: 'escalate',
        escalateBotTarget: '$chief',
        injectFeedback: true,
        body: [
          {
            id: 'builder-step',
            kind: 'agent_step',
            title: t('pelago.pipelines.bp.code.builderTitle', 'Implement & Fix in Isolated Workspace'),
            botTarget: roles.builder ?? '$chief',
            executionMode: 'delegation',
            personaMode: 'inherit',
            tier: 'frontier',
            specialty: 'coding',
            outputMode: 'json',
            outputKey: 'build',
            promptTemplate: t(
              'pelago.pipelines.bp.code.builderPrompt',
              'Workspace: {{workspace.name}} (branch/mode: {{workspace.branch}}, path: {{workspace.path}}).\nImplement task: {{input.task}}.\nVerification test command preference: {{input.testCommand}} (auto detects workspace stack).\nPrevious test/review feedback (if any): {{loop.feedback}}\nEdit files directly in this isolated workspace, run verification checks to confirm, and return JSON {"summary": "...", "filesChanged": ["..."]}.'
            )
          },
          {
            id: 'test-gate',
            kind: 'gate_step',
            title: t('pelago.pipelines.bp.code.testGateTitle', '0-Token Automated Test Check'),
            gate: {
              kind: 'shell',
              command: 'auto',
              commandMode: 'auto_test',
              commandOverrideInputKey: 'testCommand',
              expectedExitCode: 0,
              timeoutMs: 90_000
            },
            onFail: 'loop_continue',
            feedbackTemplate: t(
              'pelago.pipelines.bp.code.testGateFeedback',
              'Automated check command failed in the isolated workspace. Inspect the error output and fix all failing tests before review.'
            )
          },
          {
            id: 'parallel-verify',
            kind: 'parallel',
            title: t('pelago.pipelines.bp.code.parallelTitle', 'Parallel Diff Review & Security Audit'),
            joinPolicy: 'all',
            branches: [
              {
                id: 'qa-review',
                kind: 'agent_step',
                title: t('pelago.pipelines.bp.code.qaTitle', 'QA Diff Review'),
                botTarget: roles.reviewer ?? '$chief',
                executionMode: 'direct_http',
                personaMode: 'inherit',
                tier: 'balanced',
                specialty: 'debugging',
                outputMode: 'json',
                outputKey: 'qaReview',
                promptTemplate: t(
                  'pelago.pipelines.bp.code.qaPrompt',
                  'Review the REAL code diff for task "{{input.task}}" on branch/mode {{workspace.branch}}.\nChanged files:\n{{steps.builder-step.codeDelivery.changedFilesSummary}}\n\nDiff:\n{{steps.builder-step.codeDelivery.diffPreview}}\n\nBuilder summary: {{steps.builder-step.summary}}\nAutomated check: {{steps.test-gate.reason}}\nReturn strict JSON: {"ok": boolean, "score": 0-100, "summary": "..."}.'
                )
              },
              {
                id: 'sec-audit',
                kind: 'agent_step',
                title: t('pelago.pipelines.bp.code.secTitle', 'Security & Regression Audit'),
                botTarget: roles.reviewer ?? '$chief',
                executionMode: 'direct_http',
                personaMode: 'inherit',
                tier: 'economy',
                specialty: 'debugging',
                outputMode: 'json',
                outputKey: 'secAudit',
                promptTemplate: t(
                  'pelago.pipelines.bp.code.secPrompt',
                  'Audit the REAL diff on branch/mode {{workspace.branch}} for security vulnerabilities, secret leaks, or regressions.\nChanged files:\n{{steps.builder-step.codeDelivery.changedFilesSummary}}\n\nDiff:\n{{steps.builder-step.codeDelivery.diffPreview}}\nReturn strict JSON: {"ok": boolean, "risks": ["..."]}.'
                )
              }
            ]
          },
          {
            id: 'quality-gate',
            kind: 'gate_step',
            title: t('pelago.pipelines.bp.code.gateTitle', '0-Token QA + Security Gate'),
            gate: {
              kind: 'json_path',
              condition: {
                all: [
                  { path: 'steps.qa-review.ok', op: '=', value: true },
                  { path: 'steps.qa-review.score', op: '>=', value: 85 },
                  { path: 'steps.sec-audit.ok', op: '=', value: true }
                ]
              }
            },
            onFail: 'loop_continue',
            feedbackTemplate: t(
              'pelago.pipelines.bp.code.qualityGateFeedback',
              'Review gate rejected changes. QA feedback: {{steps.qa-review.summary}} | Security risks: {{steps.sec-audit.risks}}'
            )
          }
        ]
      },
      {
        id: 'publish-code-summary',
        kind: 'agent_step',
        title: t('pelago.pipelines.bp.code.publishTitle', 'Publish Code Delivery Summary'),
        botTarget: roles.reviewer ?? '$chief',
        executionMode: 'direct_http',
        tier: 'economy',
        outputMode: 'text',
        promptTemplate: t(
          'pelago.pipelines.bp.code.publishPrompt',
          'Write a crisp delivery brief for "{{input.task}}" in workspace {{workspace.name}} ({{workspace.branch}}).\nTest gate: {{steps.test-gate.reason}}\nChanged files:\n{{steps.builder-step.codeDelivery.changedFilesSummary}}\nQA review: {{steps.qa-review.summary}}'
        ),
        sinks: [
          {
            kind: 'upsert_card',
            cardId: 'sop-code-review-delivery',
            shared: true,
            titleTemplate: t('pelago.pipelines.bp.code.cardTitle', 'Code Delivery · {{workspace.name}}'),
            subtitleTemplate: '{{workspace.branch}}',
            statusTemplate: 'ok',
            markdownTemplate: '{{prev.summary}}',
            tags: ['sop', 'code-review']
          }
        ]
      }
    ]
  }
}
