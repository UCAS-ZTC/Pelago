// Local/remote opener for lossless War Room turn transcript spill pills (`synthesis-notes/turn-*.md`).
import { toast } from 'sonner'
import { openLocalDeliverableOrReveal } from '@/lib/safe-deliverable-file-open'
import type { Translate } from '@/i18n/use-translate'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'

const VALID_SPILL_REL_PATH = /^synthesis-notes\/turn-[a-z0-9_-]{1,96}\.md$/

function joinRoomSpillPath(workspacePath: string, relativePath: string): string {
  const base = workspacePath.replace(/[\\/]+$/, '')
  const sep = base.includes('\\') && !base.includes('/') ? '\\' : '/'
  return `${base}${sep}${relativePath.replace(/\//g, sep)}`
}

export async function openBotGroupFullReplySpill(input: {
  hostId: ExecutionHostId
  roomWorkspacePath?: string | null
  relativePath?: string
  t: Translate
}): Promise<void> {
  const rel = input.relativePath?.trim()
  if (!rel) {
    return
  }
  const localAbs =
    input.hostId === LOCAL_EXECUTION_HOST_ID &&
    input.roomWorkspacePath?.trim() &&
    VALID_SPILL_REL_PATH.test(rel)
      ? joinRoomSpillPath(input.roomWorkspacePath.trim(), rel)
      : null
  if (localAbs) {
    const opened = await openLocalDeliverableOrReveal(localAbs)
    if (opened) {
      return
    }
    try {
      await window.api.ui.writeClipboardText(localAbs)
      toast.info(
        input.t(
          'pelago.org.delegation.openDeliverableFallbackCopied',
          'Could not open file directly; copied its path instead.'
        )
      )
    } catch {
      toast.error(input.t('pelago.feedback.copyFailed', 'Could not copy to clipboard.'))
    }
    return
  }
  try {
    await window.api.ui.writeClipboardText(rel)
    toast.success(
      input.t('pelago.org.delegation.copiedDeliverablePath', 'Copied deliverable file path.')
    )
  } catch {
    toast.error(input.t('pelago.feedback.copyFailed', 'Could not copy to clipboard.'))
  }
}
