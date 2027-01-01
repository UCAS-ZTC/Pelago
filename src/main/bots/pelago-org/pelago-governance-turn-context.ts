// Resolves whether a verified employee session is in a clean direct owner-in-chat turn
// (no scheduled task, no manager delegation, no external web/email read, and not look-around/tidy-up).
import { hasTurnReadExternalContent } from '../../pelago-direct/pelago-direct-turn-external-reads'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { ownerIsAskingInChat } from './pelago-unattended-work'

export type GovernanceTurnContext = {
  ownerIsAsking: boolean
  turnReadExternalContent: boolean
}

/** True when `sessionId` is a look-around or tidy-up background run (strictly read-only). */
export function isLookAroundOrTidyUpSession(
  runtime: Partial<Pick<OrcaRuntimeService, 'lookAround'>> | undefined,
  sessionId: string | undefined
): boolean {
  if (!sessionId) {
    return false
  }
  return Boolean(
    runtime?.lookAround?.botOfLook?.(sessionId) || runtime?.lookAround?.botOfTidyUp?.(sessionId)
  )
}

/** Fails closed (`ownerIsAsking: false`) if automation run state cannot be read. */
export function resolveGovernanceTurnContext(
  runtime: Partial<Pick<OrcaRuntimeService, 'listAutomationRuns'>>,
  sessionId: string | undefined,
  activeDelegation: unknown,
  options?: { forSelfWorkflowCreate?: boolean }
): GovernanceTurnContext {
  if (!sessionId) {
    return { ownerIsAsking: false, turnReadExternalContent: false }
  }
  const turnReadExternalContent = hasTurnReadExternalContent(sessionId)
  let ownerIsAsking = false
  try {
    ownerIsAsking = Boolean(
      ownerIsAskingInChat(
        runtime as Parameters<typeof ownerIsAskingInChat>[0],
        sessionId,
        activeDelegation,
        {
          ...(options?.forSelfWorkflowCreate ? { forSelfWorkflowCreate: true } : {}),
          turnReadExternalContent
        }
      )
    )
  } catch {
    ownerIsAsking = false
  }
  return {
    ownerIsAsking,
    turnReadExternalContent
  }
}
