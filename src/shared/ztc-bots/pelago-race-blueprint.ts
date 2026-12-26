// Shared AST builder for the `race` parallel-competing SOP blueprint with heterogeneous cross-review judging.
import type { PelagoRoutableTier } from './pelago-model-registry-schema'
import type {
  PelagoPipelineAgentStepNode,
  PelagoPipelineSequenceNode
} from './pelago-pipeline-contract'

export type PelagoRaceCompetitorSpec = {
  id: string
  title: string
  botTarget: string
  tier: PelagoRoutableTier
  modelSpec?: string
  modelFamily?: string
}

export type BuildRaceBlueprintOptions = {
  racerA?: Partial<PelagoRaceCompetitorSpec>
  racerB?: Partial<PelagoRaceCompetitorSpec>
  racerC?: Partial<PelagoRaceCompetitorSpec>
  judgeBotTarget?: string
  judgeTier?: PelagoRoutableTier
  judgeModelSpec?: string
  cardId?: string
  labels?: {
    parallelTitle?: string
    racerATitle?: string
    racerBTitle?: string
    racerCTitle?: string
    judgeTitle?: string
    gateTitle?: string
    cardTitle?: string
  }
}

function makeRacerStep(spec: PelagoRaceCompetitorSpec, outputKey: string): PelagoPipelineAgentStepNode {
  const familyHint = spec.modelFamily ? ` (model family: ${spec.modelFamily})` : ''
  return {
    id: spec.id,
    kind: 'agent_step',
    title: spec.title,
    botTarget: spec.botTarget,
    executionMode: 'delegation',
    personaMode: 'inherit',
    tier: spec.tier,
    ...(spec.modelSpec ? { modelSpec: spec.modelSpec } : {}),
    outputMode: 'text',
    outputKey,
    promptTemplate:
      `Compete independently${familyHint} to produce the cleanest, safest solution for "{{input.task}}". ` +
      'State assumptions, list touched files/tests, and return a concise verifiable proposal.'
  }
}

/**
 * Builds a deterministic `race` parallel-competing SOP blueprint AST:
 * Parallel [Racer A || Racer B (|| Racer C)] -> Heterogeneous Blind Judge (JSON scorecard + Live Card) -> 0-Token Verdict Gate.
 */
export function buildRaceCompetingBlueprintRoot(
  options: BuildRaceBlueprintOptions = {}
): PelagoPipelineSequenceNode {
  const labels = options.labels ?? {}
  const racerA: PelagoRaceCompetitorSpec = {
    id: options.racerA?.id ?? 'racer-a',
    title: options.racerA?.title ?? labels.racerATitle ?? 'Competitor A (Primary Track)',
    botTarget: options.racerA?.botTarget ?? '$chief',
    tier: options.racerA?.tier ?? 'balanced',
    ...(options.racerA?.modelSpec ? { modelSpec: options.racerA.modelSpec } : {}),
    ...(options.racerA?.modelFamily ? { modelFamily: options.racerA.modelFamily } : {})
  }
  const racerB: PelagoRaceCompetitorSpec = {
    id: options.racerB?.id ?? 'racer-b',
    title: options.racerB?.title ?? labels.racerBTitle ?? 'Competitor B (Heterogeneous Challenger)',
    botTarget: options.racerB?.botTarget ?? '$chief',
    tier: options.racerB?.tier ?? 'balanced',
    ...(options.racerB?.modelSpec ? { modelSpec: options.racerB.modelSpec } : {}),
    ...(options.racerB?.modelFamily ? { modelFamily: options.racerB.modelFamily } : {})
  }

  const branches: PelagoPipelineAgentStepNode[] = [
    makeRacerStep(racerA, 'candidateA'),
    makeRacerStep(racerB, 'candidateB')
  ]
  if (options.racerC) {
    branches.push(
      makeRacerStep(
        {
          id: options.racerC.id ?? 'racer-c',
          title: options.racerC.title ?? labels.racerCTitle ?? 'Competitor C (Wildcard Track)',
          botTarget: options.racerC.botTarget ?? '$chief',
          tier: options.racerC.tier ?? 'economy',
          ...(options.racerC.modelSpec ? { modelSpec: options.racerC.modelSpec } : {}),
          ...(options.racerC.modelFamily ? { modelFamily: options.racerC.modelFamily } : {})
        },
        'candidateC'
      )
    )
  }

  const candidateCSection = options.racerC ? '\n\nCandidate C:\n{{steps.racer-c.summary}}' : ''
  const winnerChoices = options.racerC ? '"racer-a" | "racer-b" | "racer-c"' : '"racer-a" | "racer-b"'

  return {
    id: 'root',
    kind: 'sequence',
    steps: [
      {
        id: 'race-parallel',
        kind: 'parallel',
        title: labels.parallelTitle ?? 'Parallel Competing Solutions (Race)',
        joinPolicy: 'best_effort',
        maxConcurrency: branches.length,
        branches
      },
      {
        id: 'race-judge',
        kind: 'agent_step',
        title: labels.judgeTitle ?? 'Heterogeneous Cross-Review Judge',
        botTarget: options.judgeBotTarget ?? '$chief',
        executionMode: 'direct_http',
        tier: options.judgeTier ?? 'frontier',
        ...(options.judgeModelSpec ? { modelSpec: options.judgeModelSpec } : {}),
        outputMode: 'json',
        outputKey: 'verdict',
        promptTemplate:
          'Perform a blind heterogeneous cross-review of the competing solutions for "{{input.task}}". ' +
          'Score correctness, security, edge-case coverage, and maintainability (0-100).\n\n' +
          'Candidate A:\n{{steps.racer-a.summary}}\n\n' +
          `Candidate B:\n{{steps.racer-b.summary}}${candidateCSection}\n\n` +
          `Return strict JSON: {"winner": ${winnerChoices}, "scores": {"racer-a": 0, "racer-b": 0}, "rationale": "...", "mergedSummary": "..."}.`,
        sinks: [
          {
            kind: 'upsert_card',
            cardId: options.cardId ?? 'sop-race-verdict',
            shared: true,
            titleTemplate: labels.cardTitle ?? 'Race Cross-Review Verdict · {{input.task}}',
            statusTemplate: 'ok',
            markdownTemplate: '{{prev.mergedSummary}}',
            tags: ['race', 'heterogeneous-review', 'sop']
          }
        ]
      },
      {
        id: 'race-verdict-gate',
        kind: 'gate_step',
        title: labels.gateTitle ?? '0-Token Race Verdict Schema Gate',
        gate: {
          kind: 'json_path',
          condition: { path: 'steps.race-judge.winner', op: 'exists' },
          requiredKeys: ['steps.race-judge.winner', 'steps.race-judge.rationale']
        },
        onFail: 'fail'
      }
    ]
  }
}
