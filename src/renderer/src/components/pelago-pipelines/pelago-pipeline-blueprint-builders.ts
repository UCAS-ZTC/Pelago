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
        id: 'gather-if-missing',
        kind: 'branch',
        title: t('pelago.pipelines.bp.research.gatherBranchTitle', 'Gather Primary Material When No Source Provided'),
        when: {
          all: [
            { any: [{ path: 'input.filePath', op: '!exists' }, { path: 'input.filePath', op: '=', value: '' }] },
            { any: [{ path: 'input.sourceText', op: '!exists' }, { path: 'input.sourceText', op: '=', value: '' }] }
          ]
        },
        thenSteps: [
          {
            id: 'scout-gather',
            kind: 'agent_step',
            title: t('pelago.pipelines.bp.research.gatherTitle', 'Gather Verifiable Source Notes'),
            botTarget: roles.scout ?? '$chief',
            executionMode: 'delegation',
            personaMode: 'inherit',
            tier: 'balanced',
            specialty: 'long_context',
            outputMode: 'text',
            outputKey: 'gatheredSource',
            promptTemplate: t(
              'pelago.pipelines.bp.research.gatherPrompt',
              'Use your available workspace/web tools to research "{{input.topic}}". Return a dense, factual source dossier containing concrete numbers, dates, and exact quotes that downstream grounded extraction can cite verbatim.'
            )
          }
        ]
      },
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
              textTemplate: '{{input.sourceText}}{{steps.scout-gather.summary}}',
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

export { buildCodeReviewLoopRoot } from './pelago-pipeline-code-blueprint'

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
            executionMode: 'delegation',
            personaMode: 'inherit',
            tier: 'economy',
            specialty: 'speed',
            promptTemplate: t(
              'pelago.pipelines.bp.briefing.scoutAPrompt',
              'Use your available web/workspace/memory tools to gather real, current updates for channel "{{input.channelA}}" on topic "{{input.topic}}". Cite concrete sources and facts.'
            )
          },
          {
            id: 'scout-b',
            kind: 'agent_step',
            title: t('pelago.pipelines.bp.briefing.scoutBTitle', 'Scout Source B'),
            botTarget: roles.scoutB ?? '$chief',
            executionMode: 'delegation',
            personaMode: 'inherit',
            tier: 'economy',
            specialty: 'speed',
            promptTemplate: t(
              'pelago.pipelines.bp.briefing.scoutBPrompt',
              'Use your available web/workspace/memory tools to gather real, current updates for channel "{{input.channelB}}" on topic "{{input.topic}}". Cite concrete sources and facts.'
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
