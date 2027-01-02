// Why a move was put off, in words; for the small window and for Settings.
import type { PelagoDataMovePutOffReason } from './pelago-data-move-contract'

export type DataMoveTranslate = (
  key: string,
  fallback: string,
  values?: Record<string, string | number>
) => string

export function putOffWords(t: DataMoveTranslate, reason: PelagoDataMovePutOffReason): string {
  return {
    later: () => t('dataMove.reason.later', 'You chose to do it later.'),
    'pelago-running': () =>
      t('dataMove.reason.running', 'Pelago is still running on this computer. Close it first.'),
    'terminals-running': () =>
      t('dataMove.reason.terminals', 'Terminals were open that could not be closed.'),
    'no-space': () => t('dataMove.reason.space', 'The disk does not have enough free space.'),
    'target-exists': () =>
      t('dataMove.reason.target', 'The new folder already holds other files. Rename that folder.'),
    'not-a-local-disk': () =>
      t(
        'dataMove.reason.disk',
        'The data lies on a network drive, not on a disk of this computer.'
      ),
    'folder-is-a-link': () =>
      t('dataMove.reason.link', 'The data folder is a link to another place.'),
    'file-unreadable': () =>
      t(
        'dataMove.reason.file',
        'A file could not be read or written. Another program may hold it.'
      ),
    'keeps-changing': () =>
      t('dataMove.reason.changing', 'Another program keeps writing into the old folder.'),
    'keys-do-not-open': () =>
      t('dataMove.reason.keys', 'The saved passwords could not be opened with the new folder.'),
    'copy-differs': () =>
      t('dataMove.reason.differs', 'The copy was not the same as the original. Check the disk.'),
    'state-damaged': () =>
      t(
        'dataMove.reason.state',
        'The saved company data is damaged. Pelago repairs it when it opens; then start the move again.'
      ),
    failed: () => t('dataMove.reason.failed', 'The move stopped because of a fault.')
  }[reason]()
}
