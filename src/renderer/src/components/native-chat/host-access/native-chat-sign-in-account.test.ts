import { describe, expect, it } from 'vitest'
import { nativeChatUnavailableForModel } from './native-chat-sign-in-account'

const SIGNED_OUT = { reason: 'notSignedIn', account: 'system' } as const
const OWN_KEY = { providerId: 'my-service', modelId: 'my-model' }

describe('a program that is not signed in', () => {
  it('is no news for a chat on a key of the owner', () => {
    expect(nativeChatUnavailableForModel(SIGNED_OUT, OWN_KEY)).toBeNull()
  })

  it('is said for a chat on the login of the program itself', () => {
    expect(nativeChatUnavailableForModel(SIGNED_OUT, null)).toBe(SIGNED_OUT)
    expect(nativeChatUnavailableForModel(SIGNED_OUT, undefined)).toBe(SIGNED_OUT)
  })

  it('says a missing program either way', () => {
    const missing = { reason: 'cliMissing' } as never
    expect(nativeChatUnavailableForModel(missing, OWN_KEY)).toBe(missing)
  })
})
