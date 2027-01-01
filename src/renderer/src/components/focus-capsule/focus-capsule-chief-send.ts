// Sends a capsule message to the Chief of Staff and tells the reader when it was refused.
import { stopSendWithoutModel, toastBotSendFailure } from '@/components/bots/bot-send-failure'
import { openBotHomeTab } from '@/lib/bot-catalog'
import { botTarget } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'

/** False when the message was not taken; the reader has then been told why. */
export async function sendCapsulePromptToChief(chief: Bot, prompt: string): Promise<boolean> {
  try {
    if (await stopSendWithoutModel(chief, botTarget(chief))) {
      return false
    }
    await openBotHomeTab(chief, { send: prompt, ownWords: true })
    return true
  } catch (error) {
    toastBotSendFailure(error, chief)
    return false
  }
}
