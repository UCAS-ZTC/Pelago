// Shell-level help menu links, restart confirmation coordination, and re-entrancy guard for Pelago.
import { useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import type { Translate } from '@/i18n/use-translate'

export const PELAGO_DOCS_URL = 'https://github.com/UCAS-ZTC/Pelago#readme'
export const PELAGO_GITHUB_URL = 'https://github.com/UCAS-ZTC/Pelago'

const OPEN_FEEDBACK_EVENT = 'pelago:open-feedback-dialog'
const REQUEST_RESTART_EVENT = 'pelago:request-app-restart'

let restarting = false
const restartingListeners = new Set<() => void>()

function setRestarting(next: boolean): void {
  if (restarting === next) {
    return
  }
  restarting = next
  restartingListeners.forEach((listener) => listener())
}

function subscribeRestarting(listener: () => void): () => void {
  restartingListeners.add(listener)
  return () => restartingListeners.delete(listener)
}

export function usePelagoAppRestarting(): boolean {
  return useSyncExternalStore(subscribeRestarting, () => restarting)
}

export function requestPelagoFeedbackDialog(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OPEN_FEEDBACK_EVENT))
  }
}

export function subscribePelagoFeedbackDialog(listener: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => {}
  }
  window.addEventListener(OPEN_FEEDBACK_EVENT, listener)
  return () => window.removeEventListener(OPEN_FEEDBACK_EVENT, listener)
}

export function requestPelagoAppRestart(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(REQUEST_RESTART_EVENT))
  }
}

export function subscribePelagoAppRestart(listener: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => {}
  }
  window.addEventListener(REQUEST_RESTART_EVENT, listener)
  return () => window.removeEventListener(REQUEST_RESTART_EVENT, listener)
}

export async function executePelagoAppRestart(t: Translate): Promise<void> {
  if (restarting) {
    return
  }
  setRestarting(true)
  toast.info(t('pelago.help.restarting', 'Restarting Pelago…'))
  try {
    await window.api.app.restart()
  } catch (error) {
    setRestarting(false)
    toast.error(t('pelago.help.restartFailed', "Couldn't restart Pelago."), {
      description: error instanceof Error ? error.message : undefined
    })
  }
}
