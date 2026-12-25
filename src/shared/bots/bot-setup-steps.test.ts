import { describe, expect, it } from 'vitest'
import type { NativeChatMessage } from '../native-chat/native-chat-types'
import { botSetupSteps } from './bot-setup-steps'

describe('[R1-35] botSetupSteps failureKind propagation', () => {
  it('propagates failureKind from refusal into the start step', () => {
    const steps = botSetupSteps({
      turn: [],
      ended: false,
      agentReady: false,
      refused: {
        reason: 'Pelago Direct has no model selected.',
        kind: 'modelNotSelected'
      }
    })
    expect(steps.start).toMatchObject({
      state: 'failed',
      detail: 'Pelago Direct has no model selected.',
      failureKind: 'modelNotSelected'
    })
    expect(steps.reply.state).toBe('pending')
  })

  it('propagates block.failure.kind from system journal messages into the failed step', () => {
    const turn: NativeChatMessage[] = [
      {
        id: 'm1',
        role: 'system',
        timestamp: 1,
        source: 'transcript',
        blocks: [
          {
            type: 'text',
            text: 'Pelago Direct has no model selected.',
            tone: 'error',
            failure: {
              kind: 'modelNotSelected',
              code: 'MODEL_NOT_SELECTED',
              message: 'No configured provider'
            } as never
          }
        ]
      }
    ]
    const steps = botSetupSteps({
      turn,
      ended: true,
      agentReady: false,
      refused: null
    })
    expect(steps.start).toMatchObject({
      state: 'failed',
      failureKind: 'modelNotSelected'
    })
  })
})
