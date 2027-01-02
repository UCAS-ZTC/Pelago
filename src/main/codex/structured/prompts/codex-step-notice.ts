// What Codex's own protocol has no place for: why a step did not run. Its answer to a request is only "decline", and
// the model then reads "rejected by user", whoever it was. The reason is laid into the thread right behind that.
import type { CodexAppServerConnection } from '../../app-server/codex-app-server-connection-types'
import {
  afterRefusalLines,
  refusalHeading,
  type RefusedStep,
  refusedStepLine
} from '../../../employee-actions/employee-refusal-words'

const CODEX_WORDS = 'Codex says "rejected by user" of every step that did not run, whoever decided it.'

export const codexRefusalNotice = (step: RefusedStep): string =>
  [`[Pelago: ${refusalHeading(step)}]`, CODEX_WORDS, refusedStepLine(step), '', ...afterRefusalLines([step])].join('\n')

/** Read by the model at its next step; an older Codex does not know the request and goes on without it. */
export async function tellCodexThread(
  connection: Pick<CodexAppServerConnection, 'request'>,
  threadId: string,
  text: string
): Promise<void> {
  try {
    await connection.request(
      'thread/inject_items',
      {
        threadId,
        items: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text }] }]
      },
      { timeoutMs: 3_000 }
    )
  } catch (error) {
    console.warn('[employee-actions] Codex could not be told about a step', error)
  }
}
