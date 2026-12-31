// Says in plain words why a source check of a workflow did not pass: from the facts of the run, or from the fixed English text
// that is all an older run has stored.
import type { MessageTranslate } from './pelago-message-translate'

type ReasonParams = Readonly<Record<string, string | number>>

const MAX_TOTAL = 5_000

/** Joins sentences without a full stop of their own. */
export function joinCheckWords(t: MessageTranslate, parts: readonly string[]): string {
  return parts
    .filter(Boolean)
    .map((part) => part.trim().replace(/[.\u3002]$/, ''))
    .reduce(
      (first, rest) =>
        first ? t('pelago.pipelines.checkFail.join', '{{first}}; {{rest}}', { first, rest }) : rest,
      ''
    )
}

export const percentWords = (rate: number): string => String(Math.round(rate * 1_000) / 10)

/** An older run stored the share and the number, not how many there were; only a total that fits alone is said. */
function totalFrom(ungrounded: number, rateText: string): number | null {
  let found: number | null = null
  for (let total = ungrounded; total > 0 && total <= MAX_TOTAL; total += 1) {
    if (((total - ungrounded) / total).toFixed(2) === rateText) {
      if (found !== null) {
        return null
      }
      found = total
    }
  }
  return found
}

function numberOf(value: string | number | undefined): number | null {
  const parsed = value === undefined || value === '' ? Number.NaN : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function sourceWords(t: MessageTranslate, staleText: string): string[] {
  const changed: string[] = []
  const gone: string[] = []
  for (const [, name = '', status] of staleText.matchAll(/(.+?) \((stale|missing)\)(?:, |$)/g)) {
    // A record's id or a bare number says nothing to a reader.
    const known = /^(?:art_\S+|source#\d+)$/.test(name) ? '' : name
    ;(status === 'stale' ? changed : gone).push(known)
  }
  const named = (names: readonly string[]): string => names.filter(Boolean).join(', ')
  return [
    changed.length === 0
      ? ''
      : named(changed)
        ? t('pelago.pipelines.checkFail.sourceChanged', 'the source was changed later: {{names}}', {
            names: named(changed)
          })
        : t('pelago.pipelines.checkFail.sourceChangedPlain', 'a source was changed later'),
    gone.length === 0
      ? ''
      : named(gone)
        ? t('pelago.pipelines.checkFail.sourceGone', 'the source can no longer be found: {{names}}', {
            names: named(gone)
          })
        : t('pelago.pipelines.checkFail.sourceGonePlain', 'a source can no longer be found')
  ].filter(Boolean)
}

function mismatchWords(
  t: MessageTranslate,
  facts: { total: number | null; ungrounded: number | null; rate: number | null; verdict: string }
): string {
  const { total, ungrounded: count, rate, verdict } = facts
  if (total !== null && count !== null) {
    const params = { count, total }
    return count === 0
      ? ''
      : count === 1
        ? t(
            'pelago.pipelines.checkFail.oneOfTotal',
            '{{count}} of {{total}} claims does not match the source',
            params
          )
        : t(
            'pelago.pipelines.checkFail.someOfTotal',
            '{{count}} of {{total}} claims do not match the source',
            params
          )
  }
  if (count !== null && count > 0) {
    return count === 1
      ? t('pelago.pipelines.checkFail.oneClaim', '{{count}} claim does not match the source', { count })
      : t('pelago.pipelines.checkFail.someClaims', '{{count}} claims do not match the source', { count })
  }
  if (rate === 0 || verdict === 'ungrounded') {
    return t('pelago.pipelines.checkFail.noneMatch', 'none of the claims match the source')
  }
  if (rate !== null) {
    return t(
      'pelago.pipelines.checkFail.shareOnly',
      'only {{pct}}% of the claims match the source',
      { pct: percentWords(rate) }
    )
  }
  return verdict === 'partial'
    ? t('pelago.pipelines.checkFail.notAllMatch', 'not all claims match the source')
    : ''
}

/** `detail` is the text for programs ("groundingRate 0.80 < 1.00; ungroundedCount 1 > 0"). Empty: it says nothing known. */
export function groundingFailureWords(
  t: MessageTranslate,
  detail: string,
  params: ReasonParams = {}
): string {
  const [checks = '', stale = ''] = detail.split(/(?:^|; )stale sources: /)
  const few = /totalClaims (\d+) < (\d+)/.exec(checks)
  const share = /groundingRate ([\d.]+) < ([\d.]+)/.exec(checks)
  const tooMany = /ungroundedCount (\d+) > (\d+)/.exec(checks)
  const verdict = /verdict "([a-z]+)" !== "/.exec(checks)?.[1] ?? ''
  const badFormat = checks.includes('schemaValid is false')
  const has = numberOf(few?.[1])
  const ungrounded = numberOf(params.ungrounded ?? tooMany?.[1])
  const total =
    numberOf(params.total) ??
    (ungrounded !== null && share ? totalFrom(ungrounded, share[1]!) : null)
  const parts: string[] = []
  if (total === 0 || has === 0 || verdict === 'unverified') {
    parts.push(t('pelago.pipelines.checkFail.noClaims', 'there was nothing to check'))
  } else {
    if (few) {
      const words = { count: few[1]!, min: few[2]! }
      parts.push(
        has === 1
          ? t(
              'pelago.pipelines.checkFail.fewClaimsOne',
              'only {{count}} claim was found, at least {{min}} are needed',
              words
            )
          : t(
              'pelago.pipelines.checkFail.fewClaims',
              'only {{count}} claims were found, at least {{min}} are needed',
              words
            )
      )
    }
    // A wrong format alone also makes the verdict "partial".
    if (share || tooMany || (verdict && !(badFormat && total === null))) {
      let what = mismatchWords(t, { total, ungrounded, rate: numberOf(share?.[1]), verdict })
      const minRate = numberOf(params.minRate ?? share?.[2])
      const max = numberOf(tooMany?.[2])
      if (what && share && minRate !== null && minRate < 1) {
        what = t(
          'pelago.pipelines.checkFail.withMinShare',
          '{{what}} (at least {{pct}}% must match)',
          { what, pct: percentWords(minRate) }
        )
      }
      if (what && max !== null && max > 0) {
        what = t('pelago.pipelines.checkFail.withMaxCount', '{{what}} (at most {{max}} allowed)', {
          what,
          max
        })
      }
      parts.push(what)
    }
  }
  if (badFormat) {
    parts.push(t('pelago.pipelines.checkFail.badFormat', 'the result does not have the required format'))
  }
  return joinCheckWords(t, [...parts, ...sourceWords(t, stale)])
}
