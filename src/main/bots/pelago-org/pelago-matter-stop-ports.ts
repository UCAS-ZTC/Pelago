// The running app's side of stopping a matter: its chats, programs, runs, sheets, requests and reminders.
import { AGENT_SESSION_TURN_NOTICE_PRESENTATION } from '../../../shared/agent-session/journal/agent-session-turn-notice'
import { englishTranslate } from '../../../shared/i18n/english-translate'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { writeStructuredAgentSessionOrcaNote } from '../../native-chat/agent-session-wire/structured-agent-session-orca-note'
import { getRuntimeDesktopSurface } from '../../runtime/construction/runtime-desktop-surface'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { chatsBelongingTo, isSharedEmployeeChat, stopTaskChat } from './pelago-matter-chat-stop'
import type { MatterStopPorts } from './pelago-matter-stop-types'
import { listMatterWork } from './pelago-matter-work'
import {
  isStoppedTaskChat,
  markTaskChatStopped,
  reopenTaskChat,
  restoreStoppedTaskChats
} from './pelago-stopped-task-chats'

export function createMatterStopPorts(runtime: () => OrcaRuntimeService): MatterStopPorts {
  return {
    closeChat: (sessionId) => markTaskChatStopped(sessionId),
    restoreClosedChats: async (chats, since) => {
      restoreStoppedTaskChats(chats)
      // The steps of a stopped workflow run work in chats of their own.
      const steps = await runtime()
        .pelagoPipelines.listStoppedStepChats(since)
        .catch((error: unknown) => {
          console.warn('[pelago-org] chats of stopped workflow runs could not be read:', error)
          return []
        })
      restoreStoppedTaskChats(steps.filter(({ sessionId }) => !isSharedEmployeeChat(runtime(), sessionId)))
    },
    reopenChat: reopenTaskChat,
    isChatClosed: isStoppedTaskChat,
    isSharedChat: (sessionId) => isSharedEmployeeChat(runtime(), sessionId),
    chatsOf: (sessionId) => chatsBelongingTo(runtime(), sessionId),
    stopChat: (sessionId, delegationId) => stopTaskChat(runtime(), sessionId, delegationId),
    listWork: (query) => listMatterWork(runtime(), query),
    tellEmployee: async ({ sessionId, noteId, title, by }) => {
      const host = getStructuredAgentSessionHost()
      if (!host?.deps.store.getConversation(sessionId)) {
        return
      }
      const say = getRuntimeDesktopSurface().translateNotification ?? englishTranslate
      await writeStructuredAgentSessionOrcaNote(host, sessionId, noteId, {
        kind: 'status',
        tone: 'notice',
        presentation: AGENT_SESSION_TURN_NOTICE_PRESENTATION,
        text: by
          ? say('pelago.org.matterStop.noteBy', '{{name}} stopped this matter: {{title}}', { name: by, title })
          : say('pelago.org.matterStop.note', 'Matter stopped: {{title}}', { title })
      })
    }
  }
}
