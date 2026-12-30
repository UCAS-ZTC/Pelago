// Unit tests for shared empty-answer evaluation and journal turn inspection.
import { describe, expect, it } from 'vitest'
import { CODEX_ASYNC_QUESTION_TOOL } from '../../native-chat/input/questions/codex-async-question-input'
import {
  EMPTY_ANSWER_CONTINUATION_PROMPT,
  evaluateEmptyAnswer,
  inspectJournalTurnEmptyAnswer
} from './empty-answer-guard'

describe('evaluateEmptyAnswer', () => {
  it('never marks refusalContinuationHandled empty turns as ok and never stacks a second nudge', () => {
    const decision = evaluateEmptyAnswer({
      normalCompletion: true,
      hasVisibleTextAfterLastTool: false,
      hasReasoning: true,
      refusalContinuationHandled: true,
      retriesUsed: 0,
      allowAutoNudge: true
    })
    expect(decision.action).toBe('fail')
    if (decision.action === 'fail') {
      expect(decision.errorText).toMatch(/^reasoning_only_empty_response:/)
    }
  })

  it('nudges once when allowed and fails once retries are exhausted', () => {
    const first = evaluateEmptyAnswer({
      normalCompletion: true,
      hasVisibleTextAfterLastTool: false,
      retriesUsed: 0,
      allowAutoNudge: true
    })
    expect(first).toEqual({ action: 'nudge', prompt: EMPTY_ANSWER_CONTINUATION_PROMPT })

    const second = evaluateEmptyAnswer({
      normalCompletion: true,
      hasVisibleTextAfterLastTool: false,
      retriesUsed: 1,
      allowAutoNudge: true
    })
    expect(second.action).toBe('fail')
  })
})

describe('inspectJournalTurnEmptyAnswer', () => {
  it('treats assistant message tool-call blocks as normal tool calls rather than non-text results', () => {
    const inspected = inspectJournalTurnEmptyAnswer(
      [
        {
          turnScope: { kind: 'turn', turnItemId: 'turn-1' },
          body: {
            kind: 'message',
            role: 'assistant',
            blocks: [
              { type: 'text', text: 'Let me check that file first.' },
              { type: 'tool-call', name: 'read_file', input: { path: 'notes.md' } }
            ]
          }
        }
      ],
      'turn-1'
    )
    expect(inspected).toEqual({
      hasVisibleTextAfterLastTool: false,
      endedWithNonTextResult: false,
      hasReasoning: false
    })
  })

  it('recognizes non-text deliverables inside assistant tool-call blocks (async questions, board cards, file sends)', () => {
    const asyncQuestion = inspectJournalTurnEmptyAnswer(
      [
        {
          turnScope: { kind: 'turn', turnItemId: 'turn-q' },
          body: {
            kind: 'message',
            role: 'assistant',
            blocks: [
              {
                type: 'tool-call',
                name: CODEX_ASYNC_QUESTION_TOOL,
                input: { questions: [{ title: 'Which option?' }] }
              }
            ]
          }
        }
      ],
      'turn-q'
    )
    expect(asyncQuestion.endedWithNonTextResult).toBe(true)

    const shellCard = inspectJournalTurnEmptyAnswer(
      [
        {
          turnScope: { kind: 'turn', turnItemId: 'turn-card' },
          body: {
            kind: 'message',
            role: 'assistant',
            blocks: [
              {
                type: 'tool-call',
                name: 'shell',
                input: { command: 'pelago bot card upsert --id daily --title Daily' }
              }
            ]
          }
        }
      ],
      'turn-card'
    )
    expect(shellCard.endedWithNonTextResult).toBe(true)
  })

  it('counts only pending approval cards as non-text results, not resolved/denied approvals', () => {
    const pending = inspectJournalTurnEmptyAnswer(
      [
        {
          turnScope: { kind: 'turn', turnItemId: 'turn-p' },
          body: { kind: 'approval', resolution: { state: 'pending' } }
        }
      ],
      'turn-p'
    )
    expect(pending.endedWithNonTextResult).toBe(true)

    const denied = inspectJournalTurnEmptyAnswer(
      [
        {
          turnScope: { kind: 'turn', turnItemId: 'turn-d' },
          body: { kind: 'approval', resolution: { state: 'resolved', selectedOptionId: 'deny' } }
        }
      ],
      'turn-d'
    )
    expect(denied.endedWithNonTextResult).toBe(false)
  })
})
