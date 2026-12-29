// What the title bar says about an app update, and how much room it may take.
import { useAppStore } from '@/store/index'
import type { UpdateStatus } from '../../../shared/updater/update-status-types'

export type PelagoUpdateItemKind = 'available' | 'downloading' | 'ready' | 'waiting' | 'failed'
export type PelagoUpdateItemSize = 'full' | 'compact' | 'icon'

/** Header width each size takes, its close button and gap included. */
export const PELAGO_UPDATE_ITEM_RESERVE: Record<PelagoUpdateItemSize, number> = {
  full: 162,
  compact: 130,
  icon: 34
}

export function resolvePelagoUpdateItemKind(
  status: UpdateStatus,
  dismissedVersion: string | null,
  detailsOpen: boolean
): PelagoUpdateItemKind | null {
  // The required-update card stays on screen by itself.
  if (status.requiredByTeam) {
    return null
  }
  switch (status.state) {
    case 'available':
      return status.automaticDownload || (dismissedVersion === status.version && !detailsOpen)
        ? null
        : 'available'
    case 'downloading':
      return 'downloading'
    case 'downloaded':
      return status.installing ? 'waiting' : 'ready'
    case 'error':
      if (status.installOnQuit) {
        return 'ready'
      }
      if (status.installBlock) {
        return 'waiting'
      }
      // Pelago's own failed checks and downloads run again by themselves; they are no news for the reader.
      return status.userInitiated || (status.version !== undefined && !status.automaticDownload)
        ? 'failed'
        : null
    default:
      return null
  }
}

export function usePelagoUpdateItemKind(): PelagoUpdateItemKind | null {
  return useAppStore((s) =>
    resolvePelagoUpdateItemKind(s.updateStatus, s.dismissedUpdateVersion, s.updateDetailsOpen)
  )
}

export function pelagoUpdateItemSize(freeWidth: number | null): PelagoUpdateItemSize {
  if (freeWidth === null || freeWidth < 440) {
    return 'icon'
  }
  return freeWidth >= 700 ? 'full' : 'compact'
}
