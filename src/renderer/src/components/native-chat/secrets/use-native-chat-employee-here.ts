// Whether what is typed in this chat goes to an employee of this computer, whose vault keeps secrets.
import { useContext } from 'react'
import { useBotForWorkspace } from '@/components/bots/bot-workspace'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import type { NativeChatStructuredComposerTransport } from '../composer/submit/native-chat-structured-composer-transport'
import { useNativeChatTabOwnerWorktreeId } from '../pane/ownership/use-native-chat-tab-owner'
import { NativeChatIdeModeContext } from '../session/options/structured/native-chat-ide-mode-context'

export function useNativeChatEmployeeHere(
  tabId: string,
  transport: Pick<NativeChatStructuredComposerTransport, 'runtime' | 'worktreeId'> | undefined,
  /** A room says it itself: its tab belongs to no single employee. */
  isRoomHere = false
): boolean {
  const ideBridge = useContext(NativeChatIdeModeContext)
  const owner = useNativeChatTabOwnerWorktreeId(tabId)
  const bot = useBotForWorkspace(owner ?? transport?.worktreeId ?? null)
  return (
    !isWebClientLocation() &&
    transport?.runtime !== 'remote' &&
    (isRoomHere || ideBridge?.employeeHere === true || bot?.hostId === LOCAL_EXECUTION_HOST_ID)
  )
}
