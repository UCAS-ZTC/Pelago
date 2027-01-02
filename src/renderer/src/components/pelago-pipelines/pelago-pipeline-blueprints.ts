// 7 One-Click SOP Pipeline Blueprints with automatic host-roster role matching.
import type { Translate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDepartmentAccent } from '../../../../shared/ztc-bots/pelago-department-schema'
import { findChiefBot } from '../../../../shared/ztc-bots/pelago-org-tree'
import type {
  PelagoPipelineSchedule,
  PelagoPipelineSequenceNode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  buildCodeReviewLoopRoot,
  buildExtractAuditAlertRoot,
  buildMultiSourceBriefingRoot,
  buildResearchVerifyCardRoot
} from './pelago-pipeline-blueprint-builders'
import {
  buildA2aReadOnlyBriefRoot,
  buildPartnerA2aAuditRoot,
  buildRiskTriageBranchRoot
} from './pelago-pipeline-v019-blueprints'
import { PELAGO_RACE_PIPELINE_BLUEPRINT } from './pelago-pipeline-race-blueprint'

export type PelagoPipelineBlueprintRoleSlot = {
  slotId: string
  labelKey: string
  labelFallback: string
  preferredKeywords: readonly string[]
  fallbackSelector: string
}

export type PelagoPipelineBlueprint = {
  id: string
  accentToken: PelagoDepartmentAccent
  titleKey: string
  titleFallback: string
  summaryKey: string
  summaryFallback: string
  flowPreviewKey: string
  flowPreviewFallback: string
  hasShellGate: boolean
  /** True when the blueprint requires an active project workspace (Git repo or local folder) on deploy/run. */
  requiresWorkspace?: boolean
  /** True when the blueprint invokes an external A2A peer that must be bound on deploy. */
  requiresA2aPeer?: boolean
  /** Optional disarmed schedule template pre-populated when deploying the blueprint (always enabled: false for zero-idle). */
  defaultSchedule?: PelagoPipelineSchedule
  /** Optional initial defaultState pre-populated when deploying the blueprint. */
  defaultState?: Record<string, unknown>
  roles: readonly PelagoPipelineBlueprintRoleSlot[]
  buildRootNode: (
    roleTargets: Readonly<Record<string, string>>,
    t?: Translate
  ) => PelagoPipelineSequenceNode
}

export const PELAGO_PIPELINE_BLUEPRINTS: readonly PelagoPipelineBlueprint[] = [
  {
    id: 'research-verify-card',
    accentToken: 'chart-4',
    titleKey: 'pelago.pipelines.bpResearchTitle',
    titleFallback: 'Research brief with sources',
    summaryKey: 'pelago.pipelines.bpResearchSummary',
    summaryFallback:
      'An employee finds material (or uses your file) and backs every conclusion with a quote from it. If a source is missing, the step is redone once, then the run pauses for you. The brief appears on Home.',
    flowPreviewKey: 'pelago.pipelines.bpResearchFlow',
    flowPreviewFallback: 'Find material → Check sources → Write the brief',
    hasShellGate: false,
    defaultState: {
      topic: 'Weekly Product & Market Developments',
      sourceText: '',
      filePath: ''
    },
    roles: [
      {
        slotId: 'scout',
        labelKey: 'pelago.pipelines.roleScout',
        labelFallback: 'Researcher',
        preferredKeywords: ['research', 'scout', 'analyst', '情报', '调研', '分析'],
        fallbackSelector: '$chief'
      }
    ],
    buildRootNode: buildResearchVerifyCardRoot
  },
  {
    id: 'code-review-loop',
    accentToken: 'chart-1',
    titleKey: 'pelago.pipelines.bpCodeTitle',
    titleFallback: 'Write, test and check code',
    summaryKey: 'pelago.pipelines.bpCodeSummary',
    summaryFallback:
      'One employee changes a separate copy of the code and runs the tests. A reviewer then checks quality and safety. Failed work goes back with comments, up to 3 rounds, then the run pauses for you.',
    flowPreviewKey: 'pelago.pipelines.bpCodeFlow',
    flowPreviewFallback: 'Change code → Run tests → Check quality and safety → Redo or finish',
    hasShellGate: true,
    requiresWorkspace: true,
    defaultState: {
      task: 'Implement the requested change and ensure unit tests pass.',
      testCommand: 'auto'
    },
    roles: [
      {
        slotId: 'builder',
        labelKey: 'pelago.pipelines.roleBuilder',
        labelFallback: 'Developer',
        preferredKeywords: ['code', 'dev', 'engineer', 'build', '研发', '开发', '控制'],
        fallbackSelector: '$chief'
      },
      {
        slotId: 'reviewer',
        labelKey: 'pelago.pipelines.roleReviewer',
        labelFallback: 'Reviewer',
        preferredKeywords: ['qa', 'review', 'test', 'audit', '测试', '审查', '质检'],
        fallbackSelector: '$chief'
      }
    ],
    buildRootNode: buildCodeReviewLoopRoot
  },
  {
    id: 'multi-source-briefing',
    accentToken: 'chart-3',
    titleKey: 'pelago.pipelines.bpBriefingTitle',
    titleFallback: 'Gather from several places into one brief',
    summaryKey: 'pelago.pipelines.bpBriefingSummary',
    summaryFallback:
      'Two employees gather news from different sources at the same time. The Chief of Staff turns it into one brief on Home and saves it to the shared memory. If one source fails, the run pauses for you.',
    flowPreviewKey: 'pelago.pipelines.bpBriefingFlow',
    flowPreviewFallback: 'Gather separately → Check both are done → Write the brief → Save to shared memory',
    hasShellGate: false,
    defaultState: {
      topic: 'AI Agent Industry & Product Releases',
      channelA: 'Industry & Competitor Releases',
      channelB: 'Community & Developer Feedback'
    },
    roles: [
      {
        slotId: 'scoutA',
        labelKey: 'pelago.pipelines.roleScoutA',
        labelFallback: 'Researcher for source 1',
        preferredKeywords: ['x', 'twitter', 'social', '运营', '社媒'],
        fallbackSelector: '$chief'
      },
      {
        slotId: 'scoutB',
        labelKey: 'pelago.pipelines.roleScoutB',
        labelFallback: 'Researcher for source 2',
        preferredKeywords: ['小红书', 'red', 'content', '内容', '增长'],
        fallbackSelector: '$chief'
      },
      {
        slotId: 'editor',
        labelKey: 'pelago.pipelines.roleEditor',
        labelFallback: 'Brief writer',
        preferredKeywords: ['chief', '幕僚', '助理', '主编'],
        fallbackSelector: '$chief'
      }
    ],
    buildRootNode: buildMultiSourceBriefingRoot
  },
  {
    id: 'extract-audit-alert',
    accentToken: 'chart-2',
    titleKey: 'pelago.pipelines.bpAuditTitle',
    titleFallback: 'Check figures and list anything unusual',
    summaryKey: 'pelago.pipelines.bpAuditSummaryV2',
    summaryFallback:
      'An employee pulls out figures and anything unusual, and checks each one against the source. You approve before it is published on Home. If Feishu or Telegram is connected, it is sent there too.',
    flowPreviewKey: 'pelago.pipelines.bpAuditFlowV2',
    flowPreviewFallback:
      'Pull out figures → Check the source → You approve → Publish on Home',
    hasShellGate: false,
    defaultState: {
      topic: 'Key Metrics & Regression Audit',
      sourceText: '',
      filePath: ''
    },
    roles: [
      {
        slotId: 'analyst',
        labelKey: 'pelago.pipelines.roleAnalyst',
        labelFallback: 'Analyst',
        preferredKeywords: ['data', 'analyst', 'finance', 'metric', '数据', '财务', '分析'],
        fallbackSelector: '$chief'
      }
    ],
    buildRootNode: buildExtractAuditAlertRoot
  },
  {
    id: 'risk-triage-branch',
    accentToken: 'chart-5',
    titleKey: 'pelago.pipelines.bpRiskBranchTitle',
    titleFallback: 'Weekday risk check',
    summaryKey: 'pelago.pipelines.bpRiskBranchSummary',
    summaryFallback:
      'An employee looks for risks. If the risk is high, the Chief of Staff writes a plan and alerts you. If all is well, you only get a short note on Home. Turn on its schedule to run it every weekday at 09:00.',
    flowPreviewKey: 'pelago.pipelines.bpRiskBranchFlow',
    flowPreviewFallback:
      'Check risks → High: plan and alert. Normal: short note',
    hasShellGate: false,
    defaultState: {
      topic: 'Daily Operations & Release Risk Check'
    },
    defaultSchedule: { enabled: false, cron: '@weekdays', skipIfRunning: true },
    roles: [
      {
        slotId: 'analyst',
        labelKey: 'pelago.pipelines.roleAnalyst',
        labelFallback: 'Analyst',
        preferredKeywords: ['data', 'analyst', 'risk', 'ops', '数据', '风控', '分析'],
        fallbackSelector: '$chief'
      },
      {
        slotId: 'chief',
        labelKey: 'pelago.pipelines.roleChief',
        labelFallback: 'Chief of Staff',
        preferredKeywords: ['chief', '幕僚', '助理', '总管'],
        fallbackSelector: '$chief'
      }
    ],
    buildRootNode: buildRiskTriageBranchRoot
  },
  {
    id: 'partner-a2a-audit',
    accentToken: 'chart-1',
    titleKey: 'pelago.pipelines.bpPartnerA2aTitle',
    titleFallback: 'Ask a partner team to check',
    summaryKey: 'pelago.pipelines.bpPartnerA2aSummary',
    summaryFallback:
      'A partner team’s AI employee does the check. Pelago then checks its sources again on this computer and publishes the result on Home only if they hold up. Connect the partner team first.',
    flowPreviewKey: 'pelago.pipelines.bpPartnerA2aFlow',
    flowPreviewFallback: 'Send to the partner team → Check sources here → Publish the brief',
    hasShellGate: false,
    requiresA2aPeer: true,
    defaultState: {
      topic: 'Cross-Team Deliverable Audit',
      sourceFile: '',
      sourceText: '',
      context: ''
    },
    roles: [
      {
        slotId: 'chief',
        labelKey: 'pelago.pipelines.roleChief',
        labelFallback: 'Chief of Staff',
        preferredKeywords: ['chief', 'audit', '幕僚', '审查', '助理'],
        fallbackSelector: '$chief'
      }
    ],
    buildRootNode: buildPartnerA2aAuditRoot
  },
  {
    id: 'a2a-readonly-brief',
    accentToken: 'chart-2',
    titleKey: 'pelago.pipelines.bpA2aReadOnlyTitle',
    titleFallback: 'Let partner teams ask you questions',
    summaryKey: 'pelago.pipelines.bpA2aReadOnlySummary',
    summaryFallback:
      'A small service that only answers questions and never changes files. After creating it, open it to partner teams under Integrations, Cross-Team A2A.',
    flowPreviewKey: 'pelago.pipelines.bpA2aReadOnlyFlow',
    flowPreviewFallback: 'Receive a question → Write an answer → Check it is complete',
    hasShellGate: false,
    defaultState: {
      topic: 'Executive Status Brief',
      context: ''
    },
    roles: [
      {
        slotId: 'analyst',
        labelKey: 'pelago.pipelines.roleAnalyst',
        labelFallback: 'Analyst',
        preferredKeywords: ['analyst', 'research', 'chief', '分析', '调研', '幕僚'],
        fallbackSelector: '$chief'
      }
    ],
    buildRootNode: buildA2aReadOnlyBriefRoot
  },
  PELAGO_RACE_PIPELINE_BLUEPRINT
]

/** Auto-matches blueprint role slots to active bots on the current host, falling back to `$chief`. */
export function matchBlueprintRolesToBots(
  blueprint: PelagoPipelineBlueprint,
  bots: readonly Bot[]
): Record<string, string> {
  const active = bots.filter((b) => !b.paused)
  const chief = findChiefBot(active, { activeOnly: true })
  const used = new Set<string>()
  const result: Record<string, string> = {}

  for (const slot of blueprint.roles) {
    const matched = active.find((bot) => {
      if (used.has(bot.id) && active.length > 1) {
        return false
      }
      const hay = `${bot.name} ${bot.org?.title ?? ''} ${bot.org?.department ?? ''}`.toLowerCase()
      return slot.preferredKeywords.some((kw) => hay.includes(kw.toLowerCase()))
    })
    if (matched) {
      used.add(matched.id)
      result[slot.slotId] = matched.id
    } else if (chief) {
      result[slot.slotId] = '$chief'
    } else if (active[0]) {
      result[slot.slotId] = active[0].id
    } else {
      result[slot.slotId] = slot.fallbackSelector
    }
  }
  return result
}
