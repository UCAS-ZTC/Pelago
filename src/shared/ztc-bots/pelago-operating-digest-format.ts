// Zod-bounded card blocks and Markdown lines of the daily and weekly briefing.
import { sliceAtCodeUnitLimit } from '../text/surrogate-safe-text-slice'
import type { ZtcCardBlock, ZtcMetricItem, ZtcTableRow } from '../ztc-cards/ztc-card-types'
import type { PelagoOperatingDigestStats } from './pelago-operating-digest'
import type { PelagoDigestProblem } from './pelago-operating-digest-problems'
import { formatDigestTime, type PelagoDigestLabels } from './pelago-operating-digest-words'

const MAX_LISTED_PROBLEMS = 5

export function clipNonEmpty(value: string, max: number, fallback: string): string {
  const trimmed = sliceAtCodeUnitLimit(value.trim(), max).trim()
  return trimmed.length > 0 ? trimmed : sliceAtCodeUnitLimit(fallback, max)
}

/** What the models cost; empty when nothing was charged. */
export function digestCostText(
  stats: Pick<PelagoOperatingDigestStats, 'finopsMeasuredUsd' | 'finopsEstimatedUsd'>,
  labels: Pick<PelagoDigestLabels, 'costAbout' | 'costSmall'>
): string {
  const usd = stats.finopsMeasuredUsd + stats.finopsEstimatedUsd
  if (usd <= 0) {
    return ''
  }
  if (usd < 0.01) {
    return labels.costSmall
  }
  const text = `$${usd.toFixed(2)}`
  return stats.finopsEstimatedUsd > 0 ? labels.costAbout(text) : text
}

type DigestTile = { label: string; value: string; note?: string }

/** How the company is doing and what the reader has to do. */
export function digestTiles(
  stats: PelagoOperatingDigestStats,
  labels: PelagoDigestLabels
): DigestTile[] {
  const cost = digestCostText(stats, labels)
  return [
    {
      label: labels.decisions,
      value: String(stats.pendingProposals),
      note: stats.pendingProposals > 0 ? labels.decisionsWaiting : labels.decisionsNone
    },
    {
      label: labels.done,
      value: String(stats.completedDelegations),
      ...(stats.failedDelegations > 0 ? { note: labels.notDone(stats.failedDelegations) } : {})
    },
    {
      label: labels.underWay,
      value: String(stats.activeDelegations),
      ...(stats.stalledDelegations > 0 ? { note: labels.stuck(stats.stalledDelegations) } : {})
    },
    {
      label: labels.problems,
      value: `${stats.problems}${stats.problemsMayBeMore ? '+' : ''}`,
      note: stats.problems > 0 ? labels.problemsListed : labels.problemsNone
    },
    {
      label: labels.employees,
      value: String(stats.totalBots),
      note:
        stats.totalBots === 0
          ? labels.employeesNone
          : stats.pausedBots > 0
            ? labels.employeesPaused(stats.pausedBots)
            : labels.employeesAll
    },
    ...(cost
      ? [
          {
            label: labels.cost,
            value: cost,
            ...(stats.finopsUnmeteredCalls > 0 ? { note: labels.costNoSubscription } : {})
          }
        ]
      : [])
  ]
}

function problemWhat(problem: PelagoDigestProblem, labels: PelagoDigestLabels): string {
  return problem.times > 1 ? labels.times(problem.what, problem.times) : problem.what
}

/** The latest problems in words, one line each. */
export function digestProblemLines(
  problems: readonly PelagoDigestProblem[],
  labels: PelagoDigestLabels
): string[] {
  return problems
    .slice(0, MAX_LISTED_PROBLEMS)
    .map((problem) =>
      [
        problemWhat(problem, labels),
        ...(problem.about ? [problem.about] : []),
        ...(problem.at === null ? [] : [formatDigestTime(problem.at, labels)])
      ].join(' \u00b7 ')
    )
}

function problemRows(
  problems: readonly PelagoDigestProblem[],
  labels: PelagoDigestLabels
): ZtcTableRow[] {
  return problems.slice(0, MAX_LISTED_PROBLEMS).map((problem, index) => ({
    id: clipNonEmpty(problem.id, 80, `problem-${index + 1}`),
    cells: {
      what: problemWhat(problem, labels),
      about: sliceAtCodeUnitLimit(problem.about ?? '-', 80),
      time: problem.at === null ? '-' : formatDigestTime(problem.at, labels)
    },
    badge: { column: 'what', tone: problem.tone }
  }))
}

export type PelagoDigestRenderParams = {
  hasActivity: boolean
  eventFetchLimit: number
  stats: PelagoOperatingDigestStats
  problems: readonly PelagoDigestProblem[]
  aiNarrative?: string | null
  fallbackNote?: string | null
  labels: PelagoDigestLabels
}

export function buildDigestCardBlocks(params: PelagoDigestRenderParams): ZtcCardBlock[] {
  const { labels, stats, problems } = params
  const items = digestTiles(stats, labels).map(
    ({ label, value, note }): ZtcMetricItem => ({
      label: sliceAtCodeUnitLimit(label, 80),
      value,
      ...(note ? { delta: sliceAtCodeUnitLimit(note, 40) } : {})
    })
  )
  const blocks: ZtcCardBlock[] = [{ type: 'metrics', id: 'digest-kpis', items }]
  const markdown = (id: string, content: string, max = 60_000): void => {
    blocks.push({ type: 'markdown', id, content: sliceAtCodeUnitLimit(content, max) })
  }
  if (params.aiNarrative?.trim()) {
    markdown('digest-ai-summary', params.aiNarrative.trim())
  } else if (!params.hasActivity) {
    markdown('digest-empty', labels.nothingHappened)
  }
  if (params.fallbackNote?.trim()) {
    markdown('digest-ai-fallback', params.fallbackNote.trim(), 1_000)
  }
  if (problems.length > 0) {
    blocks.push({
      type: 'table',
      id: 'digest-failures',
      title: sliceAtCodeUnitLimit(labels.problemsTitle, 120),
      columns: [
        { key: 'what', label: sliceAtCodeUnitLimit(labels.colProblem, 80) },
        { key: 'about', label: sliceAtCodeUnitLimit(labels.colAbout, 80) },
        { key: 'time', label: sliceAtCodeUnitLimit(labels.colTime, 80), align: 'right' }
      ],
      rows: problemRows(problems, labels)
    })
  }
  if (stats.problemsMayBeMore) {
    markdown('digest-truncated', labels.onlyLatest(params.eventFetchLimit))
  }
  return blocks
}

export function digestNumberLines(
  stats: PelagoOperatingDigestStats,
  labels: PelagoDigestLabels
): string[] {
  return digestTiles(stats, labels).map(({ label, value, note }) =>
    // A list of numbers in a chat has nothing "below" it.
    labels.line(label, value, note === labels.problemsListed ? undefined : note)
  )
}

export function formatDigestSummaryMarkdown(
  params: PelagoDigestRenderParams & { title: string; windowLabel: string }
): string {
  const { labels, stats, problems } = params
  return [
    labels.chiefPromptLead,
    '',
    `## ${params.title} (${params.windowLabel})`,
    ...digestNumberLines(stats, labels),
    ...(stats.problemsMayBeMore ? ['', labels.onlyLatest(params.eventFetchLimit)] : []),
    ...(params.hasActivity ? [] : ['', labels.nothingHappened]),
    ...(problems.length > 0
      ? ['', `### ${labels.problemsTitle}`, ...digestProblemLines(problems, labels).map((l) => `- ${l}`)]
      : [])
  ].join('\n')
}
