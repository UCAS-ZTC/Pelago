import { IM_SEND_FILE_SHARED_CARD } from '../../../shared/pelago-tools/cards/im_send_file'
import type { PelagoToolCard } from '../tool-card-types'

export const IM_SEND_FILE_CARD = {
  ...IM_SEND_FILE_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Send a generated report, document, spreadsheet, or image from your workspace or deliverables folder directly back to the owner via paired IM (Feishu/Telegram). Secrets are scrubbed automatically.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description:
            'Workspace-relative or authorized deliverable file path to send (<= 10 MB; images <= 5 MB).'
        },
        caption: {
          type: 'string',
          description: 'Optional short summary caption sent along with the file.'
        },
        channel: {
          type: 'string',
          enum: ['feishu', 'telegram'],
          description:
            'Optional specific IM channel; omit to reply automatically on the active paired channel.'
        }
      },
      required: ['path']
    },
    searchKeywords: [] as const
  },
  descriptor: {
    accessKind: 'collab' as const,
    compactCategory: 'collaboration' as const,
    untrustedOutput: false,
    managerOnly: false,
    readOnlyCollab: false
  },
  aliases: {
    names: [] as const,
    noFuzzyTarget: true
  },
  cliTier: 'host' as const,
  fromFile: null,
  delegationActivity: {
    kind: 'simple' as const,
    copyKey: 'toolSendFile' as const
  },
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: {
    en: 'Send a file to a chat app',
    zh: '\u53d1\u9001\u6587\u4ef6\u5230\u804a\u5929\u8f6f\u4ef6',
    'zh-Hant': '\u50b3\u9001\u6a94\u6848\u5230\u804a\u5929\u8edf\u9ad4'
  }
} satisfies PelagoToolCard
