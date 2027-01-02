// Stays when the mover is gone one day: a company that still lies in the old folders must never be
// passed over for an empty one. This version then says so and offers the last one that can move it.
import type { PelagoDataPlacesDecision } from '../data-places/data-places-in-force'
import type { DataMoveTranslate } from '../../shared/ztc-bots/pelago-data-move-words'

/** False in the first version without the program in `data-move-run.ts`. At the earliest 2027-07. */
export const MOVER_IS_PART_OF_THIS_VERSION: boolean = true
/** Its installer stays public for good. */
export const LAST_VERSION_WITH_MOVER = '0.2.25'

const RELEASE_PAGE = 'https://github.com/UCAS-ZTC/Pelago/releases/tag/'

export type UnmovedCompany = { title: string; text: string; button: string; url: string }

/** Null when there is nothing left behind, or when this version can take it over itself. */
export function findUnmovedCompany(
  decision: Pick<PelagoDataPlacesDecision, 'reason'>,
  t: DataMoveTranslate,
  hasMover = MOVER_IS_PART_OF_THIS_VERSION
): UnmovedCompany | null {
  return hasMover || decision.reason !== 'old-data'
    ? null
    : {
        title: t('dataMove.finder.title', 'The company data is still in the old folder'),
        text: t(
          'dataMove.finder.text',
          'This version cannot take it over. Install version {{version}} first; it moves the data. Then install this version again.',
          { version: LAST_VERSION_WITH_MOVER }
        ),
        button: t('dataMove.finder.button', 'Get version {{version}}', {
          version: LAST_VERSION_WITH_MOVER
        }),
        url: `${RELEASE_PAGE}v${LAST_VERSION_WITH_MOVER}`
      }
}
