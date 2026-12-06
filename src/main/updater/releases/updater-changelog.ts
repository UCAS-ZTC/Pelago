import type { ChangelogData } from '../../../shared/updater/update-status-types'
import { PELAGO_RELEASE_NOTES } from '../../../shared/ztc-bots/pelago-release-notes'

// Resolve exact release highlights from bundled Pelago notes without polling orca.dev.
export async function fetchChangelog(
  incomingVersion: string,
  localVersion: string
): Promise<ChangelogData | null> {
  const normalizedIncoming = incomingVersion.trim().replace(/^v/i, '')
  const normalizedLocal = localVersion.trim().replace(/^v/i, '')
  const incomingIndex = PELAGO_RELEASE_NOTES.findIndex(
    (entry) => entry.version === normalizedIncoming
  )
  if (incomingIndex === -1) {
    return null
  }
  const localIndex = PELAGO_RELEASE_NOTES.findIndex((entry) => entry.version === normalizedLocal)
  const entry = PELAGO_RELEASE_NOTES[incomingIndex]
  const releasesBehind =
    localIndex === -1 ? null : localIndex - incomingIndex > 0 ? localIndex - incomingIndex : null
  return {
    release: {
      title: entry.titleEn,
      description: entry.descriptionEn,
      releaseNotesUrl: entry.releaseNotesUrl
    },
    releasesBehind
  }
}
