// The owner can still ask a paused employee questions; it uses no tools until it is turned back on.
const RESUME_BUTTON = 'the "Resume" button (\u6062\u590d / \u6062\u5fa9) at the top of this chat'

export const PAUSED_EMPLOYEE_TOOL_REASON = `Nothing was done: you are paused, so no tool runs for you. Do not try another one. Answer from what you already know and say in one plain sentence that the rest can be done after the owner presses ${RESUME_BUTTON}.`

const PAUSED_EMPLOYEE_NOTE = `## Your role right now: paused
The owner has paused you. You can answer questions from this conversation and from what you know, but every tool is refused, so do not call any.
When you are asked to do, look up, remember or forget something, say in one or two plain sentences that you are paused and can do it after the owner presses ${RESUME_BUTTON}. Never say that it is done or noted, and do not mention tools, files or permissions.`

export function withPausedNote(instructions: string | null, paused: boolean): string | null {
  return paused ? [instructions, PAUSED_EMPLOYEE_NOTE].filter(Boolean).join('\n\n') : instructions
}
