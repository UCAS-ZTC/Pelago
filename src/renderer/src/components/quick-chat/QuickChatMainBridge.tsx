// Main-window renderer bridge that keeps Quick Chat synced with the Chief of Staff (or Pelago Direct fallback)
// and handles seamless message dispatch & one-click expansion into the main Pelago conversation.
import { useEffect } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { openBotHomeTab, useBots } from '@/lib/bot-catalog'
import { useAppStore } from '@/store/index'
import { setPelagoIdeRightAgentOpen } from '@/pelago-shell/pelago-ide-layout-store'
import { normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'
import type { Bot } from '../../../../shared/bot-types'
import type {
  ForegroundWindowContext,
  QuickChatTargetSummary
} from '../../../../shared/window-surfaces/quick-chat-types'

export function resolveQuickChatTarget(bots: readonly Bot[]): QuickChatTargetSummary {
  const chief = bots.find((bot) => normalizeBotOrg(bot).role === 'chief')
  if (chief) {
    return {
      kind: 'chief',
      botId: chief.id,
      hostId: chief.hostId,
      name: chief.name
    }
  }
  return {
    kind: 'direct-fallback',
    botId: null,
    hostId: null,
    name: 'Pelago Direct'
  }
}

export function formatQuickChatMessageWithContext(
  text: string,
  context: ForegroundWindowContext | null
): string {
  if (!context) {
    return text
  }
  const titlePart =
    context.windowTitle && context.windowTitle !== context.appName
      ? ` — ${context.windowTitle}`
      : ''
  return `[Context: ${context.appName}${titlePart}]\n${text}`
}

export function QuickChatMainBridge(): null {
  const t = useTranslate()
  const bots = useBots()

  useEffect(() => {
    const api = window.api.quickChat
    if (!api) {
      return
    }
    const target = resolveQuickChatTarget(bots)
    void api.syncFromMain({ target }).catch(() => undefined)
  }, [bots])

  useEffect(() => {
    const api = window.api.quickChat
    if (!api) {
      return
    }

    const offDispatch = api.onDispatchToMain((payload) => {
      const formatted = formatQuickChatMessageWithContext(payload.text, payload.contextChip)
      const chiefBot =
        (payload.target.botId
          ? bots.find((b) => b.id === payload.target.botId)
          : undefined) ?? bots.find((b) => normalizeBotOrg(b).role === 'chief')

      if (chiefBot) {
        void openBotHomeTab(chiefBot, { send: formatted })
          .then((opened) => {
            void api.syncFromMain({
              reply: {
                inReplyToId: payload.messageId,
                role: 'assistant',
                text: opened
                  ? t(
                      'pelago.quickChat.dispatchedToChief',
                      'Delivered to {{name}}. Expand to follow the live conversation in Pelago.',
                      { name: chiefBot.name }
                    )
                  : t(
                      'pelago.quickChat.dispatchFailed',
                      'Could not open {{name}} right now. Expand to Pelago to continue.',
                      { name: chiefBot.name }
                    )
              }
            })
          })
          .catch(() => {
            void api.syncFromMain({
              reply: {
                inReplyToId: payload.messageId,
                role: 'system',
                text: t(
                  'pelago.quickChat.dispatchFallbackNotice',
                  'Message queued in Pelago. Expand to continue in the main window.'
                )
              }
            })
          })
        return
      }

      // Graceful Pelago Direct fallback when no Chief of Staff is configured yet.
      setPelagoIdeRightAgentOpen(true)
      void api.syncFromMain({
        reply: {
          inReplyToId: payload.messageId,
          role: 'system',
          text: t(
            'pelago.quickChat.directFallbackDelivered',
            'No Chief of Staff configured yet — opened Pelago Direct in the main window. Expand to continue.'
          )
        }
      })
    })

    const offExpand = api.onExpandInMain((payload) => {
      const chiefBot =
        (payload.botId ? bots.find((b) => b.id === payload.botId) : undefined) ??
        bots.find((b) => normalizeBotOrg(b).role === 'chief')

      if (chiefBot) {
        void openBotHomeTab(chiefBot, payload.draft ? { draft: payload.draft } : undefined)
        return
      }
      // Graceful fallback: focus active terminal/IDE AI pane in main window.
      useAppStore.getState().setActiveView('terminal')
      setPelagoIdeRightAgentOpen(true)
    })

    return () => {
      offDispatch()
      offExpand()
    }
  }, [bots, t])

  return null
}
