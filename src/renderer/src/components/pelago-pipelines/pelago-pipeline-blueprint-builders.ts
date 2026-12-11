// Pure AST builders for the 4 built-in Pelago SOP Pipeline Blueprints.
import type { PelagoPipelineSequenceNode } from '../../../../shared/ztc-bots/pelago-pipeline-contract'

export function buildResearchVerifyCardRoot(
  roles: Readonly<Record<string, string>>
): PelagoPipelineSequenceNode {
  return {
    id: 'root',
    kind: 'sequence',
    steps: [
      {
        id: 'grounded-loop',
        kind: 'loop',
        title: 'Grounded Research Loop',
        maxIterations: 2,
        onExhausted: 'escalate',
        injectFeedback: true,
        body: [
          {
            id: 'scout-extract',
            kind: 'agent_step',
            title: 'Extract Grounded Facts',
            botTarget: roles.scout ?? '$chief',
            executionMode: 'auto',
            tier: 'balanced',
            specialty: 'long_context',
            outputMode: 'verified_artifact',
            outputKey: 'research',
            promptTemplate:
              'Analyze the source material for {{input.topic}} and produce strictly source-grounded findings. {{loop.feedback}}',
            extractConfig: {
              textTemplate: '{{input.sourceText}}',
              filePathTemplate: '{{input.filePath}}',
              instructions:
                'Extract key findings, metrics, and dates verbatim from the source. {{loop.feedback}}',
              classes: ['metric', 'finding', 'date', 'risk'],
              groundingPolicy: 'annotate',
              passes: 1
            }
          },
          {
            id: 'grounding-gate',
            kind: 'gate_step',
            title: '0-Token Grounding Gate (>= 90%)',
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
        title: 'Publish Grounded Briefing',
        botTarget: roles.scout ?? '$chief',
        executionMode: 'direct_http',
        tier: 'economy',
        outputMode: 'text',
        promptTemplate:
          'Write a crisp executive briefing based ONLY on these verified findings: {{prev.summary}}',
        sinks: [
          {
            kind: 'upsert_card',
            cardId: 'sop-grounded-briefing',
            shared: true,
            titleTemplate: 'Grounded Briefing · {{input.topic}}',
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
  roles: Readonly<Record<string, string>>
): PelagoPipelineSequenceNode {
  return {
    id: 'root',
    kind: 'sequence',
    steps: [
      {
        id: 'fix-loop',
        kind: 'loop',
        title: 'Build-Verify-Fix Loop',
        maxIterations: 3,
        onExhausted: 'escalate',
        escalateBotTarget: '$chief',
        injectFeedback: true,
        body: [
          {
            id: 'builder-step',
            kind: 'agent_step',
            title: 'Implement & Fix',
            botTarget: roles.builder ?? '$chief',
            executionMode: 'delegation',
            tier: 'frontier',
            specialty: 'coding',
            outputMode: 'json',
            outputKey: 'build',
            promptTemplate:
              'Implement task: {{input.task}}. Previous gate/review feedback (if any): {{loop.feedback}}'
          },
          {
            id: 'parallel-verify',
            kind: 'parallel',
            title: 'Parallel Review & Risk Audit',
            joinPolicy: 'all',
            branches: [
              {
                id: 'qa-review',
                kind: 'agent_step',
                title: 'QA Code Review',
                botTarget: roles.reviewer ?? '$chief',
                executionMode: 'direct_http',
                tier: 'balanced',
                specialty: 'debugging',
                outputMode: 'json',
                promptTemplate:
                  'Review changes and return JSON {"ok": boolean, "score": 0-100, "summary": "..."}: {{prev.summary}}'
              },
              {
                id: 'sec-audit',
                kind: 'agent_step',
                title: 'Security & Regression Check',
                botTarget: roles.reviewer ?? '$chief',
                executionMode: 'direct_http',
                tier: 'economy',
                outputMode: 'json',
                promptTemplate:
                  'Check security boundaries and regressions; return JSON {"ok": boolean, "risks": []}: {{prev.summary}}'
              }
            ]
          },
          {
            id: 'quality-gate',
            kind: 'gate_step',
            title: '0-Token Score >= 90 Gate',
            gate: {
              kind: 'json_path',
              condition: {
                all: [
                  { path: 'steps.qa-review.ok', op: '=', value: true },
                  { path: 'steps.qa-review.score', op: '>=', value: 90 }
                ]
              }
            },
            onFail: 'loop_continue'
          }
        ]
      }
    ]
  }
}

export function buildMultiSourceBriefingRoot(
  roles: Readonly<Record<string, string>>
): PelagoPipelineSequenceNode {
  return {
    id: 'root',
    kind: 'sequence',
    steps: [
      {
        id: 'parallel-scouts',
        kind: 'parallel',
        title: 'Parallel Economy Scouts',
        joinPolicy: 'best_effort',
        branches: [
          {
            id: 'scout-a',
            kind: 'agent_step',
            title: 'Scout Source A',
            botTarget: roles.scoutA ?? '$chief',
            executionMode: 'direct_http',
            tier: 'economy',
            specialty: 'speed',
            promptTemplate: 'Summarize top updates for Channel A on {{input.topic}}.'
          },
          {
            id: 'scout-b',
            kind: 'agent_step',
            title: 'Scout Source B',
            botTarget: roles.scoutB ?? '$chief',
            executionMode: 'direct_http',
            tier: 'economy',
            specialty: 'speed',
            promptTemplate: 'Summarize top updates for Channel B on {{input.topic}}.'
          }
        ]
      },
      {
        id: 'coverage-gate',
        kind: 'gate_step',
        title: '0-Token Coverage Gate (>= 2 branches)',
        gate: {
          kind: 'json_path',
          condition: { path: 'steps.parallel-scouts.completedBranches', op: '>=', value: 2 }
        },
        onFail: 'pause'
      },
      {
        id: 'chief-synthesis',
        kind: 'agent_step',
        title: 'Chief Editor Synthesis',
        botTarget: roles.editor ?? '$chief',
        executionMode: 'direct_http',
        tier: 'balanced',
        specialty: 'writing',
        promptTemplate:
          'Synthesize these parallel reports into 3 crisp executive takeaways:\nA: {{steps.scout-a.summary}}\nB: {{steps.scout-b.summary}}',
        sinks: [
          {
            kind: 'upsert_card',
            cardId: 'sop-daily-briefing',
            shared: true,
            titleTemplate: 'Daily Multi-Source Briefing',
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

export function buildExtractAuditAlertRoot(
  roles: Readonly<Record<string, string>>
): PelagoPipelineSequenceNode {
  return {
    id: 'root',
    kind: 'sequence',
    steps: [
      {
        id: 'audit-loop',
        kind: 'loop',
        title: 'Strict Numeric Audit Loop',
        maxIterations: 2,
        onExhausted: 'escalate',
        injectFeedback: true,
        body: [
          {
            id: 'analyst-extract',
            kind: 'agent_step',
            title: 'Grounded Metric Extraction',
            botTarget: roles.analyst ?? '$chief',
            executionMode: 'auto',
            tier: 'balanced',
            outputMode: 'verified_artifact',
            outputKey: 'audit',
            promptTemplate: 'Audit metrics in source document. {{loop.feedback}}',
            extractConfig: {
              textTemplate: '{{input.sourceText}}',
              filePathTemplate: '{{input.filePath}}',
              instructions:
                'Extract exact numbers, rates, and anomalies verbatim without rounding. {{loop.feedback}}',
              classes: ['kpi', 'anomaly', 'currency', 'percent'],
              groundingPolicy: 'strict',
              passes: 1
            }
          },
          {
            id: 'zero-ungrounded-gate',
            kind: 'gate_step',
            title: '0-Token Strict Zero-Ungrounded Gate',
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
        title: 'Founder Sign-off (Desktop / IM)',
        gate: {
          kind: 'human_approval',
          title: 'Approve Grounded Audit Publication',
          promptTemplate: 'Verified audit summary ready: {{prev.summary}}'
        },
        onFail: 'pause'
      }
    ]
  }
}
