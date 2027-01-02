import type { AcpStalledTurn } from './acp-stalled-turn'
import type { AcpSteerCancel } from './acp-steer-cancel'
import type { AcpTurnSettlementSink } from './acp-structured-turn-settlement'
import type { AcpStructuredTurnsDeps, AcpTurnSend } from './acp-turn-dispatch-contract'

export type AcpTurnFlightContext = {
  deps: AcpStructuredTurnsDeps
  sink: AcpTurnSettlementSink
  steerCancel: AcpSteerCancel<AcpTurnSend>
  /** Present for an agent that can end its run without reading what was sent into it. */
  stalled: AcpStalledTurn | null
  isEnded: () => boolean
  isStopped: () => boolean
  isPreparingSteers: () => boolean
  holdsSteers: () => boolean
  markEnded: () => void
  clearStop: () => void
  advanceSteers: () => void
  notifyIdle: () => void
}
