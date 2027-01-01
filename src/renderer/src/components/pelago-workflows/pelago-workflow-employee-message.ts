// Tells an employee what a workflow should be or how to change it, as the owner's own message in its chat.
import { toast } from 'sonner'
import { stopSendWithoutModel, toastBotSendFailure } from '@/components/bots/bot-send-failure'
import type { Translate } from '@/i18n/use-translate'
import { openBotHomeTab, sendBotChatMessage } from '@/lib/bot-catalog'
import { botTarget } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import { findChiefBot } from '../../../../shared/ztc-bots/pelago-org-tree'

/** The one who made it, while at work; otherwise whoever takes such requests by default. */
export function workflowContact(bots: readonly Bot[], madeBy: string | null): Bot | null {
  return (
    bots.find((bot) => bot.id === madeBy && !bot.paused) ??
    findChiefBot(bots, { activeOnly: true }) ??
    bots.find((bot) => !bot.paused) ??
    null
  )
}

export function newWorkflowMessage(words: string, t: Translate): string {
  return `${t(
    'pelago.workflows.request.preface',
    'Please make a workflow out of this and show me the plan first. Do not switch it on before I confirm:'
  )}\n\n${words.trim()}`
}

/** `active`: the workflow is in use, so the present version has to go on until the change is confirmed. */
export function changeWorkflowMessage(
  { name, words, active }: { name: string; words: string; active: boolean },
  t: Translate
): string {
  const preface = active
    ? t(
        'pelago.workflows.change.prefaceActive',
        'Please change the workflow “{{name}}” and show me the new plan first. The present version goes on until I confirm:',
        { name }
      )
    : t(
        'pelago.workflows.change.prefaceDraft',
        'About your plan for the workflow “{{name}}”: please change this and show me the new plan:',
        { name }
      )
  return `${preface}\n\n${words.trim()}`
}

async function openChat(bot: Bot, t: Translate): Promise<void> {
  const opened = await openBotHomeTab(bot).catch(() => false)
  if (!opened) {
    toast.error(
      t('ztc.home.askChief.openChatFailed', 'Could not open {{name}}’s chat right now.', {
        name: bot.name
      })
    )
  }
}

/** Sends without leaving the page and offers the way to the chat. False when it was not taken; the reader has
 *  then been told why. */
export async function tellEmployee(bot: Bot, text: string, t: Translate): Promise<boolean> {
  try {
    if (await stopSendWithoutModel(bot, botTarget(bot))) {
      return false
    }
    await sendBotChatMessage(bot, text)
  } catch (error) {
    toastBotSendFailure(error, bot)
    return false
  }
  toast.success(
    t('pelago.workflows.change.sent', '{{name}} has your words and will show you the new plan.', {
      name: bot.name
    }),
    {
      action: {
        label: t('pelago.workflows.openChat', 'Open the chat'),
        onClick: () => void openChat(bot, t)
      }
    }
  )
  return true
}

/** Sends the request and goes to the chat, where the employee asks back or shows the plan. */
export async function askForWorkflow(bot: Bot, words: string, t: Translate): Promise<boolean> {
  let sent = false
  try {
    if (await stopSendWithoutModel(bot, botTarget(bot))) {
      return false
    }
    const opened = await openBotHomeTab(bot, {
      send: newWorkflowMessage(words, t),
      ownWords: true,
      onSent: () => {
        sent = true
      }
    })
    if (!opened) {
      toast.warning(
        t(
          'pelago.home.askChief.sentButOpenFailed',
          'Sent to {{name}}, but could not open its chat right now.',
          { name: bot.name }
        )
      )
    }
    return true
  } catch (error) {
    if (sent) {
      return true
    }
    toastBotSendFailure(error, bot)
    return false
  }
}
