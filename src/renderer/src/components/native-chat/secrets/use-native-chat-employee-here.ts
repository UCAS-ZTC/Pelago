// Whether what is typed in this chat goes to an employee of this computer, whose vault keeps secrets.
import { useBotForWorkspace, useBotGroupForWorkspace } from '@/components/bots/bot-workspace'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import type { NativeChatStructuredComposerTransport } from '../composer/submit/native-chat-structured-composer-transport'
import { useNativeChatTabOwnerWorktreeId } from '../pane/ownership/use-native-chat-tab-owner'

export function useNativeChatEmployeeHere(
  tabId: string,
  transport: Pick<NativeChatStructuredComposerTransport, 'runtime' | 'worktreeId'> | undefined
): boolean {
  const owner = useNativeChatTabOwnerWorktreeId(tabId)
  const workspaceId = owner ?? transport?.worktreeId ?? null
  const bot = useBotForWorkspace(workspaceId)
  const group = useBotGroupForWorkspace(workspaceId)
  return (
    !isWebClientLocation() &&
    transport?.runtime !== 'remote' &&
    (bot ?? group)?.hostId === LOCAL_EXECUTION_HOST_ID
  )
}
