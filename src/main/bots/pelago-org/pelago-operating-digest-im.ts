// Localized IM Markdown formatter for Pelago AI executive operating briefings.
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type {
  PelagoDigestPeriod,
  PelagoOperatingDigestStats
} from '../../../shared/ztc-bots/pelago-operating-digest'
import { formatImBriefingReply, sanitizeImInlineText } from '../../im-bridge/im-bridge-command-format'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'

export function formatOperatingDigestImMarkdown(args: {
  period: PelagoDigestPeriod
  stats: PelagoOperatingDigestStats
  degraded: boolean
  aiNarrative: string | null
  authorName: string | null
  fallbackNote: string | null
  pendingProposals: readonly PelagoGovernanceProposalRecord[]
  secrets: readonly string[]
  locale?: 'en' | 'zh' | 'zh-Hant'
}): string {
  const locale = args.locale ?? 'en'
  const parts: string[] = []
  if (args.aiNarrative?.trim()) {
    const baseTitle =
      locale === 'zh'
        ? args.period === 'weekly'
          ? 'Pelago 7 天 AI 经营简报'
          : 'Pelago 每日 AI 经营简报'
        : locale === 'zh-Hant'
          ? args.period === 'weekly'
            ? 'Pelago 7 天 AI 經營簡報'
            : 'Pelago 每日 AI 經營簡報'
          : args.period === 'weekly'
            ? 'Pelago 7-Day Executive Briefing'
            : 'Pelago Morning Executive Briefing'
    const header = args.authorName
      ? `**${baseTitle}** · ${sanitizeImInlineText(args.authorName, 48)}`
      : `**${baseTitle}**`
    parts.push(header, '', sliceAtCodeUnitLimit(args.aiNarrative.trim(), 2_200), '', '---', '')
  }
  parts.push(formatImBriefingReply(args.period, args.stats, args.degraded, locale))
  if (args.stats.finopsCalls > 0) {
    const finLine =
      locale === 'zh'
        ? `- **模型路由中心**：${args.stats.finopsCalls} 次调用（实测 $${args.stats.finopsMeasuredUsd.toFixed(4)} · 估算 $${args.stats.finopsEstimatedUsd.toFixed(4)}）`
        : locale === 'zh-Hant'
          ? `- **模型路由中心**：${args.stats.finopsCalls} 次調用（實測 $${args.stats.finopsMeasuredUsd.toFixed(4)} · 估算 $${args.stats.finopsEstimatedUsd.toFixed(4)}）`
          : `- **Model Routing Center**: ${args.stats.finopsCalls} calls (measured $${args.stats.finopsMeasuredUsd.toFixed(4)} · est. $${args.stats.finopsEstimatedUsd.toFixed(4)})`
    parts.push(finLine)
  }
  if (args.pendingProposals.length > 0 && !args.aiNarrative) {
    const pendingHeader =
      locale === 'zh'
        ? '**待创始人拍板：**'
        : locale === 'zh-Hant'
          ? '**待創始人拍板：**'
          : '**Pending Decisions:**'
    parts.push('', pendingHeader)
    for (const p of args.pendingProposals.slice(0, 3)) {
      parts.push(`- ${sanitizeImInlineText(p.actorBotName, 40)}: ${sanitizeImInlineText(p.summary, 120)}`)
    }
  }
  if (args.fallbackNote) {
    parts.push('', args.fallbackNote.replace(/^>\s*/, ''))
  }
  return scrubDirectToolText(parts.join('\n'), args.secrets)
}
