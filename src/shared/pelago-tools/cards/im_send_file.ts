import type { PelagoToolSharedCard } from '../tool-card-types'

export const IM_SEND_FILE_SHARED_CARD = {
  name: 'im_send_file',
  command: 'bot im send-file',
  employeeTool: true,
  approval: {
    kind: 'im_send_file',
    askCopy: '{{actor}} wants to send a file to an IM chat',
    effectCopy: 'The file is sent to the IM chat right away. Pelago cannot recall it.'
  },
  display: {
    iconCategory: 'mcpToolCall',
    activityName: 'IM File Send',
    toolWords: {
      key: 'pelago.toolWords.imSendFile',
      defaultValue: 'Send a file to a chat app'
    },
    lineLabel: {
      kind: 'basename_channel',
      pathKey: 'path',
      fallbackName: 'file',
      channelKey: 'channel',
      channelLabels: {
        feishu: 'Feishu',
        telegram: 'Telegram'
      },
      defaultChannelLabel: 'IM',
      verbs: {
        running: 'running',
        completed: 'ran',
        failed: 'triedEdit'
      }
    }
  }
} as const satisfies PelagoToolSharedCard
