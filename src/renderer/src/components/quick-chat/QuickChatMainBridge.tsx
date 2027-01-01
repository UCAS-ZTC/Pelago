// Main-window renderer bridge that keeps Quick Chat synced with the Chief of Staff (or Pelago Direct fallback)
// and handles seamless message dispatch & one-click expansion into the main Pelago conversation.
import { useEffect } from 'react'
import {
  botSendFailureText,
  connectModelFirstText,
  stopSendWithoutModel,
  toastBotSendFailure
} from '@/components/bots/bot-send-failure'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { openBotHomeTab, useBots } from '@/lib/bot-catalog'
import { botTarget } from '@/lib/bot-hosts'
import { deliverPromptToActiveWorktreeAgent } from '@/pelago-shell/pelago-ide-direct-prompt-delivery'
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

/** Sends to the Chief of Staff and says what really happened, a refusal included. */
async function sendQuickChatToChief(
  chief: Bot,
  words: string,
  context: ForegroundWindowContext | null,
  t: Translate
): Promise<{ role: 'assistant' | 'system'; text: string }> {
  try {
    if (await stopSendWithoutModel(chief, botTarget(chief))) {
      return { role: 'system', text: connectModelFirstText() }
    }
    const opened = await openBotHomeTab(chief, {
      send: formatQuickChatMessageWithContext(words, context),
      // A window's title is written by whoever made the page or file, never by the owner.
      ...(context ? {} : { ownWords: true })
    })
    return {
      role: 'assistant',
      text: opened
        ? t(
            'pelago.quickChat.dispatchedToChief',
            'Sent to {{name}}. Expand to see the reply in the main Pelago window.',
            { name: chief.name }
          )
        : t(
            'pelago.quickChat.dispatchFailed',
            'Sent to {{name}}, but the chat page could not be opened. See the reply in the main Pelago window.',
            { name: chief.name }
          )
    }
  } catch (error) {
    toastBotSendFailure(error, chief)
    return {
      role: 'system',
      text: t('pelago.quickChat.notSent', 'Not sent to {{name}}: {{reason}}', {
        name: chief.name,
        reason: botSendFailureText(error, chief)
      })
    }
  }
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

      const reply = (role: 'assistant' | 'system', text: string): void => {
        void api
          .syncFromMain({ reply: { inReplyToId: payload.messageId, role, text } })
          .catch(() => undefined)
      }
      const notSentText = (): string =>
        t(
          'pelago.quickChat.dispatchFallbackNotice',
          'Not sent. Send it again in the main Pelago window.'
        )

      if (chiefBot) {
        void sendQuickChatToChief(chiefBot, payload.text, payload.contextChip, t).then(({ role, text }) =>
          reply(role, text)
        )
        return
      }

      // Graceful Pelago Direct fallback when no Chief of Staff is configured yet:
      // forward `formatted` into the active worktree agent send/composer path instead of dropping it.
      void deliverPromptToActiveWorktreeAgent(formatted, {
        mode: 'send',
        switchToTerminalView: true
      })
        .then((res) => {
          if (!res.ok) {
            reply('system', notSentText())
          } else if (res.kind === 'drafted') {
            reply(
              'system',
              t(
                'pelago.quickChat.directFallbackDrafted',
                'Not sent yet. Your message is in the input box of the main Pelago window. Expand to send it.'
              )
            )
          } else {
            reply(
              'assistant',
              t(
                'pelago.quickChat.directFallbackDelivered',
                'There is no Chief of Staff yet, so Pelago Direct is answering in the main window. Expand to see it.'
              )
            )
          }
        })
        .catch(() => reply('system', notSentText()))
    })

    const offExpand = api.onExpandInMain((payload) => {
      const chiefBot =
        (payload.botId ? bots.find((b) => b.id === payload.botId) : undefined) ??
        bots.find((b) => normalizeBotOrg(b).role === 'chief')

      if (chiefBot) {
        void openBotHomeTab(chiefBot, payload.draft ? { draft: payload.draft } : undefined)
        return
      }
      // Graceful fallback: open active worktree AI pane and carry payload.draft into its composer.
      void deliverPromptToActiveWorktreeAgent(payload.draft ?? '', {
        mode: 'draft',
        switchToTerminalView: true
      })
    })

    return () => {
      offDispatch()
      offExpand()
    }
  }, [bots, t])

  return null
}
