import type { AcpStructuredSession } from './acp-structured-session-contract'
import { isAcpReadySession, type AcpStructuredChild } from './children/acp-structured-child'

/** One mail at a time: the host keeps later mail until a held steer settles. */
export function acpSteeringMode(
  session: AcpStructuredChild | undefined,
  preparingMail: WeakMap<AcpStructuredSession, number>
): 'inject' | 'queue' {
  return isAcpReadySession(session) &&
    session.turns.running &&
    session.turns.steersMail &&
    !session.turns.holdsSteers &&
    !preparingMail.get(session)
    ? 'inject'
    : 'queue'
}

/** See `StructuredAgentSessionAdapter.inputHeld`. */
export const acpInputHeld = (session: AcpStructuredChild | undefined): boolean =>
  isAcpReadySession(session) && session.turns.holdsInput
