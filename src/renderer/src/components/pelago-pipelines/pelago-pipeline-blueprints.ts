// 4 One-Click SOP Pipeline Blueprints with automatic host-roster role matching.
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDepartmentAccent } from '../../../../shared/ztc-bots/pelago-department-schema'
import { findChiefBot } from '../../../../shared/ztc-bots/pelago-org-tree'
import type { PelagoPipelineSequenceNode } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  buildCodeReviewLoopRoot,
  buildExtractAuditAlertRoot,
  buildMultiSourceBriefingRoot,
  buildResearchVerifyCardRoot
} from './pelago-pipeline-blueprint-builders'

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
  roles: readonly PelagoPipelineBlueprintRoleSlot[]
  buildRootNode: (roleTargets: Readonly<Record<string, string>>) => PelagoPipelineSequenceNode
}

export const PELAGO_PIPELINE_BLUEPRINTS: readonly PelagoPipelineBlueprint[] = [
  {
    id: 'research-verify-card',
    accentToken: 'chart-4',
    titleKey: 'pelago.pipelines.bpResearchTitle',
    titleFallback: 'Research & Grounded Briefing',
    summaryKey: 'pelago.pipelines.bpResearchSummary',
    summaryFallback:
      'Extracts source-grounded claims, bounces ungrounded items at 0 tokens (max 2x), and publishes a Briefing Live Card with Evidence badge.',
    flowPreviewKey: 'pelago.pipelines.bpResearchFlow',
    flowPreviewFallback: 'Scout (extract_grounded) → 0-Token Gate >= 90% ↻2 → Live Card + Evidence',
    hasShellGate: false,
    roles: [
      {
        slotId: 'scout',
        labelKey: 'pelago.pipelines.roleScout',
        labelFallback: 'Research Scout',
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
    titleFallback: 'Code, Parallel Review & Fix Loop',
    summaryKey: 'pelago.pipelines.bpCodeSummary',
    summaryFallback:
      'Builder implements changes, parallel QA + 0-token gate verify quality, auto-reworks up to 3 iterations, and escalates to Chief on exhaustion.',
    flowPreviewKey: 'pelago.pipelines.bpCodeFlow',
    flowPreviewFallback: 'Builder → Parallel [QA Review || Static Check] → 0-Token Gate ↻3',
    hasShellGate: false,
    roles: [
      {
        slotId: 'builder',
        labelKey: 'pelago.pipelines.roleBuilder',
        labelFallback: 'Builder Engineer',
        preferredKeywords: ['code', 'dev', 'engineer', 'build', '研发', '开发', '控制'],
        fallbackSelector: '$chief'
      },
      {
        slotId: 'reviewer',
        labelKey: 'pelago.pipelines.roleReviewer',
        labelFallback: 'QA Reviewer',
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
    titleFallback: 'Multi-Source Briefing → Shared Brain',
    summaryKey: 'pelago.pipelines.bpBriefingSummary',
    summaryFallback:
      'Parallel economy scouts gather updates simultaneously, pass a 0-token coverage gate, then Chief Editor synthesizes to Live Card & Shared Brain.',
    flowPreviewKey: 'pelago.pipelines.bpBriefingFlow',
    flowPreviewFallback: 'Parallel Economy Scouts → Coverage Gate → Chief Editor → Card + Memory',
    hasShellGate: false,
    roles: [
      {
        slotId: 'scoutA',
        labelKey: 'pelago.pipelines.roleScoutA',
        labelFallback: 'Channel Scout A',
        preferredKeywords: ['x', 'twitter', 'social', '运营', '社媒'],
        fallbackSelector: '$chief'
      },
      {
        slotId: 'scoutB',
        labelKey: 'pelago.pipelines.roleScoutB',
        labelFallback: 'Channel Scout B',
        preferredKeywords: ['小红书', 'red', 'content', '内容', '增长'],
        fallbackSelector: '$chief'
      },
      {
        slotId: 'editor',
        labelKey: 'pelago.pipelines.roleEditor',
        labelFallback: 'Chief Editor',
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
    titleFallback: 'Grounded Data Audit & Regression Alert',
    summaryKey: 'pelago.pipelines.bpAuditSummary',
    summaryFallback:
      'Zero-hallucination numeric extraction with strict 0-ungrounded gate (max 2x), human sign-off option, and instant IM regression alerts.',
    flowPreviewKey: 'pelago.pipelines.bpAuditFlow',
    flowPreviewFallback: 'Analyst (extract_grounded) → Zero-Ungrounded Gate ↻2 → Founder Approval',
    hasShellGate: false,
    roles: [
      {
        slotId: 'analyst',
        labelKey: 'pelago.pipelines.roleAnalyst',
        labelFallback: 'Data Analyst',
        preferredKeywords: ['data', 'analyst', 'finance', 'metric', '数据', '财务', '分析'],
        fallbackSelector: '$chief'
      }
    ],
    buildRootNode: buildExtractAuditAlertRoot
  }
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
