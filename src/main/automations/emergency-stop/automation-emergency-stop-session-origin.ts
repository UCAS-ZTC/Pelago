// Session-origin classifier for Emergency Stop restart/recovery isolation:
// ONLY blocks sessions started automatically by scheduled tasks, event triggers, or automatic workflows.
// Owner chats, owner face-to-face delegations, manual workflows, and any session whose origin cannot be
// clearly established are treated as owner work and allowed to continue uninterrupted.
import { isOrcaSessionId } from '../../../shared/agent-session/identity/orca-session-address'
import { pelagoWorkOrigin } from '../../../shared/ztc-bots/pelago-work-notice'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { canonicalOrcaSessionId } from '../../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { isPelagosWordToGoOn } from './automation-run-chat-turns'

/** Messages by which a workflow, an event or a call to whoever is responsible begins work. */
const AUTOMATIC_ORIGINS: ReadonlySet<string> = new Set(['pipeline', 'event', 'duty'])
const AUTOMATIC_PIPELINE_TRIGGERS = new Set(['schedule', 'event', 'a2a'])
const MAX_DELEGATION_ORIGIN_DEPTH = 3

type SessionOriginRuntime = Partial<
  Pick<OrcaRuntimeService, 'listAutomationRuns' | 'pelagoOrg' | 'pelagoPipelines' | 'lookAround' | 'bots'>
>

function normalizeSessionId(sessionId: string): string {
  try {
    return isOrcaSessionId(sessionId) ? canonicalOrcaSessionId(sessionId) : sessionId
  } catch {
    return sessionId
  }
}

async function journalSaysAutomaticSession(sessionId: string): Promise<boolean> {
  const host = getStructuredAgentSessionHost()
  if (!host) {
    return false
  }
  try {
    const reads = await host.journalReads(sessionId)
    const { snapshot } = await reads.operationWindow({ latestTurns: 3, withoutToolOutput: true })
    const userMessages = snapshot.items.filter(
      ({ body }) => body.kind === 'message' && body.role === 'user' && !isPelagosWordToGoOn(body)
    )
    if (userMessages.length === 0) {
      return false
    }
    // Check the latest user turn so a shared Home Chat where the owner spoke after an earlier
    // scheduled run is treated as an owner turn.
    const latest = userMessages.at(-1)!
    if (latest.body.kind !== 'message') {
      return false
    }
    if (latest.body.automationRun !== undefined) {
      // "Run now" is the owner's own start.
      return latest.body.automationRun.trigger !== 'manual'
    }
    return AUTOMATIC_ORIGINS.has(pelagoWorkOrigin(latest.body) ?? '')
  } catch {
    // Unreadable or unavailable journal -> fail open to owner work per policy.
    return false
  }
}

async function checkSessionOriginDepth(
  runtime: SessionOriginRuntime,
  sessionId: string,
  depth: number,
  visited: Set<string>
): Promise<boolean> {
  if (!sessionId || depth > MAX_DELEGATION_ORIGIN_DEPTH) {
    return false
  }
  const canonical = normalizeSessionId(sessionId)
  if (visited.has(canonical)) {
    return false
  }
  visited.add(canonical)

  // 1. Look-around & Tidy-up background sessions are always automatic.
  try {
    if (
      runtime.lookAround?.botOfLook?.(sessionId) != null ||
      runtime.lookAround?.botOfTidyUp?.(sessionId) != null
    ) {
      return true
    }
  } catch {
    // Ignore optional runtime hooks.
  }

  // 2. Scheduled or event-triggered AutomationRuns on this dedicated chat session.
  try {
    const runs = runtime.listAutomationRuns?.() ?? []
    const isHomeChat = (runtime.bots?.list?.() ?? []).some(
      (bot) => bot.chatSessionId && normalizeSessionId(bot.chatSessionId) === canonical
    )
    for (const run of runs) {
      if (run.trigger !== 'scheduled' && run.trigger !== 'event') {
        continue
      }
      if (!run.chatSessionId) {
        continue
      }
      if (normalizeSessionId(run.chatSessionId) !== canonical) {
        continue
      }
      // On a dedicated per-run chat, the entire session belongs to the automatic run.
      // On a shared Home Chat, verify via journal below so owner turns are never blocked.
      if (!isHomeChat) {
        return true
      }
    }
  } catch {
    // Ignore.
  }

  // 3. Automatic workflow runs (`schedule` / `event` / `a2a`); manual `owner` workflows stay allowed.
  try {
    const stepLookup = await runtime.pelagoPipelines?.findLatestStepBySession?.(sessionId)
    if (stepLookup?.kind === 'found') {
      const run = await runtime.pelagoPipelines?.getRun?.(stepLookup.step.runId).catch(() => null)
      if (run) {
        return AUTOMATIC_PIPELINE_TRIGGERS.has(run.triggerKind)
      }
      // Could not confirm whether workflow was owner-started or automatic -> treat as owner.
      return false
    }
  } catch {
    // Ignore.
  }

  // 4. Delegations: owner face-to-face (`issuerBotId === null`) is ALWAYS allowed;
  //    delegation spawned by an automatic session inherits automatic origin.
  try {
    const delLookup = await runtime.pelagoOrg?.findLatestDelegationForSession?.(sessionId)
    if (delLookup?.kind === 'found') {
      if (delLookup.record.issuerBotId === null) {
        return false
      }
      if (delLookup.record.issuerSessionId) {
        return await checkSessionOriginDepth(
          runtime,
          delLookup.record.issuerSessionId,
          depth + 1,
          visited
        )
      }
      return false
    }
  } catch {
    // Ignore.
  }

  // 5. Fallback to journal turn metadata (distinguishes scheduled/event/connector turns on Home Chat
  //    and catches `ztc-events` `wake_bot` sessions). Unknown / unreadable returns `false` (owner).
  return journalSaysAutomaticSession(sessionId)
}

/**
 * Returns `true` ONLY when `sessionId` can be positively identified as originating from an
 * automatic trigger (scheduled task, event rule, automatic workflow, look-around, or tidy-up).
 * Ambiguous or unreadable origins return `false` so owner work is never blocked.
 */
export async function isAutomaticSessionOrigin(
  runtime: SessionOriginRuntime | null | undefined,
  sessionId: string | null | undefined
): Promise<boolean> {
  if (!runtime || !sessionId) {
    return false
  }
  return checkSessionOriginDepth(runtime, sessionId, 0, new Set())
}
