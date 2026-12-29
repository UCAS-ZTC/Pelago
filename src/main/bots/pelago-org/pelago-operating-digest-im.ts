// The daily and weekly briefing as a chat-app message.
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type {
  PelagoDigestPeriod,
  PelagoDigestProblem,
  PelagoOperatingDigestStats
} from '../../../shared/ztc-bots/pelago-operating-digest'
import { digestProblemLines } from '../../../shared/ztc-bots/pelago-operating-digest-format'
import { pelagoDigestLabels } from '../../../shared/ztc-bots/pelago-operating-digest-words'
import { formatImBriefingReply, sanitizeImInlineText } from '../../im-bridge/im-bridge-command-format'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'

export function formatOperatingDigestImMarkdown(args: {
  period: PelagoDigestPeriod
  stats: PelagoOperatingDigestStats
  problems: readonly PelagoDigestProblem[]
  degraded: boolean
  aiNarrative: string | null
  authorName: string | null
  fallbackNote: string | null
  pendingProposals: readonly PelagoGovernanceProposalRecord[]
  secrets: readonly string[]
  locale?: 'en' | 'zh' | 'zh-Hant'
}): string {
  const locale = args.locale ?? 'en'
  const labels = pelagoDigestLabels(locale)
  const parts: string[] = []
  const list = (title: string, rows: readonly string[]): void => {
    if (rows.length > 0) {
      parts.push('', `**${title}**`, ...rows.map((row) => `- ${row}`))
    }
  }
  if (args.aiNarrative?.trim()) {
    const title = args.period === 'weekly' ? labels.weeklyTitle : labels.dailyTitle
    const author = args.authorName ? sanitizeImInlineText(args.authorName, 48) : null
    parts.push(
      `**${title}** \u00b7 ${labels.summaryBy(author)}`,
      '',
      sliceAtCodeUnitLimit(args.aiNarrative.trim(), 2_200),
      '',
      '---',
      ''
    )
  }
  parts.push(formatImBriefingReply(args.period, args.stats, args.degraded, locale))
  // The summary has told these already.
  if (!args.aiNarrative?.trim()) {
    list(
      labels.decisions,
      args.pendingProposals
        .slice(0, 3)
        .map((p) => `${sanitizeImInlineText(p.actorBotName, 40)}: ${sanitizeImInlineText(p.summary, 120)}`)
    )
    list(
      labels.problemsTitle,
      digestProblemLines(args.problems, labels).map((line) => sanitizeImInlineText(line, 200))
    )
  }
  if (args.fallbackNote) {
    parts.push('', args.fallbackNote.replace(/^>\s*/, ''))
  }
  return scrubDirectToolText(parts.join('\n'), args.secrets)
}
