// How much waits for the owner and how much is in progress, counted in the tables for the briefing. It follows what
// Home counts; only what the window alone knows is missing: coding sessions, and what the owner put off there.
import type { PelagoDigestOpenCounts } from '../../../shared/ztc-bots/pelago-operating-digest'
import { MAX_OWNER_PROPOSALS } from '../../../shared/ztc-bots/pelago-owner-waiting-contract'
import { agentHookServer } from '../../agent-hooks/server/agent-hook-server'
import { isTroubleOpen } from '../../../shared/ztc-bots/pelago-owner-attention'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { countTalliesInProgress, readTaskTallies } from './pelago-task-tallies'
import { getCachedPelagoRestartCheckReport } from '../pelago-restart-check/pelago-restart-check-host-api'

const MAX_STALLED = 1_000

export async function readOwnerOpenCounts(
  runtime: OrcaRuntimeService,
  now: number
): Promise<PelagoDigestOpenCounts> {
  const org = runtime.pelagoOrg
  const [stalled, waiting, proposals, questions, automations, drafts, matters, tallies] = await Promise.all([
    org.listDelegations({ statuses: ['stalled'], limit: MAX_STALLED }),
    org.taskReads.ownerWaiting({ now, stuckLimit: 0, resultLimit: 0 }),
    org.listOwnerProposals(MAX_OWNER_PROPOSALS),
    org.listDelegationQuestions({ openOnly: true, ownerOnly: true, limit: MAX_OWNER_PROPOSALS }),
    org.automationGuards.listActiveNeedsOwner(),
    runtime.pelagoPipelines.listDrafts(),
    runtime.botItems.needsYouCounts(now),
    // Last: a store that is not there throws above, before this could fail with nobody listening.
    readTaskTallies(runtime)
  ])
  const activeBots = new Set(
    runtime.bots
      .list()
      .filter((bot) => !bot.paused)
      .map((bot) => bot.id)
  )
  if (!matters) {
    throw new Error('The open matters of the employees could not be read.')
  }
  const mattersOpen = Object.entries(matters.counts).reduce(
    (sum, [botId, count]) => sum + (activeBots.has(botId) ? count : 0),
    0
  )
  return {
    inProgress: countTalliesInProgress(tallies),
    stalled: stalled.filter(isTroubleOpen).length,
    waitingForOwner:
      waiting.stuckCount +
      waiting.resultCount +
      proposals.length +
      questions.length +
      automations.length +
      drafts.length +
      mattersOpen +
      agentHookServer.externalPreToolUseGate.listPendingAsks().length +
      (getCachedPelagoRestartCheckReport(runtime)?.findings.length ? 1 : 0)
  }
}
