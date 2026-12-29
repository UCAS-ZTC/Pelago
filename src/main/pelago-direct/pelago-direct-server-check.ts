// What a call of `server_run` or `server_copy` asks for, looked up afresh each time: which server, whether this
// employee may use it, whether it only looks. Read again after an answer and once more when it runs.
import { posix } from 'node:path'
import type { PelagoComputer } from '../../shared/ztc-bots/pelago-company-tool'
import {
  getHostPelagoCredentialVaultStore,
  type PelagoCredentialVaultStore
} from '../bots/pelago-vault/pelago-credential-vault-store'
import type { DirectToolRunContext } from './pelago-direct-tool-runner'
import { isSecretServerPath, isServerLook } from './pelago-direct-server-looks'
import {
  isServerToolName,
  SERVER_RUN_DEFAULT_SECONDS,
  SERVER_RUN_MAX_SECONDS
} from './pelago-direct-server-tool-defs'
import { resolveVaultDownloadTarget } from './pelago-direct-vault-download'
import { resolveVaultCallerScope } from './pelago-direct-vault-precheck'
import { expandSecretScrubVariants } from './pelago-direct-vault-scrubber'
import { resolveVaultUploadFile } from './pelago-direct-vault-upload'

const MAX_COMMAND_LENGTH = 32_000
const MAX_INPUT_LENGTH = 1_000_000
const MIN_SECRET_LENGTH = 6

export type ServerWork =
  | { do: 'run'; command: string; folder?: string; seconds: number; input?: string }
  | { do: 'send' | 'fetch'; from: string; to: string }

export type ServerCall = {
  ok: true
  entryId: string
  entryUpdatedAt: number
  /** The server's name, as the owner wrote it. */
  name: string
  computer: PelagoComputer
  /** The employee who asks; null for the owner's own chat. */
  by: { botId: string; name: string } | null
  work: ServerWork
  /** Nothing on the server changes, and nothing secret comes back. */
  isLook: boolean
  secret: string
  passphrase: string | null
  /** Everything of this entry that may not be seen. */
  secrets: string[]
}
export type ServerRefusal = { ok: false; reason: string; entryId?: string; name?: string }

const text = (args: Record<string, unknown>, key: string): string =>
  typeof args[key] === 'string' ? args[key].trim() : ''

function workOf(tool: string, args: Record<string, unknown>): ServerWork | string {
  if (tool === 'server_run') {
    const command = text(args, 'command')
    const input = typeof args.input === 'string' && args.input !== '' ? args.input : undefined
    if (!command) {
      return 'server_run needs "server" and "command".'
    }
    if (command.length > MAX_COMMAND_LENGTH || (input?.length ?? 0) > MAX_INPUT_LENGTH) {
      return 'The command or its input is too long. Copy a file with server_copy instead.'
    }
    const wanted = Number(args.timeout_seconds ?? SERVER_RUN_DEFAULT_SECONDS)
    const folder = text(args, 'folder')
    return {
      do: 'run',
      command,
      seconds: Number.isFinite(wanted) ? Math.min(SERVER_RUN_MAX_SECONDS, Math.max(1, Math.floor(wanted))) : SERVER_RUN_DEFAULT_SECONDS,
      ...(folder ? { folder } : {}),
      ...(input === undefined ? {} : { input })
    }
  }
  const [from, to, direction] = [text(args, 'from'), text(args, 'to'), text(args, 'direction')]
  if (!from || !to || (direction !== 'to_server' && direction !== 'from_server')) {
    return 'server_copy needs "server", "from", "to" and "direction" (to_server or from_server).'
  }
  return direction === 'to_server'
    ? { do: 'send', from, to }
    : { do: 'fetch', from, to: /[\\/]$/.test(to) ? `${to}${posix.basename(from)}` : to }
}

const isLookOf = (work: ServerWork): boolean =>
  work.do === 'run'
    ? isServerLook(work.command)
    : work.do === 'fetch' && !isSecretServerPath(work.from)

/** A saved password or key in a command would lie on the server, in its history and its process list. */
function holdsSecret(work: ServerWork, secrets: readonly string[]): boolean {
  const written = Object.values(work).filter((value): value is string => typeof value === 'string').join('\n')
  return expandSecretScrubVariants(secrets.filter((secret) => secret.trim().length >= MIN_SECRET_LENGTH)).some(
    (variant) => variant.length >= MIN_SECRET_LENGTH && written.includes(variant)
  )
}

type ServerCheckInput = {
  toolName: string
  args: Record<string, unknown>
  ctx: DirectToolRunContext
  baseSecrets: readonly string[]
  vaultStore?: PelagoCredentialVaultStore
}

/** With a line in the record of the server when it is refused. */
export async function checkServerCall(input: ServerCheckInput): Promise<ServerCall | ServerRefusal> {
  const call = await readServerCall(input)
  if (!call.ok && call.entryId) {
    const store = input.vaultStore ?? getHostPelagoCredentialVaultStore()
    await store
      .recordProxyAudit('proxy_denied', call.entryId, call.name ?? call.entryId, `bot=${input.ctx.botId ?? 'owner'} tool=${input.toolName} reason=refused`)
      .catch(() => undefined)
  }
  return call
}

async function readServerCall(input: ServerCheckInput): Promise<ServerCall | ServerRefusal> {
  const { toolName, args, ctx } = input
  const refuse = (reason: string, entryId?: string, name?: string): ServerRefusal => ({
    ok: false, reason, ...(entryId ? { entryId, name: name ?? entryId } : {})
  })
  if (!isServerToolName(toolName) || ctx.actsForOwner !== true) {
    return refuse('A server can be used only while you work for your owner.')
  }
  const work = workOf(toolName, args)
  if (typeof work === 'string') {
    return refuse(work)
  }
  const store = input.vaultStore ?? getHostPelagoCredentialVaultStore()
  const scope = await resolveVaultCallerScope(ctx)
  const servers = (await store.listAuthorizedMetadataForScope(scope)).filter((item) => item.computer)
  const wanted = text(args, 'server').toLowerCase()
  const matches = (key: 'id' | 'alias' | 'label') =>
    servers.filter((item) => item[key]?.toLowerCase() === wanted)
  const found = [matches('id'), matches('alias'), matches('label')].find((some) => some.length > 0) ?? []
  if (found.length !== 1) {
    const names = servers.map((item) => `"${item.label}" (${item.alias ?? item.id})`).join(', ')
    return refuse(
      found.length > 1
        ? `Several servers have this name. Use the id: ${names}.`
        : names
          ? `You have no server of this name. Yours: ${names}.`
          : 'Your owner has saved no server for you.'
    )
  }
  const resolved = await store.resolveAuthorizedSecretForProxy({ entryRef: found[0]!.id, scope })
  if (!resolved.ok) {
    return refuse(resolved.reason, resolved.entryId, resolved.entryLabel)
  }
  const { entry, secretValue, secondarySecret, allEntrySecrets } = resolved
  if (!entry.computer) {
    return refuse('This server was changed meanwhile. Look it up again.', entry.id, entry.label)
  }
  const secrets = [...new Set([secretValue, ...(secondarySecret ? [secondarySecret] : []), ...allEntrySecrets])]
  if (holdsSecret(work, [...input.baseSecrets, ...secrets])) {
    return refuse('Refused: a saved password or key stands in it. Pelago signs in itself.', entry.id, entry.label)
  }
  try {
    if (work.do === 'send') {
      await resolveVaultUploadFile(work.from, ctx, { code: true })
    } else if (work.do === 'fetch') {
      await resolveVaultDownloadTarget(work.to, ctx, { mustBeNew: true })
    }
  } catch (error) {
    return refuse(`Nothing was copied. ${error instanceof Error ? error.message : String(error)}`, entry.id, entry.label)
  }
  return {
    ok: true,
    entryId: entry.id,
    entryUpdatedAt: entry.updatedAt,
    name: entry.label,
    computer: entry.computer,
    by: scope.botId === null ? null : { botId: scope.botId, name: scope.botName ?? scope.botId },
    work,
    isLook: isLookOf(work),
    secret: secretValue,
    passphrase: secondarySecret,
    secrets
  }
}
