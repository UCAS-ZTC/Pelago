// `bots.files.recent`: the newest files in an employee's folder, for the Files tab of their profile.
import { BotRecentFilesParams } from '../../../../shared/rpc-contract/bots-files-params'
import { listBotRecentFiles } from '../../../bots/bot-recent-files'
import { defineMethod, InvalidArgumentError } from '../core'
import { assertHumanOwner, isLocalDesktopOwner } from './bots-caller-gates'

export const BOT_RECENT_FILES_METHOD = defineMethod({
  name: 'bots.files.recent',
  permission: 'workspace',
  params: BotRecentFilesParams,
  handler: async ({ botId, limit }, context) => {
    assertHumanOwner(context, 'Only the owner can list the files of an employee here.')
    const { runtime } = context
    runtime.bots.assertEnabled()
    const bot = runtime.bots.list().find((entry) => entry.id === botId)
    if (!bot) {
      throw new InvalidArgumentError('bot_not_found')
    }
    return listBotRecentFiles(runtime, bot, {
      limit,
      includeFullPath: isLocalDesktopOwner(context)
    })
  }
})
