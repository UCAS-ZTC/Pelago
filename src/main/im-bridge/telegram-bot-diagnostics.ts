// Telegram command sanitization & trilingual live bridge diagnostic probe (getMe, webhook, commands).
import { z } from 'zod'
import type {
  ImChannelDiagnosticReport,
  ImDiagnosticCheckItem
} from '../../shared/im-bridge/im-bridge-diagnostics-schemas'
import type { ImBridgeOwnerBinding } from '../../shared/im-bridge/im-bridge-schemas'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import { scrubImTransportError } from './im-bridge-channel-delivery'
import { imDiagCopy } from './im-bridge-diagnostics-i18n'
import type { ImBridgeLocale } from './im-bridge-i18n'
import type { TelegramBotRpcTransport } from './telegram-bot-rpc'
import type { TelegramBotCommand } from './telegram-bot-types'

const TELEGRAM_MAX_COMMANDS = 100
const TELEGRAM_COMMAND_NAME_RE = /^[a-z0-9_]{1,32}$/

const TelegramWebhookInfoSchema = z.looseObject({
  url: z.string().optional(),
  pending_update_count: z.number().optional(),
  last_error_message: z.string().optional()
})

const TelegramCommandListSchema = z.array(
  z.looseObject({ command: z.string(), description: z.string().optional() })
)

/** Enforces Telegram Bot API `setMyCommands` limits (<=100 commands, `^[a-z0-9_]{1,32}$`, 1..256 char description). */
export function sanitizeTelegramBotCommands(
  commands: readonly TelegramBotCommand[]
): TelegramBotCommand[] {
  const out: TelegramBotCommand[] = []
  const seen = new Set<string>()
  for (const item of commands) {
    if (out.length >= TELEGRAM_MAX_COMMANDS) {
      break
    }
    const name = item.command.trim().replace(/^\/+/, '').toLowerCase()
    if (!TELEGRAM_COMMAND_NAME_RE.test(name) || seen.has(name)) {
      continue
    }
    seen.add(name)
    const desc = sliceAtCodeUnitLimit(item.description.replace(/[\r\n]+/g, ' ').trim(), 256)
    out.push({ command: name, description: desc || name })
  }
  return out
}

export async function probeTelegramBridgeDiagnostics(args: {
  rpc: TelegramBotRpcTransport
  commands: readonly TelegramBotCommand[]
  pairedOwner: ImBridgeOwnerBinding | null
  locale?: ImBridgeLocale
  syncCommands?: boolean
  onCommandSyncResult?: (sync: { ok: boolean; count: number; error?: string }) => void
  signal?: AbortSignal
}): Promise<ImChannelDiagnosticReport> {
  const copy = imDiagCopy(args.locale)
  const checkedAt = Date.now()
  const checks: ImDiagnosticCheckItem[] = []
  const redact = (raw: string) => scrubImTransportError(args.rpc.redactToken(raw))
  let botIdentity: string | undefined

  let meOk = false
  try {
    const me = await args.rpc.getMe(args.signal)
    meOk = true
    botIdentity = me.username ? `@${me.username}` : me.first_name
    checks.push({
      id: 'bot_token',
      status: 'pass',
      label: copy.checkBotToken,
      detail: copy.telegramTokenVerified(botIdentity, me.id)
    })
  } catch (err) {
    checks.push({
      id: 'bot_token',
      status: 'fail',
      label: copy.checkBotToken,
      detail: redact(err instanceof Error ? err.message : String(err))
    })
  }

  if (meOk) {
    try {
      const info = await args.rpc.callMethod('getWebhookInfo', TelegramWebhookInfoSchema, undefined, {
        signal: args.signal
      })
      const activeUrl = info.url?.trim()
      if (activeUrl) {
        checks.push({
          id: 'webhook_conflict',
          status: 'warn',
          label: copy.checkWebhook,
          detail: copy.telegramWebhookConflict(redact(activeUrl))
        })
      } else {
        checks.push({
          id: 'webhook_conflict',
          status: 'pass',
          label: copy.checkWebhook,
          detail: copy.telegramWebhookClear
        })
      }
    } catch (err) {
      checks.push({
        id: 'webhook_conflict',
        status: 'warn',
        label: copy.checkWebhook,
        detail: redact(err instanceof Error ? err.message : String(err))
      })
    }
  } else {
    checks.push({ id: 'webhook_conflict', status: 'skipped', label: copy.checkWebhook })
  }

  if (meOk) {
    const sanitized = sanitizeTelegramBotCommands(args.commands)
    try {
      if (args.syncCommands === false) {
        const current = await args.rpc.callMethod(
          'getMyCommands',
          TelegramCommandListSchema,
          undefined,
          { signal: args.signal }
        )
        const remoteByName = new Map(
          current.map((c) => [c.command.trim().toLowerCase(), (c.description ?? '').trim()])
        )
        const drifted = sanitized
          .filter((exp) => {
            const got = remoteByName.get(exp.command)
            return got === undefined || got !== exp.description
          })
          .map((exp) => `/${exp.command}`)
        const allMatch = drifted.length === 0 && current.length >= sanitized.length
        if (allMatch) {
          args.onCommandSyncResult?.({ ok: true, count: sanitized.length })
        }
        checks.push({
          id: 'commands_sync',
          status: allMatch ? 'pass' : 'warn',
          label: copy.checkCommandsSync,
          detail: allMatch
            ? copy.telegramCommandsPresent(current.length)
            : current.length < sanitized.length
              ? copy.telegramCommandsMissing(current.length)
              : copy.telegramCommandsDrift(drifted.slice(0, 4).join(', '))
        })
      } else {
        await args.rpc.setMyCommands(sanitized, args.signal)
        args.onCommandSyncResult?.({ ok: true, count: sanitized.length })
        checks.push({
          id: 'commands_sync',
          status: 'pass',
          label: copy.checkCommandsSync,
          detail: copy.telegramCommandsSynced(sanitized.length)
        })
      }
    } catch (err) {
      const errDetail = redact(err instanceof Error ? err.message : String(err))
      args.onCommandSyncResult?.({ ok: false, count: 0, error: errDetail })
      checks.push({
        id: 'commands_sync',
        status: 'warn',
        label: copy.checkCommandsSync,
        detail: errDetail
      })
    }
  } else {
    checks.push({ id: 'commands_sync', status: 'skipped', label: copy.checkCommandsSync })
  }

  checks.push({
    id: 'owner_pairing',
    status: args.pairedOwner ? 'pass' : 'warn',
    label: copy.checkOwnerPairing,
    detail: args.pairedOwner
      ? copy.telegramPairedDetail(args.pairedOwner.ownerDisplayName || args.pairedOwner.ownerUserId)
      : copy.telegramUnpairedDetail
  })

  const hasFail = checks.some((c) => c.status === 'fail')
  const summary = hasFail
    ? (checks.find((c) => c.status === 'fail')?.detail ?? copy.telegramFailedSummary)
    : args.pairedOwner
      ? copy.telegramHealthyPaired
      : copy.telegramHealthyUnpaired

  return {
    channel: 'telegram',
    checkedAt,
    ok: !hasFail,
    summary,
    ...(botIdentity ? { botIdentity } : {}),
    checks
  }
}
