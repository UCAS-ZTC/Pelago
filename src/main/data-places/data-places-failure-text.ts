import type { translateMain } from '../i18n/main-i18n'
import { PelagoDataPlacesError } from './data-places-in-force'

/** What the start tells the user when the folders in force cannot be used; undefined for other errors. */
export function formatPelagoDataPlacesFailure(
  error: unknown,
  translate: typeof translateMain
): string | undefined {
  if (!(error instanceof PelagoDataPlacesError)) {
    return undefined
  }
  const options = { path: error.path }
  switch (error.problem) {
    case 'mark-unreadable':
      return translate(
        'pelago.dataPlaces.markUnreadable',
        'Pelago cannot read the file that says where your data is:\n{{path}}\n\nYour data has not been changed. Restart the computer and start Pelago again. If this message comes back, restore the file from a backup.',
        options
      )
    case 'mark-missing':
      return translate(
        'pelago.dataPlaces.markMissing',
        'The file that says where your data is, is missing:\n{{path}}\n\nYour data has not been changed. Restore the file from the recycle bin or from a backup, then start Pelago again.',
        options
      )
    case 'home-missing':
      return translate(
        'pelago.dataPlaces.homeMissing',
        'Your data was moved to this folder, but the folder is missing:\n{{path}}\n\nRestore it from the recycle bin or from a backup, then start Pelago again.',
        options
      )
  }
}
