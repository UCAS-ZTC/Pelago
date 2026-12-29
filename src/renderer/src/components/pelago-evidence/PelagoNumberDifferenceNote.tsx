// Says which number, unit or negating word of a claim differs from the source, for the evidence drawer, tool card and pipeline gates.
import { useTranslate } from '@/i18n/use-translate'
import type {
  PelagoNumberDifference,
  PelagoNumberMismatch
} from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'

export function PelagoNumberDifferenceNote({
  difference
}: {
  difference: PelagoNumberDifference | undefined
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!difference) {
    return null
  }
  const { claimNumber: claim, sourceNumber: source } = difference
  return (
    <span
      data-pelago-number-difference=""
      className="block text-2xs leading-snug break-words text-muted-foreground"
    >
      {claim !== null && source !== null
        ? t(
            'pelago.evidence.numberDiffers',
            'The claim says {{claim}}, the source says {{source}}.',
            { claim, source }
          )
        : claim !== null && difference.kind === 'wording'
          ? t(
              'pelago.evidence.wordNotInSource',
              'The claim says {{claim}}. This passage of the source does not.',
              { claim }
            )
          : claim !== null
            ? t(
                'pelago.evidence.numberNotInSource',
                'The claim says {{claim}}. This passage of the source has no such number.',
                { claim }
              )
            : t(
                'pelago.evidence.numberLeftOut',
                'The source also says {{source}}, which the claim leaves out.',
                { source: source ?? '' }
              )}
    </span>
  )
}

/** The claims a grounding gate could not find in the source, each with its differing number if that is the reason. */
export function PelagoUngroundedClaimList({
  texts,
  mismatches
}: {
  texts: readonly string[] | undefined
  mismatches: readonly PelagoNumberMismatch[] | undefined
}): React.JSX.Element | null {
  if (!texts || texts.length === 0) {
    return null
  }
  return (
    <ul className="list-disc pl-5 text-3xs text-muted-foreground">
      {[...new Set(texts)].slice(0, 4).map((text) => (
        <li key={text}>
          <span className="line-clamp-1">{text}</span>
          <PelagoNumberDifferenceNote
            difference={mismatches?.find((entry) => entry.claimText === text)}
          />
        </li>
      ))}
    </ul>
  )
}
