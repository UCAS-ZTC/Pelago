// Tells a chat once that a connected tool is not there, with the reason and what helps. The same line is not written
// again while nothing changed: a tool that worked in between, or that fails for another reason, is news.
import { AGENT_SESSION_TURN_NOTICE_PRESENTATION } from '../../../shared/agent-session/journal/agent-session-turn-notice'
import { isBotGroupMemberSession } from '../../../shared/bots/bot-group'
import {
  TOOL_NEEDS_FRAME_KIND,
  toolNeedsText,
  type PelagoToolNeeds
} from '../../../shared/ztc-bots/pelago-tool-needs-row'
import type { PelagoToolReach } from '../../../shared/ztc-bots/pelago-tool-reach'
import {
  boundPayload,
  PROVIDER_FRAME_PAYLOAD_LIMITS
} from '../../native-chat/agent-session-journal/item-lifecycle/journal-payload-bounds'
import { appendOrcaChatCard } from '../../runtime/orca-chat-card'
import type { PelagoDigestLocale } from '../../../shared/ztc-bots/pelago-operating-digest-rpc'
import { resolveHostDigestLocale } from '../pelago-org/pelago-operating-digest-labels'
import { companyToolStates } from './pelago-company-tool-state'

let language = (): PelagoDigestLocale => resolveHostDigestLocale(null)

/** The window draws the line in its own words; this one is for places that show the text. */
export function setToolNoticeLanguage(read: () => PelagoDigestLocale): void {
  language = read
}

/** A tool server an employee may use that is not there. */
export type MissingTool = {
  name: string
  title: string
  /** In this computer's list; null for the employee's own. */
  serverId: string | null
  reach: PelagoToolReach
  /** When it last worked. */
  okAt: number | null
}

/** The row gives a short reason; the whole one stands in the settings. */
const MAX_WHY = 140

const needsOf = ({ serverId, title, reach }: MissingTool): PelagoToolNeeds => ({
  serverId,
  name: title.slice(0, 200) || 'tool',
  need: reach.state === 'starting' ? 'starting' : (reach.problem ?? 'other'),
  ...(reach.detail ? { detail: reach.detail.slice(0, MAX_WHY) } : {})
})

export async function tellChatAboutTool(
  { sessionId, botId }: { sessionId: string; botId: string | null },
  tool: MissingTool,
  append: typeof appendOrcaChatCard = appendOrcaChatCard
): Promise<void> {
  if (isBotGroupMemberSession(sessionId)) {
    return
  }
  const needs = needsOf(tool)
  if (botId && tool.serverId && needs.need === 'sign_in_needed') {
    companyToolStates().addWaiter({ kind: 'tool_server', id: tool.serverId }, { botId, sessionId })
  }
  await append(
    sessionId,
    {
      messageId: `tool-needs:${tool.serverId ?? `own:${tool.name}`}:${needs.need}:${tool.okAt ?? 0}`,
      body: {
        kind: 'status',
        text: toolNeedsText(needs, language()),
        presentation: AGENT_SESSION_TURN_NOTICE_PRESENTATION,
        providerFrame: {
          provider: 'orca',
          kind: TOOL_NEEDS_FRAME_KIND,
          payload: boundPayload(JSON.stringify(needs), PROVIDER_FRAME_PAYLOAD_LIMITS)
        }
      }
    },
    'saying in a chat that a tool is not there'
  )
}
