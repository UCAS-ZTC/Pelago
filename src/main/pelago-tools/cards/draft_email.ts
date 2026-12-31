import { DRAFT_EMAIL_SHARED_CARD } from '../../../shared/pelago-tools/cards/draft_email'
import type { PelagoToolCard } from '../tool-card-types'

export const DRAFT_EMAIL_CARD = {
  ...DRAFT_EMAIL_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Create a reviewable email draft in Pelago Email Draft-Only Bridge (DLP-checked; autonomous sending is structurally disabled \u2014 the human owner reviews and exports/sends externally).',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        to: {
          type: 'array',
          description: 'Recipient email addresses (1 to 20).',
          items: { type: 'string' }
        },
        cc: {
          type: 'array',
          description: 'Optional CC email addresses.',
          items: { type: 'string' }
        },
        subject: { type: 'string', description: 'Email subject line.' },
        body: {
          type: 'string',
          description: 'Plain-text email draft body (secrets are blocked by outbound DLP).'
        },
        in_reply_to: {
          type: 'string',
          description: 'Optional RFC Message-ID this draft replies to.'
        },
        source_email_id: {
          type: 'string',
          description: 'Optional ingested inbox item ID this draft responds to.'
        }
      },
      required: ['to', 'subject', 'body']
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
    noFuzzyTarget: false
  },
  cliTier: 'host' as const,
  fromFile: { kind: 'raw_text' as const, field: 'body' },
  delegationActivity: {
    kind: 'simple' as const,
    copyKey: 'toolEmail' as const
  },
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: null
} satisfies PelagoToolCard
