// Pure AST builders for the 4 built-in Pelago SOP Pipeline Blueprints.
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type { PelagoPipelineSequenceNode } from '../../../../shared/ztc-bots/pelago-pipeline-contract'

export function buildResearchVerifyCardRoot(
  roles: Readonly<Record<string, string>>,
  t: Translate = translate
): PelagoPipelineSequenceNode {
  return {
    id: 'root',
    kind: 'sequence',
    steps: [
      {
        id: 'grounded-loop',
        kind: 'loop',
        title: t('pelago.pipelines.bp.research.loopTitle', 'Grounded Research Loop'),
        maxIterations: 2,
        onExhausted: 'escalate',
        injectFeedback: true,
        body: [
          {
            id: 'scout-extract',
            kind: 'agent_step',
            title: t('pelago.pipelines.bp.research.extractTitle', 'Extract Grounded Facts'),
            botTarget: roles.scout ?? '$chief',
            executionMode: 'auto',
            tier: 'balanced',
            specialty: 'long_context',
            outputMode: 'verified_artifact',
            outputKey: 'research',
            promptTemplate: t(
              'pelago.pipelines.bp.research.extractPrompt',
              'Analyze the source material for {{input.topic}} and produce strictly source-grounded findings. {{loop.feedback}}'
            ),
            extractConfig: {
              textTemplate: '{{input.sourceText}}',
              filePathTemplate: '{{input.filePath}}',
              instructions: t(
                'pelago.pipelines.bp.research.extractInstructions',
                'Extract key findings, metrics, and dates verbatim from the source. {{loop.feedback}}'
              ),
              classes: ['metric', 'finding', 'date', 'risk'],
              groundingPolicy: 'annotate',
              passes: 1
            }
          },
          {
            id: 'grounding-gate',
            kind: 'gate_step',
            title: t('pelago.pipelines.bp.research.gateTitle', '0-Token Grounding Gate (>= 90%)'),
            gate: {
              kind: 'grounding',
              minGroundingRate: 0.9,
              maxUngroundedCount: 0,
              requireSchemaValid: true
            },
            onFail: 'loop_continue'
          }
        ]
      },
      {
        id: 'publish-briefing',
        kind: 'agent_step',
        title: t('pelago.pipelines.bp.research.publishTitle', 'Publish Grounded Briefing'),
        botTarget: roles.scout ?? '$chief',
        executionMode: 'direct_http',
        tier: 'economy',
        outputMode: 'text',
        promptTemplate: t(
          'pelago.pipelines.bp.research.publishPrompt',
          'Write a crisp executive briefing based ONLY on these verified findings: {{prev.summary}}'
        ),
        sinks: [
          {
            kind: 'upsert_card',
            cardId: 'sop-grounded-briefing',
            shared: true,
            titleTemplate: t(
              'pelago.pipelines.bp.research.cardTitle',
              'Grounded Briefing · {{input.topic}}'
            ),
            statusTemplate: 'ok',
            markdownTemplate: '{{prev.summary}}',
            tags: ['sop', 'grounded'],
            attachEvidence: true
          }
        ]
      }
    ]
  }
}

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
            title: t('pelago.pipelines.bp.code.builderTitle', 'Implement & Fix in Isolated Branch'),
            botTarget: roles.builder ?? '$chief',
            executionMode: 'delegation',
            personaMode: 'inherit',
            tier: 'frontier',
            specialty: 'coding',
            outputMode: 'json',
            outputKey: 'build',
            promptTemplate: t(
              'pelago.pipelines.bp.code.builderPrompt',
              'Workspace: {{workspace.name}} (branch: {{workspace.branch}}, path: {{workspace.path}}).\nImplement task: {{input.task}}.\nPrevious test/review feedback (if any): {{loop.feedback}}\nEdit files directly in this isolated branch, run tests to confirm, and return JSON {"summary": "...", "filesChanged": ["..."]}.'
            )
          },
          {
            id: 'test-gate',
            kind: 'gate_step',
            title: t('pelago.pipelines.bp.code.testGateTitle', '0-Token Test & Build Check'),
            gate: {
              kind: 'shell',
              command: 'npm test',
              expectedExitCode: 0,
              timeoutMs: 60_000
            },
            onFail: 'loop_continue',
            feedbackTemplate: t(
              'pelago.pipelines.bp.code.testGateFeedback',
              'Automated check command failed in the isolated branch. Inspect the error output and fix all failing tests before review.'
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
                  'Review the REAL code diff for task "{{input.task}}" on branch {{workspace.branch}}.\nChanged files:\n{{steps.builder-step.codeDelivery.changedFilesSummary}}\n\nGit diff:\n{{steps.builder-step.codeDelivery.diffPreview}}\n\nBuilder summary: {{steps.builder-step.summary}}\nAutomated check: {{steps.test-gate.reason}}\nReturn strict JSON: {"ok": boolean, "score": 0-100, "summary": "..."}.'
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
                  'Audit the REAL git diff on branch {{workspace.branch}} for security vulnerabilities, secret leaks, or regressions.\nChanged files:\n{{steps.builder-step.codeDelivery.changedFilesSummary}}\n\nGit diff:\n{{steps.builder-step.codeDelivery.diffPreview}}\nReturn strict JSON: {"ok": boolean, "risks": ["..."]}.'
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
      }
    ]
  }
}

export function buildMultiSourceBriefingRoot(
  roles: Readonly<Record<string, string>>,
  t: Translate = translate
): PelagoPipelineSequenceNode {
  return {
    id: 'root',
    kind: 'sequence',
    steps: [
      {
        id: 'parallel-scouts',
        kind: 'parallel',
        title: t('pelago.pipelines.bp.briefing.parallelTitle', 'Parallel Economy Scouts'),
        joinPolicy: 'best_effort',
        branches: [
          {
            id: 'scout-a',
            kind: 'agent_step',
            title: t('pelago.pipelines.bp.briefing.scoutATitle', 'Scout Source A'),
            botTarget: roles.scoutA ?? '$chief',
            executionMode: 'direct_http',
            tier: 'economy',
            specialty: 'speed',
            promptTemplate: t(
              'pelago.pipelines.bp.briefing.scoutAPrompt',
              'Summarize top updates for Channel A on {{input.topic}}.'
            )
          },
          {
            id: 'scout-b',
            kind: 'agent_step',
            title: t('pelago.pipelines.bp.briefing.scoutBTitle', 'Scout Source B'),
            botTarget: roles.scoutB ?? '$chief',
            executionMode: 'direct_http',
            tier: 'economy',
            specialty: 'speed',
            promptTemplate: t(
              'pelago.pipelines.bp.briefing.scoutBPrompt',
              'Summarize top updates for Channel B on {{input.topic}}.'
            )
          }
        ]
      },
      {
        id: 'coverage-gate',
        kind: 'gate_step',
        title: t('pelago.pipelines.bp.briefing.gateTitle', '0-Token Coverage Gate (>= 2 branches)'),
        gate: {
          kind: 'json_path',
          condition: { path: 'steps.parallel-scouts.completedBranches', op: '>=', value: 2 }
        },
        onFail: 'pause'
      },
      {
        id: 'chief-synthesis',
        kind: 'agent_step',
        title: t('pelago.pipelines.bp.briefing.synthesisTitle', 'Chief Editor Synthesis'),
        botTarget: roles.editor ?? '$chief',
        executionMode: 'direct_http',
        tier: 'balanced',
        specialty: 'writing',
        promptTemplate: t(
          'pelago.pipelines.bp.briefing.synthesisPrompt',
          'Synthesize these parallel reports into 3 crisp executive takeaways:\nA: {{steps.scout-a.summary}}\nB: {{steps.scout-b.summary}}'
        ),
        sinks: [
          {
            kind: 'upsert_card',
            cardId: 'sop-daily-briefing',
            shared: true,
            titleTemplate: t(
              'pelago.pipelines.bp.briefing.cardTitle',
              'Daily Multi-Source Briefing'
            ),
            statusTemplate: 'ok',
            markdownTemplate: '{{prev.summary}}',
            tags: ['briefing', 'sop']
          },
          {
            kind: 'append_memory',
            scope: 'shared',
            factTemplate: '{{prev.summary}}',
            linkArtifact: true
          }
        ]
      }
    ]
  }
}

export { buildExtractAuditAlertRoot } from './pelago-pipeline-v019-blueprints'
