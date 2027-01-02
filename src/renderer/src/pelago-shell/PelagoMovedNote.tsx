// One quiet line that says where a page is now; it goes with the next page.
import { useEffect } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { pelagoPlacePath, useCurrentPelagoPlace } from './pelago-page-places'
import { clearMovedPageNote, useMovedPageNote } from './pelago-moved-note'

export function PelagoMovedNote(): React.JSX.Element | null {
  const t = useTranslate()
  const place = useCurrentPelagoPlace()
  const note = useMovedPageNote()
  const isHere = note !== null && note.place === place
  useEffect(() => (isHere ? clearMovedPageNote : undefined), [isHere])
  return isHere ? (
    <p role="status" data-pelago-moved-note="" className="pt-3 text-xs text-muted-foreground">
      {t('pelago.page.moved', '“{{former}}” has moved to {{path}}', {
        former: note.formerName,
        path: pelagoPlacePath(note.place, t)
      })}
    </p>
  ) : null
}
