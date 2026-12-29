import { describe, expect, it } from 'vitest'
import { effectiveChatModelFabric } from './effective-chat-model-fabric'

const KEY = { providerId: 'my-service', modelId: 'my-model' }
const OTHER = { providerId: 'other-service', modelId: 'other-model' }
const bot = { agent: 'codex', modelFabric: KEY } as const

describe('the key a chat runs on', () => {
  it('is the one of its employee while the chat has none of its own', () => {
    expect(effectiveChatModelFabric({ activeAgent: 'codex', bot })).toEqual(KEY)
    expect(effectiveChatModelFabric({ activeAgent: 'codex', activeModel: ' my-model ', bot })).toEqual(KEY)
  })

  it('is the choice of the chat, also when that is none', () => {
    expect(effectiveChatModelFabric({ activeAgent: 'codex', activeModelFabric: OTHER, bot })).toEqual(OTHER)
    expect(effectiveChatModelFabric({ activeAgent: 'codex', activeModelFabric: null, bot })).toBeNull()
    expect(
      effectiveChatModelFabric({ activeAgent: 'codex', activeModelFabric: OTHER, pendingModelFabric: null, bot })
    ).toBeNull()
  })

  it('is none on another program or another model than the employee has', () => {
    expect(effectiveChatModelFabric({ activeAgent: 'antigravity', bot })).toBeNull()
    expect(effectiveChatModelFabric({ activeAgent: 'codex', activeModel: 'gpt-x', bot })).toBeNull()
    expect(effectiveChatModelFabric({ activeAgent: 'codex', bot: null })).toBeNull()
  })
})
