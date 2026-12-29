// Open, show in folder and copy path for a listed file, the same in a channel and in an employee's profile.
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import {
  openLocalDeliverableOrReveal,
  revealLocalFileInManager
} from '@/lib/safe-deliverable-file-open'
import type { BotGroupSharedFileEntry } from '../../../shared/bots/bot-group'

export const SHARED_FILE_TIME: Intl.DateTimeFormatOptions = {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit'
}

export function useSharedFileActions(isLocalHost: boolean): {
  copyPath: (value: string) => Promise<void>
  openFile: (entry: BotGroupSharedFileEntry) => Promise<void>
  revealFile: (entry: BotGroupSharedFileEntry) => Promise<void>
} {
  const t = useTranslate()

  const copyPath = async (value: string) => {
    try {
      await window.api.ui.writeClipboardText(value)
      toast.success(t('pelago.org.delegation.copiedDeliverablePath', 'Copied deliverable file path.'))
    } catch {
      toast.error(t('pelago.feedback.copyFailed', 'Could not copy to clipboard.'))
    }
  }

  const openFile = async (entry: BotGroupSharedFileEntry) => {
    if (isLocalHost && entry.fullPath) {
      const opened = await openLocalDeliverableOrReveal(entry.fullPath)
      if (opened) {
        return
      }
      try {
        await window.api.ui.writeClipboardText(entry.fullPath)
        toast.info(
          t(
            'pelago.org.delegation.openDeliverableFallbackCopied',
            'Could not open file directly; copied its path instead.'
          )
        )
      } catch {
        toast.error(t('pelago.feedback.copyFailed', 'Could not copy to clipboard.'))
      }
      return
    }
    await copyPath(entry.fullPath ?? entry.relativePath)
  }

  const revealFile = async (entry: BotGroupSharedFileEntry) => {
    if (!isLocalHost || !entry.fullPath) {
      return
    }
    const revealed = await revealLocalFileInManager(entry.fullPath)
    if (!revealed) {
      await copyPath(entry.fullPath)
    }
  }

  return { copyPath, openFile, revealFile }
}
