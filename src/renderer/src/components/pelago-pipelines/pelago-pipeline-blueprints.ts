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
    titleFallback: 'Research & Grounded Briefing',
    summaryKey: 'pelago.pipelines.bpResearchSummary',
    summaryFallback:
      'Extracts source-grounded claims, bounces ungrounded items at 0 tokens (max 2x), and publishes a Briefing Live Card with Evidence badge.',
    flowPreviewKey: 'pelago.pipelines.bpResearchFlow',
    flowPreviewFallback: 'Auto-Gather (if needed) → Scout (extract_grounded) → 0-Token Gate >= 90% ↻2 → Live Card',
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
      'Builder edits code in an isolated branch, a 0-token shell test gate runs checks, parallel QA + Security review the real diff, and failures auto-rework up to 3 times.',
    flowPreviewKey: 'pelago.pipelines.bpCodeFlow',
    flowPreviewFallback: 'Isolated Branch/Snapshot → Auto Test Gate → Parallel [QA Diff || Sec Audit] → Gate ↻3',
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
    flowPreviewFallback: 'Parallel Tool-Capable Scouts → Coverage Gate → Chief Editor → Card + Memory',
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
    summaryKey: 'pelago.pipelines.bpAuditSummaryV2',
    summaryFallback:
      'Zero-hallucination numeric extraction with strict 0-ungrounded gate (max 2x), Founder sign-off, live audit summary card, and optional IM alert.',
    flowPreviewKey: 'pelago.pipelines.bpAuditFlowV2',
    flowPreviewFallback:
      'Auto-Gather → Analyst (extract_grounded) → Zero-Ungrounded Gate ↻2 → Approval → Card + IM',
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
        labelFallback: 'Data Analyst',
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
    titleFallback: 'Weekday Risk-Triage Branch Briefing',
    summaryKey: 'pelago.pipelines.bpRiskBranchSummary',
    summaryFallback:
      'Scores daily risk signals and routes via a 0-token branch: high risk triggers Chief escalation + IM alert; normal publishes a quiet digest.',
    flowPreviewKey: 'pelago.pipelines.bpRiskBranchFlow',
    flowPreviewFallback:
      '@weekdays · Risk Score → 0-Token Branch ? [High → Chief + IM | Normal → Digest]',
    hasShellGate: false,
    defaultState: {
      topic: 'Daily Operations & Release Risk Check'
    },
    defaultSchedule: { enabled: false, cron: '@weekdays', skipIfRunning: true },
    roles: [
      {
        slotId: 'analyst',
        labelKey: 'pelago.pipelines.roleAnalyst',
        labelFallback: 'Data Analyst',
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
    titleFallback: 'Cross-Team A2A Partner Audit',
    summaryKey: 'pelago.pipelines.bpPartnerA2aSummary',
    summaryFallback:
      'Delegates an audit to a remote A2A peer, verifies returned claims locally at 0 tokens (>= 95% grounded), and publishes a verified brief.',
    flowPreviewKey: 'pelago.pipelines.bpPartnerA2aFlow',
    flowPreviewFallback: 'Remote A2A Peer → Local 0-Token Grounding >= 95% ↻2 → Verified Brief',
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
    titleFallback: 'Cross-Team A2A Read-Only Skill',
    summaryKey: 'pelago.pipelines.bpA2aReadOnlySummary',
    summaryFallback:
      'Stateless Direct HTTP brief with 0-token JSON structure gate and zero side effects — ready for 1-click A2A Agent Card exposure and Sandbox Eval.',
    flowPreviewKey: 'pelago.pipelines.bpA2aReadOnlyFlow',
    flowPreviewFallback: 'Analyst (direct_http JSON) → 0-Token Structure Gate → A2A Ready',
    hasShellGate: false,
    defaultState: {
      topic: 'Executive Status Brief',
      context: ''
    },
    roles: [
      {
        slotId: 'analyst',
        labelKey: 'pelago.pipelines.roleAnalyst',
        labelFallback: 'Data Analyst',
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
