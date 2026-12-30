// Seen in the app: a step that lacked a date wrote its question as the answer, and the workflow went on with it.
import { afterEach, describe, expect, it } from 'vitest'
import { markAnswerBehindTurn } from '../pelago-org/pelago-delegation-answer-behind-turn'
import {
  clearAllPipelineQuestionWaitersForTests,
  trackOpenPipelineQuestionForSession,
  untrackOpenPipelineQuestionForSession
} from '../pelago-org/pelago-delegation-question-session-state'
import { PipelineSessionWaiterRegistry } from './pelago-pipeline-session-waiters'
import { askInsteadOfGuessingNote } from './pelago-pipeline-step-prompt'

function step() {
  const registry = new PipelineSessionWaiterRegistry()
  let result: string | null = null
  void registry
    .waitForTurn('run', 'bot', 'chat', 60_000, new AbortController().signal)
    .then((settled) => (result = settled.text))
  const end = async (turnId: string, text: string) => {
    // The host tells the end of a turn twice, the second time a moment later.
    registry.settle({ sessionId: 'chat', turnId, ok: true, text })
    await Promise.resolve()
    registry.settle({ sessionId: 'chat', turnId, ok: true, text: text.slice(0, 5) })
    await new Promise((resolve) => setTimeout(resolve, 0))
    return result
  }
  return { end, registry }
}

describe('a step that asks for what it lacks', () => {
  afterEach(clearAllPipelineQuestionWaitersForTests)

  it('waits for the answer and takes the turn after it', async () => {
    const { end } = step()
    trackOpenPipelineQuestionForSession('chat', 'q1')
    expect(await end('t1', 'I asked for the date.')).toBeNull()
    untrackOpenPipelineQuestionForSession('chat', 'q1')
    expect(await end('t2', 'The party is on 8 May.')).toBe('The party is on 8 May.')
  })

  it('does not take the asking turn when the answer came before that turn ended', async () => {
    const { end } = step()
    trackOpenPipelineQuestionForSession('chat', 'q1')
    markAnswerBehindTurn('chat')
    untrackOpenPipelineQuestionForSession('chat', 'q1')
    expect(await end('t1', 'I asked for the date.')).toBeNull()
    expect(await end('t2', 'The party is on 8 May.')).toBe('The party is on 8 May.')
  })

  it('does not take the late word of the asking turn once the question is answered', async () => {
    const { registry, end } = step()
    trackOpenPipelineQuestionForSession('chat', 'q1')
    registry.settle({ sessionId: 'chat', turnId: 't1', ok: true, text: 'I asked for the date.' })
    untrackOpenPipelineQuestionForSession('chat', 'q1')
    expect(await end('t1', 'I asked for the date.')).toBeNull()
    expect(await end('t2', 'The party is on 8 May.')).toBe('The party is on 8 May.')
  })

  it('is told how to ask on its own program', () => {
    expect(askInsteadOfGuessingNote('pelago-direct')).toContain('delegation_ask')
    expect(askInsteadOfGuessingNote('codex')).toContain('bot delegation ask --question')
    expect(askInsteadOfGuessingNote('antigravity')).toContain('bot delegation ask --question')
  })
})
