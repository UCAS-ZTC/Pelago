// Built-in `race` parallel-competing SOP blueprint descriptor for the Pelago Pipelines Blueprints Strip.
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { buildRaceCompetingBlueprintRoot } from '../../../../shared/ztc-bots/pelago-race-blueprint'
import type { PelagoPipelineBlueprint } from './pelago-pipeline-blueprints'

export const PELAGO_RACE_PIPELINE_BLUEPRINT: PelagoPipelineBlueprint = {
  id: 'parallel-race-review',
  accentToken: 'chart-5',
  titleKey: 'raceBlueprint.title',
  titleFallback: 'Parallel Race & Heterogeneous Review',
  summaryKey: 'raceBlueprint.summary',
  summaryFallback:
    'Dispatches competing tracks in parallel across heterogeneous model families, then a blind cross-review judge scores and publishes the winner.',
  flowPreviewKey: 'raceBlueprint.flow',
  flowPreviewFallback:
    'Parallel [Racer A || Racer B] -> Blind Heterogeneous Judge -> 0-Token Verdict Gate -> Live Card',
  hasShellGate: false,
  defaultState: {
    task: 'Design and implement the optimal solution with clear trade-offs and tests.'
  },
  roles: [
    {
      slotId: 'racerA',
      labelKey: 'raceBlueprint.roleRacerA',
      labelFallback: 'Competitor A',
      preferredKeywords: ['code', 'dev', 'engineer', '研发', '开发'],
      fallbackSelector: '$chief'
    },
    {
      slotId: 'racerB',
      labelKey: 'raceBlueprint.roleRacerB',
      labelFallback: 'Competitor B',
      preferredKeywords: ['architect', 'analyst', 'backend', '架构', '分析'],
      fallbackSelector: '$chief'
    },
    {
      slotId: 'judge',
      labelKey: 'raceBlueprint.roleJudge',
      labelFallback: 'Cross-Review Judge',
      preferredKeywords: ['qa', 'review', 'chief', 'audit', '审查', '质检', '幕僚'],
      fallbackSelector: '$chief'
    }
  ],
  buildRootNode: (roleTargets: Readonly<Record<string, string>>, t: Translate = translate) =>
    buildRaceCompetingBlueprintRoot({
      racerA: {
        botTarget: roleTargets.racerA ?? '$chief',
        tier: 'balanced',
        specialty: 'coding',
        modelFamily: 'primary-balanced'
      },
      racerB: {
        botTarget: roleTargets.racerB ?? '$chief',
        tier: 'frontier',
        specialty: 'reasoning',
        modelFamily: 'challenger-frontier'
      },
      judgeBotTarget: roleTargets.judge ?? '$chief',
      judgeTier: 'frontier',
      labels: {
        parallelTitle: t('raceBlueprint.parallelTitle', 'Parallel Competing Solutions (Race)'),
        racerATitle: t('raceBlueprint.racerATitle', 'Competitor A (Primary Track)'),
        racerBTitle: t('raceBlueprint.racerBTitle', 'Competitor B (Heterogeneous Challenger)'),
        judgeTitle: t('raceBlueprint.judgeTitle', 'Heterogeneous Cross-Review Judge'),
        gateTitle: t('raceBlueprint.gateTitle', '0-Token Race Verdict Schema Gate'),
        publishTitle: t('raceBlueprint.publishTitle', 'Publish Verified Race Verdict Card'),
        cardTitle: t('raceBlueprint.cardTitle', 'Race Cross-Review Verdict · {{input.task}}')
      }
    })
}
