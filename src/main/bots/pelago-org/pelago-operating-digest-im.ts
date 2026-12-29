// The daily and weekly briefing as a chat-app message.
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import type {
  PelagoDigestPeriod,
  PelagoDigestProblem,
  PelagoOperatingDigestStats
} from '../../../shared/ztc-bots/pelago-operating-digest'
import { digestProblemLines } from '../../../shared/ztc-bots/pelago-operating-digest-format'
import { pelagoDigestLabels } from '../../../shared/ztc-bots/pelago-operating-digest-words'
import { delegationAsksOwner } from '../../../shared/ztc-bots/pelago-owner-attention'
import { formatImBriefingReply, sanitizeImInlineText } from '../../im-bridge/im-bridge-command-format'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import type { HostOperatingDigestSnapshot } from './pelago-operating-digest-context'

export function formatOperatingDigestImMarkdown(args: {
  period: PelagoDigestPeriod
  stats: PelagoOperatingDigestStats
  problems: readonly PelagoDigestProblem[]
  snapshot: Pick<
    HostOperatingDigestSnapshot,
    'now' | 'degraded' | 'bots' | 'pendingProposals' | 'delegations' | 'secrets'
  >
  aiNarrative: string | null
  authorName: string | null
  fallbackNote: string | null
  locale?: 'en' | 'zh' | 'zh-Hant'
}): string {
  const locale = args.locale ?? 'en'
  const labels = pelagoDigestLabels(locale)
  const { snapshot } = args
  const nameOf = new Map(snapshot.bots.map((bot) => [bot.id, bot.name]))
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
  parts.push(formatImBriefingReply(args.period, args.stats, snapshot.degraded, locale))
  // The summary has told these already.
  if (!args.aiNarrative?.trim()) {
    list(
      labels.decisions,
      [
        ...snapshot.pendingProposals.map((p) => [p.actorBotName, p.summary]),
        ...snapshot.delegations
          .filter((task) => delegationAsksOwner(task, snapshot.now))
          .map((task) => [nameOf.get(task.assigneeBotId) ?? '', task.title])
      ]
        .slice(0, 5)
        .map(([who = '', what = '']) =>
          [sanitizeImInlineText(who, 40), sanitizeImInlineText(what, 120)].filter(Boolean).join(': ')
        )
    )
    list(
      labels.problemsTitle,
      digestProblemLines(args.problems, labels).map((line) => sanitizeImInlineText(line, 200))
    )
  }
  if (args.fallbackNote) {
    parts.push('', args.fallbackNote.replace(/^>\s*/, ''))
  }
  return scrubDirectToolText(parts.join('\n'), snapshot.secrets)
}
