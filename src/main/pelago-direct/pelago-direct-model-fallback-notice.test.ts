import { afterEach, describe, expect, it, vi } from 'vitest'
import * as providerStoreModule from '../model-fabric/model-fabric-provider-store'
import { resolvePelagoDirectSelection } from './pelago-direct-model-catalog'
import { announceModelFallback } from './pelago-direct-model-fallback-notice'

const provider = (id: string, enabled: boolean) => ({
  id,
  label: id,
  enabled,
  protocol: 'openai-chat',
  baseUrl: 'http://127.0.0.1:1/v1',
  authHeaderMode: 'none',
  keys: [],
  models: [{ id: 'm', enabled: true }]
})

function useProviders(...providers: ReturnType<typeof provider>[]): void {
  vi.spyOn(providerStoreModule, 'getHostModelFabricProviderStore').mockReturnValue({
    listProviders: async () => ({ providers, routeGroups: [] })
  } as never)
}

afterEach(() => vi.restoreAllMocks())

describe('model fallback notice', () => {
  it('reports the employee model that a switched-off gateway made unusable', async () => {
    useProviders(provider('mine', false), provider('other', true))
    const resolved = await resolvePelagoDirectSelection({
      botModelFabric: { providerId: 'mine', modelId: 'm' },
      globalDefaultModelFabric: null
    })
    expect(resolved).toEqual({
      selection: { providerId: 'other', modelId: 'm' },
      explicit: false,
      passedOver: { providerId: 'mine', modelId: 'm' }
    })
    const emitNotice = vi.fn()
    const turn = {
      sessionId: 'fallback-notice-session',
      selection: resolved!.selection,
      passedOverSelection: resolved!.passedOver
    }
    announceModelFallback(turn, emitNotice)
    announceModelFallback(turn, emitNotice)
    expect(emitNotice.mock.calls).toEqual([
      ['The chosen model mine/m is not available right now; this chat uses other/m instead.']
    ])
  })

  it('says nothing when the chosen model runs or none was chosen', async () => {
    useProviders(provider('mine', true), provider('other', true))
    const chosen = await resolvePelagoDirectSelection({
      botModelFabric: { providerId: 'mine', modelId: 'm' },
      globalDefaultModelFabric: null
    })
    const unset = await resolvePelagoDirectSelection({
      globalDefaultModelFabric: { providerId: 'gone', modelId: 'm' }
    })
    expect(chosen?.passedOver).toBeUndefined()
    expect(unset?.passedOver).toBeUndefined()
    const emitNotice = vi.fn()
    announceModelFallback({ sessionId: 's', selection: chosen!.selection }, emitNotice)
    expect(emitNotice).not.toHaveBeenCalled()
  })

  it('announces fallback again after a turn runs on the chosen model without clearing other sessions', () => {
    const emitNotice = vi.fn()
    const otherEmit = vi.fn()
    const chosen = { providerId: 'mine', modelId: 'm' }
    const backup = { providerId: 'other', modelId: 'm' }

    const fallbackTurn = {
      sessionId: 'fallback-recover-session',
      selection: backup,
      passedOverSelection: chosen
    }
    const otherSessionTurn = {
      sessionId: 'fallback-other-session',
      selection: backup,
      passedOverSelection: chosen
    }

    announceModelFallback(fallbackTurn, emitNotice)
    announceModelFallback(fallbackTurn, emitNotice)
    announceModelFallback(otherSessionTurn, otherEmit)
    expect(emitNotice).toHaveBeenCalledTimes(1)
    expect(otherEmit).toHaveBeenCalledTimes(1)

    // Chosen model runs again in this chat -> clears only this chat's fallback notice record.
    announceModelFallback({ sessionId: fallbackTurn.sessionId, selection: chosen }, emitNotice)
    expect(emitNotice).toHaveBeenCalledTimes(1)

    // Falling back again announces once more in the recovered chat, while the other chat stays deduplicated.
    announceModelFallback(fallbackTurn, emitNotice)
    announceModelFallback(fallbackTurn, emitNotice)
    announceModelFallback(otherSessionTurn, otherEmit)
    expect(emitNotice).toHaveBeenCalledTimes(2)
    expect(otherEmit).toHaveBeenCalledTimes(1)
  })
})
