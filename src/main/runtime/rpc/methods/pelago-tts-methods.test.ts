// Caller gates for `pelago.tts.*`: synthesis spends the owner's key, so only human owners may call it.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RpcContext } from '../core'
import { attachBotCliAuthToContext } from '../server/bot-cli-auth-tokens'

const service = vi.hoisted(() => ({
  getStatus: vi.fn(async () => ({ configured: true })),
  updateConfig: vi.fn(async () => ({ configured: true })),
  synthesize: vi.fn(async () => ({ audioBase64: '' }))
}))
vi.mock('../../../speech/tts/cloud-tts-service', () => ({
  getHostCloudTtsService: () => service
}))

import { PELAGO_TTS_METHODS } from './pelago-tts-methods'

function call(name: string, context: Partial<RpcContext>): Promise<unknown> {
  const method = PELAGO_TTS_METHODS.find((m) => m.name === name)!
  const handler = method.handler as (params: unknown, context: RpcContext) => Promise<unknown>
  return handler({ text: 'hello' }, context as RpcContext)
}

const paired = { kind: 'paired-device', deviceId: 'dev-1' }
const pairedScope = { kind: 'runtime-paired' }

const allowed = {
  'local desktop': { caller: { kind: 'desktop' } },
  'paired desktop': { caller: paired, callerScope: pairedScope },
  'paired mobile': { caller: paired, callerScope: { kind: 'mobile' } }
} as unknown as Record<string, Partial<RpcContext>>

const refused = {
  'missing caller': {},
  'local cli': { caller: { kind: 'local-cli' } },
  'paired browser': { caller: paired, callerScope: { ...pairedScope, browser: true } },
  'paired agent': { caller: { ...paired, agent: true }, callerScope: pairedScope },
  plugin: { caller: { kind: 'desktop' }, plugin: { id: 'p' } }
} as unknown as Record<string, Partial<RpcContext>>

describe('PELAGO_TTS_METHODS caller gates', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  for (const name of ['pelago.tts.status', 'pelago.tts.synthesize']) {
    it.each(Object.keys(allowed))(`${name} serves the owner on %s`, async (who) => {
      await expect(call(name, allowed[who]!)).resolves.toBeDefined()
    })

    it.each(Object.keys(refused))(`${name} refuses %s before touching the vault`, async (who) => {
      await expect(call(name, refused[who]!)).rejects.toThrow(/human owner/i)
      expect(service.getStatus).not.toHaveBeenCalled()
      expect(service.synthesize).not.toHaveBeenCalled()
    })

    it(`${name} refuses an employee session token`, async () => {
      const context = { caller: { kind: 'desktop' } } as RpcContext
      attachBotCliAuthToContext(context, { kind: 'session', sessionId: 'sess-bot-a' })
      await expect(call(name, context)).rejects.toThrow(/human owner/i)
      expect(service.synthesize).not.toHaveBeenCalled()
    })
  }
})
