// Resumes chats the end of the app cut off from wherever their work is shown, through the same action, report and limits
// as the status bar.
import { toast } from 'sonner'
import type { Translate } from '@/i18n/use-translate'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { nativeChatRestartStoreOf } from './native-chat-restart-runtimes'

export function resumeCutChats(target: RuntimeClientTarget, sessionIds: readonly string[], t: Translate): void {
  const admission = nativeChatRestartStoreOf(target)?.startNativeChatRestartContinue(sessionIds) ?? 'gone'
  if (admission === 'busy') {
    toast.info(t('pelago.resume.busy', 'Other work is being resumed. Try again in a moment.'))
  } else if (admission === 'gone') {
    toast.error(t('pelago.resume.gone', 'This work can no longer be resumed.'))
  }
}
