import { describe, expect, it, vi } from 'vitest'
import { structuredAgentSessionRejectionParts } from '../../shared/agent-session/failures/structured-agent-session-rejection-words'
import { PelagoDirectSession } from './pelago-direct-session-state'

const mockListProviders = vi.fn(async () => ({ providers: [], routeGroups: [] }))

vi.mock('../model-fabric/model-fabric-provider-store', () => ({
  getHostModelFabricProviderStore: () => ({
    listProviders: mockListProviders
  })
}))

describe('PelagoDirectSession dispatch rejections', () => {
  it('returns modelNotSelected (not writeFailed/unreachable) when no Model Fabric provider is ready', async () => {
    const session = new PelagoDirectSession({
      sessionId: 'sess-direct-empty',
      fence: 1,
      spawnToken: 'spawn-1',
      generation: 'gen-1',
      launchDirectory: process.cwd(),
      sink: {
        appendItem: vi.fn(),
        publish: vi.fn(),
        updateItem: vi.fn(),
        deleteItem: vi.fn(),
        replaceItem: vi.fn(),
        setMeta: vi.fn()
      } as unknown as ConstructorParameters<typeof PelagoDirectSession>[0]['sink'],
      reads: () => ({
        contextFloor: async () => null,
        visitItems: async () => undefined,
        cursor: async () => ({ epoch: 'e1', sequence: 0 })
      }),
      readRecord: () => null,
      readBot: () => null,
      readOnlyMode: null,
      standingInstructions: null,
      initialOptions: {},
      onLifecycle: vi.fn()
    })

    const outcome = await session.dispatch({
      sessionId: 'sess-direct-empty',
      fence: 1,
      clientMessageId: 'msg-1',
      body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: '你好啊' }] }
    })

    expect(outcome.state).toBe('rejected')
    if (outcome.state !== 'rejected') {
      throw new Error('Expected rejected outcome')
    }
    expect(outcome.rejection?.kind).toBe('modelNotSelected')

    const parts = structuredAgentSessionRejectionParts(outcome.reason, 'send', outcome.rejection, {
      agentName: 'Pelago Direct'
    })
    expect(parts).not.toContain('unreachable')
    expect(parts).toEqual([
      {
        failure: expect.objectContaining({ kind: 'modelNotSelected' }),
        surface: 'rejection',
        context: { agentName: 'Pelago Direct' }
      }
    ])
  })
})
