// The owner has signed in to a tool of this computer's list. It is tried at once, so that every place shows that it
// works, and the chats that asked for the sign-in go on with their work.
import { fenceQuotedText } from '../../../shared/quoted-text-fence'
import type { PelagoDigestLocale } from '../../../shared/ztc-bots/pelago-operating-digest-rpc'
import {
  TOOL_RESULT_SOURCE,
  toolResultNoticeHeader
} from '../../../shared/ztc-bots/pelago-tool-result-notice-text'
import { isRuntimeEmergencyStopped } from '../../automations/emergency-stop/automation-emergency-stop-gate'
import { isAutomaticSessionOrigin } from '../../automations/emergency-stop/automation-emergency-stop-session-origin'
import { readHostEntries } from '../../mcp-servers/mcp-host-list'
import { mcpHostListFolder } from '../../mcp-servers/mcp-host-list-folder'
import { onMcpHostListSignInChanged } from '../../mcp-servers/mcp-host-list-sign-in'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { mintAgentSessionOperationId } from '../../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { readBotToolCredentialsReader } from '../bot-tool-credentials-async'
import { resolveHostDigestLocale } from '../pelago-org/pelago-operating-digest-labels'
import { sendWorkMessageToBot } from '../pelago-org/pelago-work-message'
import { botToolSignInStatusOf } from '../tool-oauth/bot-tool-oauth-tokens'
import { companyToolContext } from './pelago-company-tool-context'
import type { ToolSignInWaiter } from './pelago-company-tool-record'
import { companyToolStates } from './pelago-company-tool-state'
import { titleOfToolEntry } from './pelago-company-tool-title'
import { tryCompanyTool } from './pelago-company-tool-try'
import { COMPANY_TOOL_WORDS } from './pelago-company-tool-words'
import { setToolNoticeLanguage } from './pelago-tool-chat-notice'

export type SignInDonePorts = {
  listFolder?: () => string
  tryTool?: (id: string) => Promise<{ ok: boolean }>
  send?: typeof sendWorkMessageToBot
}

export const toolNoticeName = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'tool'

/** For a person the first part; the employee also reads how to go on. */
export const signedInMessage = (tool: { name: string; title: string }, locale: PelagoDigestLocale): string =>
  [
    toolResultNoticeHeader('done', toolNoticeName(tool.name)),
    '',
    fenceQuotedText(COMPANY_TOOL_WORDS[locale].signedIn(tool.title)),
    `The owner signed in to "${tool.name}". Its tools are there from this turn on (mcp__${tool.name}__<tool>). Go on with the work you needed it for. If that is done already, answer in one short sentence.`
  ].join('\n')

/** Not to an employee who is paused or gone, and not on its own during an emergency stop. */
export async function goOnWithTool(
  runtime: OrcaRuntimeService,
  { botId, sessionId }: ToolSignInWaiter,
  message: string,
  send: typeof sendWorkMessageToBot = sendWorkMessageToBot
): Promise<void> {
  const bot = runtime.bots.list().find((entry) => entry.id === botId)
  const isStopped =
    (await isRuntimeEmergencyStopped(runtime)) && (await isAutomaticSessionOrigin(runtime, sessionId))
  if (!bot || bot.paused || isStopped) {
    return
  }
  await send(runtime, bot, sessionId, message, {
    source: TOOL_RESULT_SOURCE,
    messageId: mintAgentSessionOperationId(Date.now()),
    delivery: 'queue'
  })
}

/** Looks through the list for tools that are signed in to now and were not when they were last asked. */
export async function followToolSignIns(runtime: OrcaRuntimeService, ports: SignInDonePorts = {}): Promise<void> {
  const folder = (ports.listFolder ?? mcpHostListFolder)()
  const tryTool = ports.tryTool ?? ((id: string) => tryCompanyTool({ id, kind: 'tool_server' }, companyToolContext(runtime)))
  const { entries } = await readHostEntries(folder)
  const reader = await readBotToolCredentialsReader(folder)
  const signedIn = entries.filter(({ server }) => {
    const credential = 'url' in server ? server.credential : undefined
    return credential !== undefined && botToolSignInStatusOf(reader.oauth(credential))?.state === 'signed-in'
  })
  const states = companyToolStates()
  const reach = await states.reachOf(signedIn.map(({ id }) => ({ kind: 'tool_server', id })))
  for (const [index, entry] of signedIn.entries()) {
    const waiters = await states.takeWaiters({ kind: 'tool_server', id: entry.id })
    if (waiters.length === 0 && reach[index]?.problem !== 'sign_in_needed') {
      continue
    }
    const { ok } = await tryTool(entry.id)
    if (!ok) {
      // Signed in, but not there yet: they still wait, for the next time a sign-in is looked at.
      waiters.forEach((waiter) => states.addWaiter({ kind: 'tool_server', id: entry.id }, waiter))
    }
    for (const waiter of ok ? waiters : []) {
      const tool = { name: entry.server.name, title: titleOfToolEntry(entry) }
      await goOnWithTool(runtime, waiter, signedInMessage(tool, resolveHostDigestLocale(runtime)), ports.send).catch((error: unknown) =>
        console.warn('[tool-sign-in] a chat could not be told that a tool can be used now', error)
      )
    }
  }
}

let installed: { runtime: OrcaRuntimeService; stop: () => void } | null = null

export function installToolSignInFollowUp(runtime: OrcaRuntimeService): void {
  if (installed?.runtime === runtime) {
    return
  }
  installed?.stop()
  setToolNoticeLanguage(() => resolveHostDigestLocale(runtime))
  // One after the other: a sign-in is announced several times while it is stored.
  let queue: Promise<void> = Promise.resolve()
  const stop = onMcpHostListSignInChanged(() => {
    queue = queue
      .then(() => followToolSignIns(runtime))
      .catch((error: unknown) => console.warn('[tool-sign-in] could not follow a sign-in', error))
  })
  installed = { runtime, stop }
}
