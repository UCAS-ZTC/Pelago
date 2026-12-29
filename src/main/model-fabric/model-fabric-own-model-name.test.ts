import { describe, expect, it } from 'vitest'
import { withOwnersModelNamed } from './model-fabric-own-model-name'

describe('the name of the model a Codex chat runs on', () => {
  const body = {
    model: 'group/gm',
    input: [{ role: 'user' }],
    instructions: 'You are Codex, an agent based on GPT-6. You and the user share a workspace.'
  }
  it('takes the place of the one Codex claims, and is the same in every request', () => {
    const named = withOwnersModelNamed(body, 'group/gm')
    expect(named.instructions).not.toContain('GPT-6')
    expect(named.instructions).toMatch(/^You are Codex, an agent that runs here on the model "group\/gm"\. You and the user share a workspace\.\n\nThe model that answers/)
    expect(named).toMatchObject({ model: 'group/gm', input: body.input })
    expect(withOwnersModelNamed(body, 'group/gm')).toEqual(named)
    expect(body.instructions).toContain('GPT-6')
  })
  it('is said also when Codex says nothing about it', () => {
    expect(withOwnersModelNamed({}, 'deepseek-chat').instructions).toMatch(/^The model that answers in this chat is "deepseek-chat"/)
    expect(withOwnersModelNamed({ instructions: 'Be brief.' }, 'm').instructions).toMatch(/^Be brief\.\n\nThe model/)
  })
})
