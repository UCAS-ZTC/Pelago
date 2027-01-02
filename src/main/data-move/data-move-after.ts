// A company that has moved: no earlier version may work in the old folders at the same time, and once
// per start somebody looks whether anything changed there.
import { existsSync } from 'node:fs'
import { app, dialog } from 'electron'
import { translateMain } from '../i18n/main-i18n'
import { isOrcaInstalled } from './data-move-old-folder'
import { holdOldFolders } from './data-move-old-folder-lock'
import { journalRoot, type DataMovePlan } from './data-move-plan'
import { DataMovePutOff } from './data-move-put-off'
import { startDataMoveThread } from './data-move-worker'

/** After the start, when the disk is quiet again. */
const LOOK_AFTER_MS = 3 * 60 * 1000

/**
 * Holds the lock file of the old data folder. Every version since 0.1.9 respects it, so schedules and
 * messages never run twice. False when an earlier version is running right now.
 */
export function closeOldFolders(plan: DataMovePlan, hasOwner: boolean): boolean {
  // The program Orca works with these folders, and it may.
  if (!existsSync(journalRoot(plan).from) || isOrcaInstalled(process.env, process.execPath)) {
    return true
  }
  try {
    holdOldFolders(plan)
    return true
  } catch (error) {
    if (!(error instanceof DataMovePutOff && error.reason === 'pelago-running')) {
      console.warn('[data-move] Could not close the old folders:', error)
      return true
    }
    if (hasOwner) {
      dialog.showErrorBox(
        'Pelago',
        translateMain(
          'dataMove.oldVersionRuns',
          'An earlier version of Pelago is running on this computer. Close it, then open Pelago again.'
        )
      )
    }
    app.exit(1)
    return false
  }
}

export function lookAtOldFoldersLater(plan: DataMovePlan): void {
  setTimeout(() => {
    void startDataMoveThread({
      plan,
      work: 'watch',
      countsAsStart: true,
      onProgress: () => {},
      openSealed: () => {}
    }).result
  }, LOOK_AFTER_MS).unref()
}
