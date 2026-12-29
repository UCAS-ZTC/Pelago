// CLI commands for `orca bot card`: list, show, upsert, patch, and remove Hark-style live cards.
import { readUtf8FlagFile } from '../arguments/read-flag-file'
import { ZtcCardUpsertParams } from '../../shared/ztc-cards/ztc-card-schema'
import { formatCardUpsertValidationError } from '../../shared/ztc-cards/ztc-card-validation-error'
import type { ZtcCardRecord } from '../../shared/ztc-cards/ztc-card-types'
import { readStdin } from '../arguments/flag-or-stdin-payload'
import { getBooleanFlag, getOptionalStringFlag } from '../arguments/flags'
import { callerChat } from '../automations/automation-caller-chat'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots, findBot } from './bot'

const READONLY_CARD_EXPORT_KEYS = new Set(['version', 'createdAt', 'updatedAt', 'updatedByBotId'])

async function readTextOrStdin(filePath: string, label: string): Promise<string> {
  if (filePath === '-') {
    return readStdin(label, `Pipe the JSON into this command, or use ${label} <path>.`)
  }
  return readUtf8FlagFile(filePath, label)
}

function parseJsonObject(raw: string, label: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Expected a JSON object.')
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: validated as non-null plain object above.
    return parsed as Record<string, unknown>
  } catch (error) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Invalid ${label} JSON: ${error instanceof Error ? error.message : String(error)}`
    )
  }
}

function stripExportMetadata(input: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input)) {
    if (!READONLY_CARD_EXPORT_KEYS.has(key)) {
      cleaned[key] = value
    }
  }
  return cleaned
}

async function resolveOwnerFlags(
  client: Parameters<typeof callBots>[0],
  flags: Map<string, string | boolean>
): Promise<{ ownerBotId?: string; shared?: boolean }> {
  const shared = getBooleanFlag(flags, 'shared')
  const selector = getOptionalStringFlag(flags, 'bot')
  if (shared && selector) {
    throw new RuntimeClientError('invalid_argument', 'Pass either --shared or --bot, not both.')
  }
  if (shared) {
    return { shared: true }
  }
  if (!selector) {
    return {}
  }
  const bot = await findBot(client, selector)
  return { ownerBotId: bot.id }
}

function parseSpanFlag(raw: string | undefined): 1 | 2 | 'full' | undefined {
  if (raw === undefined) {
    return undefined
  }
  if (raw === '1') {
    return 1
  }
  if (raw === '2') {
    return 2
  }
  if (raw === 'full') {
    return 'full'
  }
  throw new RuntimeClientError(
    'invalid_argument',
    `Invalid --span "${raw}" (expected 1, 2, or full).`
  )
}

function parseMaxPointsFlag(raw: string | undefined): number | undefined {
  if (raw === undefined) {
    return undefined
  }
  const n = Number(raw)
  if (!Number.isInteger(n) || n < 1 || n > 2000) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Invalid --max-points "${raw}" (expected integer 1..2000).`
    )
  }
  return n
}

export const ZTC_BOT_CARD_HANDLERS: Record<string, CommandHandler> = {
  'bot card list': async ({ flags, client, json }) => {
    const shared = getBooleanFlag(flags, 'shared')
    const selector = getOptionalStringFlag(flags, 'bot')
    const botId = shared ? 'shared' : selector ? (await findBot(client, selector)).id : undefined
    const tag = getOptionalStringFlag(flags, 'tag')
    const result = await callBots<{ cards: ZtcCardRecord[] }>(client, 'bots.cards.list', {
      ...(botId ? { botId } : {}),
      ...(tag ? { tag } : {})
    })
    printResult(result, json, ({ cards }) =>
      cards.length === 0
        ? 'No dashboard cards found.'
        : cards
            .map(
              (card) =>
                `${card.pinned ? '* ' : '  '}${card.cardId} [${card.status}] (${card.ownerBotId}) — ${card.title} (v${card.version})`
            )
            .join('\n')
    )
  },

  'bot card show': async ({ flags, client, json }) => {
    const cardId = getOptionalStringFlag(flags, 'card-id')?.trim()
    if (!cardId) {
      throw new RuntimeClientError('invalid_argument', 'Missing <card-id>')
    }
    const owner = await resolveOwnerFlags(client, flags)
    const result = await callBots<{ card: ZtcCardRecord | null }>(client, 'bots.cards.get', {
      ...callerChat(),
      ...owner,
      cardId
    })
    if (!result.result.card) {
      throw new RuntimeClientError('not_found', `Card not found: ${cardId}`)
    }
    printResult(result, json, ({ card }) => JSON.stringify(card, null, 2))
  },

  'bot card upsert': async ({ flags, client, json }) => {
    const cardId = getOptionalStringFlag(flags, 'card-id')?.trim()
    if (!cardId) {
      throw new RuntimeClientError('invalid_argument', 'Missing <card-id>')
    }
    const owner = await resolveOwnerFlags(client, flags)
    const file = getOptionalStringFlag(flags, 'file')
    const payload = file
      ? stripExportMetadata(parseJsonObject(await readTextOrStdin(file, '--file'), '--file'))
      : {}
    if (owner.ownerBotId) {
      delete payload.shared
    } else if (owner.shared) {
      delete payload.ownerBotId
    }
    const titleFlag = getOptionalStringFlag(flags, 'title')?.trim()
    const subtitleFlag = getOptionalStringFlag(flags, 'subtitle')
    const statusFlag = getOptionalStringFlag(flags, 'status')
    const parsedSpan = parseSpanFlag(getOptionalStringFlag(flags, 'span'))
    const tagFlag = getOptionalStringFlag(flags, 'tag')
    const markdownFlag = getOptionalStringFlag(flags, 'markdown')
    const pinnedFlag = getBooleanFlag(flags, 'pin')

    const blocks = Array.isArray(payload.blocks)
      ? payload.blocks
      : markdownFlag !== undefined
        ? [{ type: 'markdown', content: markdownFlag }]
        : []
    const title = titleFlag ?? (typeof payload.title === 'string' ? payload.title : undefined)
    if (!title) {
      throw new RuntimeClientError('invalid_argument', 'Missing --title or "title" in --file JSON')
    }
    const rpcPayload: Record<string, unknown> = {
      ...payload,
      ...callerChat(),
      ...owner,
      cardId,
      title,
      blocks,
      ...(subtitleFlag !== undefined ? { subtitle: subtitleFlag } : {}),
      ...(statusFlag ? { status: statusFlag } : {}),
      ...(parsedSpan !== undefined ? { span: parsedSpan } : {}),
      ...(tagFlag
        ? {
            tags: tagFlag
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean)
          }
        : {}),
      ...(pinnedFlag ? { pinned: true } : {})
    }
    const checked = ZtcCardUpsertParams.safeParse(rpcPayload)
    if (!checked.success) {
      throw new RuntimeClientError(
        'invalid_argument',
        formatCardUpsertValidationError(checked.error, rpcPayload)
      )
    }
    const result = await callBots<{ card: ZtcCardRecord }>(client, 'bots.cards.upsert', rpcPayload)
    printResult(
      result,
      json,
      ({ card }) => `Saved card "${card.cardId}" (${card.ownerBotId}) v${card.version}.`
    )
  },

  'bot card patch': async ({ flags, client, json }) => {
    const cardId = getOptionalStringFlag(flags, 'card-id')?.trim()
    const seriesId = getOptionalStringFlag(flags, 'series')?.trim()
    const x = getOptionalStringFlag(flags, 'x')?.trim()
    const yRaw = getOptionalStringFlag(flags, 'y') ?? getOptionalStringFlag(flags, 'value')
    if (!cardId || !seriesId || !x || yRaw === undefined) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Required: <card-id> --series <id> --x <label> --y <number>'
      )
    }
    const y = Number(yRaw)
    if (!Number.isFinite(y)) {
      throw new RuntimeClientError('invalid_argument', `Invalid numeric value for --y: ${yRaw}`)
    }
    const owner = await resolveOwnerFlags(client, flags)
    const detailFile = getOptionalStringFlag(flags, 'detail-file')
    const detailText = getOptionalStringFlag(flags, 'detail-text')
    const detailTitle = getOptionalStringFlag(flags, 'detail-title')
    const drillDown = detailFile
      ? parseJsonObject(await readTextOrStdin(detailFile, '--detail-file'), '--detail-file')
      : detailText
        ? { title: detailTitle ?? `${seriesId} @ ${x}`, markdown: detailText }
        : undefined
    const maxPoints = parseMaxPointsFlag(getOptionalStringFlag(flags, 'max-points'))
    const blockId = getOptionalStringFlag(flags, 'block')
    const seriesName = getOptionalStringFlag(flags, 'series-name')
    const label = getOptionalStringFlag(flags, 'label')
    const status = getOptionalStringFlag(flags, 'status')
    const subtitle = getOptionalStringFlag(flags, 'subtitle')
    const result = await callBots<{ card: ZtcCardRecord }>(client, 'bots.cards.patchPoint', {
      ...callerChat(),
      ...owner,
      cardId,
      seriesId,
      x,
      y,
      ...(blockId ? { blockId } : {}),
      ...(seriesName ? { seriesName } : {}),
      ...(label ? { label } : {}),
      ...(drillDown ? { drillDown } : {}),
      ...(status ? { status } : {}),
      ...(subtitle ? { subtitle } : {}),
      ...(maxPoints !== undefined ? { maxPoints } : {}),
      ...(getBooleanFlag(flags, 'create-chart') ? { createChart: true } : {})
    })
    printResult(
      result,
      json,
      ({ card }) => `Patched "${card.cardId}" (${seriesId} @ ${x} = ${y}) -> v${card.version}.`
    )
  },

  'bot card remove': async ({ flags, client, json }) => {
    const cardId = getOptionalStringFlag(flags, 'card-id')?.trim()
    if (!cardId) {
      throw new RuntimeClientError('invalid_argument', 'Missing <card-id>')
    }
    const owner = await resolveOwnerFlags(client, flags)
    const result = await callBots<{ removed: boolean }>(client, 'bots.cards.remove', {
      ...callerChat(),
      ...owner,
      cardId
    })
    printResult(result, json, ({ removed }) =>
      removed ? `Removed card "${cardId}".` : `Card "${cardId}" did not exist.`
    )
  }
}
