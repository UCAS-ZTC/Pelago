// Built-in `race` parallel-competing SOP blueprint descriptor for the Pelago Pipelines Blueprints Strip.
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { buildRaceCompetingBlueprintRoot } from '../../../../shared/ztc-bots/pelago-race-blueprint'
import type { PelagoPipelineBlueprint } from './pelago-pipeline-blueprints'

export const PELAGO_RACE_PIPELINE_BLUEPRINT: PelagoPipelineBlueprint = {
  id: 'parallel-race-review',
  accentToken: 'chart-5',
  titleKey: 'raceBlueprint.title',
  titleFallback: 'Two employees compete, the better answer wins',
  summaryKey: 'raceBlueprint.summary',
  summaryFallback:
    'Two employees do the same task with AI models of different levels. A third employee scores both without knowing who wrote them, picks the better one and puts a summary on Home.',
  flowPreviewKey: 'raceBlueprint.flow',
  flowPreviewFallback: 'Both do the task → Scored without names → Result published',
  hasShellGate: false,
  defaultState: {
    task: 'Design and implement the optimal solution with clear trade-offs and tests.'
  },
  roles: [
    {
      slotId: 'racerA',
      labelKey: 'raceBlueprint.roleRacerA',
      labelFallback: 'First employee',
      preferredKeywords: ['code', 'dev', 'engineer', '研发', '开发'],
      fallbackSelector: '$chief'
    },
    {
      slotId: 'racerB',
      labelKey: 'raceBlueprint.roleRacerB',
      labelFallback: 'Second employee',
      preferredKeywords: ['architect', 'analyst', 'backend', '架构', '分析'],
      fallbackSelector: '$chief'
    },
    {
      slotId: 'judge',
      labelKey: 'raceBlueprint.roleJudge',
      labelFallback: 'Judge',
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
        parallelTitle: t('raceBlueprint.parallelTitle', 'Both do the task'),
        racerATitle: t('raceBlueprint.racerATitle', 'First answer'),
        racerBTitle: t('raceBlueprint.racerBTitle', 'Second answer'),
        judgeTitle: t('raceBlueprint.judgeTitle', 'Score without names'),
        gateTitle: t('raceBlueprint.gateTitle', 'Check the scores are complete'),
        publishTitle: t('raceBlueprint.publishTitle', 'Publish the result'),
        cardTitle: t('raceBlueprint.cardTitle', 'Which answer is better · {{input.task}}')
      }
    })
}
