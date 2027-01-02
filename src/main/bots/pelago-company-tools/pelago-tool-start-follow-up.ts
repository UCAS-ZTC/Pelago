// Antigravity and Codex take their tools in when a turn begins: one that is ready later never joins the turn that runs.
// An employee who wants such a tool ends its turn, and is told here as soon as the tool is there, or that it failed.
import { fenceQuotedText } from '../../../shared/quoted-text-fence'
import type { PelagoDigestLocale } from '../../../shared/ztc-bots/pelago-operating-digest-rpc'
import { toolReachEnglish, type PelagoToolReach } from '../../../shared/ztc-bots/pelago-tool-reach'
import { toolResultNoticeHeader } from '../../../shared/ztc-bots/pelago-tool-result-notice-text'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { resolveHostDigestLocale } from '../pelago-org/pelago-operating-digest-labels'
import type { sendWorkMessageToBot } from '../pelago-org/pelago-work-message'
import { companyToolStates } from './pelago-company-tool-state'
import { COMPANY_TOOL_WORDS } from './pelago-company-tool-words'
import { goOnWithTool, toolNoticeName } from './pelago-tool-sign-in-done'
import { endWaitForToolStart, waitForToolStart } from './pelago-tool-start-waiting'

type StartedTool = { id: string; name: string; title: string }

/** For a person the quoted line; the employee also reads how to go on. */
export function toolStartedMessage(
  tool: Pick<StartedTool, 'name' | 'title'>,
  failed: PelagoToolReach | null,
  locale: PelagoDigestLocale
): string {
  const words = COMPANY_TOOL_WORDS[locale]
  return [
    toolResultNoticeHeader(failed ? 'failed' : 'done', toolNoticeName(tool.name)),
    '',
    fenceQuotedText(failed ? words.didNotStart(tool.title) : words.started(tool.title)),
    failed
      ? `"${tool.name}" did not start: ${toolReachEnglish(failed)}. Finish the work without it, and say plainly what could not be done because of that.`
      : `"${tool.name}" is ready. Its tools are there from this turn on (mcp__${tool.name}__<tool>). Go on with the work you needed it for. If that is done already, answer in one short sentence.`
  ].join('\n')
}

/** `started` answers whether it is there. The chat is told once, however often its turn asked since `since`. */
export async function goOnWhenToolStarted(
  { runtime, botId, sessionId, tool, since }: { runtime: OrcaRuntimeService; botId: string; sessionId: string; tool: StartedTool; since: number },
  started: Promise<boolean>,
  send?: typeof sendWorkMessageToBot
): Promise<void> {
  if (!waitForToolStart(sessionId, tool.id, since)) {
    return
  }
  let isToldReady = false
  try {
    const isThere = await started.catch(() => false)
    const [reach] = await companyToolStates().reachOf([{ kind: 'tool_server', id: tool.id }])
    // What the last try found, also while somebody else tries it again.
    const isGood = isThere || (reach?.checkedAt !== undefined && reach.problem === undefined)
    const failed = isGood ? null : { ...reach, state: 'fails' as const }
    await goOnWithTool(
      runtime,
      { botId, sessionId },
      toolStartedMessage(tool, failed, resolveHostDigestLocale(runtime)),
      send
    )
    isToldReady = isGood
  } catch (error) {
    console.warn('[tool-start] a chat could not be told that a tool is ready', error)
  } finally {
    endWaitForToolStart(sessionId, tool.id, isToldReady)
  }
}
