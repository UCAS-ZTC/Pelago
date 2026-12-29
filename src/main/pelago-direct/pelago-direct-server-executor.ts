// Runs `server_run` and `server_copy`. The password goes into the sign-in and nowhere else.
import { basename } from 'node:path'
import type { PelagoCredentialVaultBotMeta } from '../../shared/ztc-bots/pelago-credential-vault-schema'
import type { Client } from 'ssh2'
import { COMPANY_TOOL_PROBLEM_OF } from '../../shared/ztc-bots/pelago-computer-words'
import { withComputer } from '../bots/pelago-computers/pelago-computer-connections'
import { noteToolResult } from '../bots/pelago-company-tools/pelago-company-tool-state'
import { fetchFile, MAX_COPY_BYTES, sendFile } from '../bots/pelago-computers/pelago-computer-copy'
import {
  runOnComputer,
  type ComputerOutput,
  type ComputerRun
} from '../bots/pelago-computers/pelago-computer-run'
import { PelagoComputerError } from '../bots/pelago-computers/pelago-computer-sign-in'
import {
  getHostPelagoCredentialVaultStore,
  type PelagoCredentialVaultStore
} from '../bots/pelago-vault/pelago-credential-vault-store'
import { checkServerCall, type ServerCall } from './pelago-direct-server-check'
import { serverCallAsks, serverWorkWords } from './pelago-direct-server-governance'
import type { PelagoDirectServerToolName } from './pelago-direct-server-tool-defs'
import type { DirectToolExecutionOutput, DirectToolRunContext } from './pelago-direct-tool-runner'
import { resolveVaultDownloadTarget, writeVaultDownload } from './pelago-direct-vault-download'
import {
  hasExecutableMagicHeader,
  piecesToScan,
  scanDownloadedVaultBinary
} from './pelago-direct-vault-file-guards'
import { scrubVaultProxyText } from './pelago-direct-vault-scrubber'
import { readVaultUploadFile, resolveVaultUploadFile } from './pelago-direct-vault-upload'

const COPY_TIMEOUT_MS = 10 * 60_000
const OUTPUT_CHARS = { start: 5_000, end: 11_000 }
const ERROR_CHARS = { start: 1_500, end: 3_500 }

type Scrub = (text: string) => string
type Done = { text: string; isError: boolean; exitCode?: number }

/** How a server stands in the list of saved services. */
export function serverForList(item: PelagoCredentialVaultBotMeta): Record<string, unknown> | null {
  const { computer } = item
  return computer
    ? {
        kind: 'server',
        id: item.id,
        alias: item.alias ?? null,
        name: item.label,
        address: `${computer.host}:${computer.port}`,
        user: computer.user,
        ...(item.howToUse ? { howToUse: item.howToUse } : {}),
        changesAskYourOwner: computer.use === 'ask',
        use: 'server_run runs a command on it, server_copy copies a file'
      }
    : null
}

/** Scrubbed before it is cut, so that no half of a password stays at the edge. */
function shown(output: ComputerOutput, limit: { start: number; end: number }, scrub: Scrub): string {
  const [head, tail] = [scrub(output.head), scrub(output.tail)]
  const isWhole = output.dropped === 0 && head.length <= limit.start + limit.end
  if (isWhole) {
    return head.trimEnd()
  }
  const end = output.dropped === 0 ? head : tail
  return `${head.slice(0, limit.start)}\n\n[... cut here; write a long output into a file on the server and look at parts of it ...]\n\n${end.slice(-limit.end).trimEnd()}`
}

function runWords(run: ComputerRun, seconds: number, scrub: Scrub): Done {
  const output = shown(run.output, OUTPUT_CHARS, scrub)
  const errors = shown(run.errors, ERROR_CHARS, scrub)
  const mayRunOn = run.hasEnded ? '' : ' The server did not confirm that it ended: look whether it still runs.'
  const how = {
    done: run.endedBy ? `Ended by signal ${run.endedBy}.` : `Exit code: ${run.exitCode ?? 'unknown'}`,
    timed_out: `Not finished after ${seconds} s, so it was ended.${mayRunOn} Start longer work in the background: nohup <command> > job.log 2>&1 &`,
    stopped: `Stopped before it was done.${mayRunOn}`,
    lost: 'The connection broke off while it ran. It may still run on the server; look before you run it again.'
  }[run.ended]
  return {
    text: [how, `Output:\n${output || '(none)'}`, ...(errors ? [`Errors:\n${errors}`] : [])].join('\n\n'),
    isError: run.ended !== 'done' || run.exitCode !== 0,
    ...(run.exitCode === null ? {} : { exitCode: run.exitCode })
  }
}

async function checkFetched(bytes: Uint8Array, name: string, secrets: readonly string[]): Promise<void> {
  if (hasExecutableMagicHeader(bytes)) {
    throw new Error('It is a program or a script, and those are not brought to this computer.')
  }
  for await (const piece of piecesToScan(bytes, secrets)) {
    const scan = scanDownloadedVaultBinary({ bytes: piece, fileName: name, secrets })
    if (!scan.safe) {
      throw new Error(scan.category === 'vault_secret' ? 'It holds a saved password or key.' : scan.reason)
    }
  }
}

export async function execDirectServerTool(
  toolName: PelagoDirectServerToolName,
  args: Record<string, unknown>,
  ctx: DirectToolRunContext,
  secrets: readonly string[],
  store: PelagoCredentialVaultStore = getHostPelagoCredentialVaultStore()
): Promise<DirectToolExecutionOutput> {
  const who = `bot=${ctx.botId ?? 'owner'} tool=${toolName}`
  const call = await checkServerCall({ toolName, args, ctx, baseSecrets: secrets, vaultStore: store })
  if (!call.ok) {
    return { text: scrubVaultProxyText(call.reason, [], null, secrets), isError: true }
  }
  const { work, computer } = call
  const scrub: Scrub = (text) => scrubVaultProxyText(text, call.secrets, computer.user, secrets)
  const pinned = ctx.pinnedVaultApproval
  const isStale = pinned && (pinned.entryId !== call.entryId || pinned.entryUpdatedAt !== call.entryUpdatedAt)
  // Nothing should come this far unasked; if it does, it stops here.
  if (isStale || (ctx.botId && !pinned && serverCallAsks(call, ctx.governancePolicy))) {
    await store.recordProxyAudit('proxy_denied', call.entryId, call.name, `${who} reason=${isStale ? 'stale_approval' : 'not_asked'}`).catch(() => undefined)
    return {
      text: isStale ? 'The server was changed after the approval. Try again.' : 'Your owner has to approve this first.',
      isError: true
    }
  }
  const signal = ctx.signal ?? new AbortController().signal
  const basis = pinned?.basis ?? (ctx.botId ? (call.isLook ? 'look' : 'free') : 'chat')
  let isSignedIn = false
  let done: Done
  try {
    const onServer: OnServer = (stop, act) =>
      withComputer(call, stop, (client) => {
        isSignedIn = true
        return act(client)
      }, store)
    done = await doWork(call, ctx, [...secrets, ...call.secrets], signal, scrub, onServer)
    noteUse(call, null, isSignedIn)
  } catch (error) {
    noteUse(call, error, isSignedIn)
    done = { text: scrub(`Nothing was done. ${error instanceof Error ? error.message : String(error)}`), isError: true }
  }
  const said = scrub(work.do === 'run' ? work.command : `${work.do} ${work.from} -> ${work.to}`)
  const result = done.exitCode ?? (done.isError ? 'failed' : 'ok')
  await store
    .recordProxyAudit('proxy_used', call.entryId, call.name, `${who} exit=${result} basis=${basis} command=${said.replace(/\s+/g, ' ').slice(0, 120)}`)
    .catch(() => undefined)
  return {
    text: `Server: ${scrub(call.name)} (${computer.user}@${computer.host})\n${done.text}`,
    isError: done.isError,
    untrustedSourceLabel: `From the server ${scrub(call.name)}`,
    vaultAuditMeta: {
      vaultEntryId: call.entryId,
      vaultEntryLabel: call.name,
      targetHost: computer.host,
      basis,
      ...(done.exitCode === undefined ? {} : { statusCode: done.exitCode }),
      ...(call.isLook ? {} : { serverWork: scrub(serverWorkWords(work, call.name)), command: said })
    }
  }
}

type OnServer = <T>(stop: AbortSignal, act: (client: Client) => Promise<T>) => Promise<T>

/** Signed in is fine, whatever the command or the file came to. A call that never got to the server says nothing. */
function noteUse(call: ServerCall, error: unknown, isSignedIn: boolean): void {
  const tool = { kind: 'computer', id: call.entryId } as const
  const use = call.by ? { use: call.by } : {}
  const problem = error instanceof PelagoComputerError ? COMPANY_TOOL_PROBLEM_OF[error.problem] : null
  if (problem !== null && error instanceof PelagoComputerError) {
    noteToolResult(tool, { ok: false, problem, detail: error.message, ...use })
  } else if (isSignedIn) {
    noteToolResult(tool, { ok: true, ...use })
  }
}

async function doWork(
  call: ServerCall,
  ctx: DirectToolRunContext,
  secrets: readonly string[],
  stop: AbortSignal,
  scrub: Scrub,
  onServer: OnServer
): Promise<Done> {
  const { work } = call
  if (work.do === 'run') {
    const run = await onServer(stop, (client) =>
      runOnComputer(client, { ...work, timeoutMs: work.seconds * 1_000, signal: stop })
    )
    return runWords(run, work.seconds, scrub)
  }
  const signal = AbortSignal.any([stop, AbortSignal.timeout(COPY_TIMEOUT_MS)])
  if (work.do === 'send') {
    const file = await resolveVaultUploadFile(work.from, ctx, { code: true })
    const bytes = await readVaultUploadFile(file, { maxBytes: MAX_COPY_BYTES, secrets, basicLogin: call.computer.user, code: true })
    const name = basename(file.targetPath)
    const sent = await onServer(signal, (client) => sendFile(client, { bytes, name, to: work.to, signal }))
    return {
      text: scrub(`Copied ${file.displayPath} (${bytes.byteLength} bytes) to ${sent.path}.${sent.replaced ? ' It replaced the file that was there.' : ''}`),
      isError: false
    }
  }
  const target = await resolveVaultDownloadTarget(work.to, ctx, { mustBeNew: true })
  const bytes = await onServer(signal, (client) => fetchFile(client, { from: work.from, signal }))
  await checkFetched(bytes, basename(target.targetPath), secrets)
  await writeVaultDownload(target, bytes)
  return { text: scrub(`Copied ${work.from} (${bytes.byteLength} bytes) to ${target.targetPath}.`), isError: false }
}
