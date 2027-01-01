// Whether work a stop of the app cut off is still wanted. The host knows only chats; who gave the work and what became
// of it is known above it. Everything that would start such work again asks here first.
import type { AgentSessionResumeMarker } from '../../../../shared/agent-session/lifecycle/resume/agent-session-resume-marker'
import { AgentSessionPreDispatchError } from '../operations/structured-agent-session-operation-settlement'

/** `stopped`: somebody ended it; `settled`: it is done; `held`: not now, or it cannot be read now, so it is kept. */
export type CutWorkState = 'open' | 'stopped' | 'settled' | 'held'

export type CutWork = Pick<AgentSessionResumeMarker, 'sessionId'> & Partial<Pick<AgentSessionResumeMarker, 'work' | 'recordedAt'>>

export type ReadCutWorkState = (cut: CutWork) => Promise<CutWorkState>

export const isCutWorkOver = (state: CutWorkState): boolean => state === 'stopped' || state === 'settled'

/** Thrown just before a send, so what cannot be judged then keeps its offer instead of counting as done. */
export async function cutWorkStateAtSend(read: ReadCutWorkState, cut: CutWork): Promise<CutWorkState> {
  const state = await read(cut)
  if (state === 'held') {
    throw new AgentSessionPreDispatchError('agent_session_cut_work_held')
  }
  return state
}
