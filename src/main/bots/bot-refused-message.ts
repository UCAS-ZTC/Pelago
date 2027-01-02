// A message for an employee at work that the program refused. Its turn goes on, so whoever waits for the end of that turn
// (the task, a workflow step, a room) hears nothing: taken for the end, it began the same task a second time in a new chat
// beside the first.
import type { StructuredAgentSessionRequestFailure } from '../native-chat/agent-session-wire/observations/structured-agent-session-request-failures'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'

type OnFailure = (failure: StructuredAgentSessionRequestFailure) => void

export function unlessOnlyRefused(runtime: OrcaRuntimeService, turnFailed: OnFailure): OnFailure {
  return (failure) => {
    if (!failure.turnGoesOn) {
      turnFailed(failure)
      return
    }
    void failure
      .turnGoesOn()
      .catch(() => false)
      .then(async (goesOn) => {
        if (!goesOn) {
          turnFailed(failure)
          return
        }
        // Only who sent the message is told that it was not taken.
        const { settleBotRequestFailure } = await import(
          '../runtime/rpc/methods/orchestration/messaging/bot-request-outcome'
        )
        await settleBotRequestFailure(runtime, failure)
      })
      .catch((error: unknown) => console.warn('[bots] could not settle a refused message', error))
  }
}
