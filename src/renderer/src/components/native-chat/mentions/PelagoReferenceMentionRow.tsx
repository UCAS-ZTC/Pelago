// Compact autocomplete option row for `pelago://` entities and 30-min scratch clips (0 raw hex).
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoReferenceCandidate } from '../../../../../shared/references/pelago-reference-contracts'
import {
  PELAGO_REFERENCE_KIND_ICONS,
  pelagoReferenceKindLabel
} from './pelago-reference-kind-icons'

export function PelagoReferenceMentionRow({
  candidate
}: {
  candidate: PelagoReferenceCandidate
}): React.JSX.Element {
  const t = useTranslate()
  const Icon = PELAGO_REFERENCE_KIND_ICONS[candidate.kind]
  const kindLabel = pelagoReferenceKindLabel(candidate.kind, t)

  return (
    <>
      <Icon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
        <span className="min-w-0 truncate font-medium text-foreground">{candidate.title}</span>
        {candidate.subtitle ? (
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {candidate.subtitle}
          </span>
        ) : null}
      </span>
      <span className="shrink-0 rounded-sm bg-muted px-1 py-0.5 text-2xs text-muted-foreground">
        {kindLabel}
      </span>
    </>
  )
}
