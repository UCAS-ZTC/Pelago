import type { AppState } from '@/store/types'

/**
 * Pelago unifies cross-app activity and attention alerts inside Pelago Home's Needs-You inbox,
 * retiring the separate experimental Activity Center rail route so the sidebar bell never gets trapped.
 */
export function selectActivityInboxEnabled(_state: Pick<AppState, 'settings'>): boolean {
  return false
}
