// End-to-end Pelago Direct turn integration tests for on-demand vision probing & composer hint refresh.
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import {
  PELAGO_ROUTE_GROUP_PROVIDER_ID,
  type ModelFabricModelEntry,
  type ModelFabricProvider,
  type ModelFabricRouteGroup
} from '../../shared/model-fabric/model-fabric-schemas'
import type { ModelFabricIrMessage, ModelFabricIrRequest } from '../model-fabric/model-fabric-ir-types'
import {
  ModelFabricInProcessError,
  type ModelFabricInProcessRequestMeta
} from '../model-fabric/model-fabric-inprocess-dispatch'
import * as providerStoreModule from '../model-fabric/model-fabric-provider-store'
import * as runtimeServiceModule from '../model-fabric/model-fabric-runtime-service'
import { resolveDirectModelImageInput } from './pelago-direct-image-input'
import { listPelagoDirectModelOptions } from './pelago-direct-model-catalog'
import { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import { PelagoDirectSessionAdapter } from './pelago-direct-session-adapter'
import { executePelagoDirectSessionTurn } from './pelago-direct-session-turn'
import {
  VISION_PROBE_CHECKING_NOTICE,
  VISION_PROBE_UNSUPPORTED_NOTICE
} from './pelago-direct-turn-vision-probe'
import { resolveDirectModelSupportsVision } from './pelago-direct-vision-gate'
import { generateSolidColorPngBuffer, VISION_PROBE_COLORS } from './pelago-direct-vision-png'
import { clearVisionProbeStateForTests } from './pelago-direct-vision-probe'

const tempDirs: string[] = []

function makeProvider(
  id: string,
  models: ModelFabricModelEntry[],
  updatedAt = 1_000
): ModelFabricProvider {
  return {
    id,
    label: id,
    presetId: 'openai',
    protocol: 'openai-chat',
    baseUrl: 'https://api.example.com/v1',
    authHeaderMode: 'bearer',
    enabled: true,
    keys: [
      { keyId: 'k1', label: 'Primary', maskedTail: '...1234', enabled: true, order: 0, addedAt: 1 }
    ],
    models,
    failover: { cooldownMs: 60_000, maxAttempts: 2 },
    createdAt: 1,
    updatedAt
  }
}

function makeTextResult(text: string, providerId = 'ztc-fuse', modelId = 'group/gm') {
  return {
    providerId,
    modelId,
    protocol: 'openai-chat' as const,
    text,
    response: {
      id: 'resp-1',
      model: modelId,
      parts: [{ kind: 'text' as const, text }],
      stopReason: 'end_turn' as const,
      usage: { inputTokens: 20, outputTokens: 2, cacheReadTokens: 0, cacheCreationTokens: 0 }
    },
    usage: { inputTokens: 20, outputTokens: 2, cacheReadTokens: 0, cacheCreationTokens: 0 }
  }
}

function makeStreamResult(providerId: string, modelId: string, replyText = 'I see the image.') {
  return {
    providerId,
    modelId,
    protocol: 'openai-chat' as const,
    events: (async function* () {
      yield { kind: 'block_start' as const, blockKey: 't0', blockKind: 'text' as const }
      yield { kind: 'block_delta' as const, blockKey: 't0', deltaType: 'text' as const, text: replyText }
      yield { kind: 'block_stop' as const, blockKey: 't0' }
      yield { kind: 'stream_end' as const, stopReason: 'end_turn' as const }
    })(),
    getUsage: () => ({ inputTokens: 40, outputTokens: 8, cacheReadTokens: 0, cacheCreationTokens: 0 })
  }
}

function makeMemoryStore(
  initialProviders: ModelFabricProvider[],
  initialGroups: ModelFabricRouteGroup[] = []
) {
  const providers = structuredClone(initialProviders)
  const routeGroups = structuredClone(initialGroups)
  return {
    filePath: '/tmp/fake-providers.json',
    listProviders: vi.fn(async () => ({
      providers: structuredClone(providers),
      routeGroups: structuredClone(routeGroups),
      recoveredFromBackup: false
    })),
    replaceProviderModels: vi.fn(async (providerId: string, nextModels: readonly ModelFabricModelEntry[]) => {
      const idx = providers.findIndex((p) => p.id === providerId)
      if (idx === -1) {
        throw new Error('missing provider')
      }
      providers[idx] = { ...providers[idx]!, models: structuredClone([...nextModels]) }
      return structuredClone(providers[idx]!)
    })
  }
}

function makeTurnSink() {
  const notices: string[] = []
  return {
    notices,
    sink: {
      appendItem: vi.fn((_identity: unknown, body: { kind?: string; text?: string }) => {
        if (body.kind === 'status' && typeof body.text === 'string') {
          notices.push(body.text)
        }
      }),
      publish: vi.fn(),
      setActivity: vi.fn(),
      setContextUsage: vi.fn()
    }
  }
}

function makeJournalReads(items: readonly AgentJournalRenderItem[] = []) {
  return {
    cursor: async () => ({ epoch: 'e1', sequence: items.length }),
    contextFloor: async () => null,
    visitItems: async (
      opts: { kinds?: readonly string[] },
      visitor: (
        itemId: string,
        sequence: number,
        body: AgentJournalRenderItem['body'],
        attribution: unknown,
        item: AgentJournalRenderItem
      ) => void
    ) => {
      for (const item of items) {
        if (opts.kinds && !opts.kinds.includes(item.body.kind)) {
          continue
        }
        visitor(item.itemId, item.sequence, item.body, null, item)
      }
    }
  }
}

function answerExactProbeColor(meta: ModelFabricInProcessRequestMeta, ir: ModelFabricIrRequest) {
  const img = ir.messages[0]!.parts.find((p) => p.kind === 'image')
  const b64 = img && img.kind === 'image' ? img.data : ''
  const color =
    VISION_PROBE_COLORS.find((c) => generateSolidColorPngBuffer(c).toString('base64') === b64) ?? 'unknown'
  return makeTextResult(color, meta.selection.providerId, meta.selection.modelId)
}

async function writeWorkspacePng(): Promise<{ workspace: string; pngPath: string }> {
  const workspace = await mkdtemp(join(tmpdir(), 'pelago-turn-vision-'))
  tempDirs.push(workspace)
  const pngPath = join(workspace, 'chart.png')
  await writeFile(pngPath, generateSolidColorPngBuffer('red'))
  return { workspace, pngPath }
}

function installMockRuntime(
  store: ReturnType<typeof makeMemoryStore>,
  handlers: { completeIrText: ReturnType<typeof vi.fn>; streamIr: ReturnType<typeof vi.fn> }
) {
  vi.spyOn(providerStoreModule, 'getHostModelFabricProviderStore').mockReturnValue(store as never)
  vi.spyOn(runtimeServiceModule, 'getHostModelFabricService').mockReturnValue({
    store,
    completeIrText: handlers.completeIrText,
    streamIr: handlers.streamIr,
    revokeSessionByFence: vi.fn()
  } as never)
}

function buildTurnArgs(overrides: {
  sessionId: string
  workspace: string
  selection: { providerId: string; modelId: string }
  sink: unknown
  text: string
  userBlocks?: readonly ({ type: 'text'; text: string } | { type: 'image-ref'; path: string })[]
  actsForOwner?: boolean
  history?: readonly AgentJournalRenderItem[]
}) {
  return {
    sessionId: overrides.sessionId,
    fence: 1,
    spawnToken: 's1',
    launchDirectory: overrides.workspace,
    bot: null,
    readBot: () => null,
    readActsForOwner: () => overrides.actsForOwner ?? true,
    readOnlyMode: null,
    standingInstructions: null,
    selection: overrides.selection,
    explicit: true,
    interactionMode: 'default' as const,
    permissionChoice: 'ask' as const,
    alwaysAllowed: new Set<string>(),
    prompts: new PelagoDirectPromptRegistry(),
    sink: overrides.sink as never,
    reads: () => makeJournalReads(overrides.history) as never,
    skipIds: new Set<string>(),
    turnId: `turn-${overrides.sessionId}`,
    turnIdentity: {
      kind: 'turn',
      agent: 'pelago-direct',
      sessionId: overrides.sessionId,
      itemId: `turn:${overrides.sessionId}`
    } as never,
    turnScope: { kind: 'turn' as const, turnItemId: `turn:${overrides.sessionId}` },
    userItemId: `u-${overrides.sessionId}`,
    text: overrides.text,
    ...(overrides.userBlocks ? { userBlocks: overrides.userBlocks } : {}),
    startedAt: Date.now(),
    requestedAt: Date.now(),
    controller: new AbortController(),
    isEnded: () => false,
    onDone: vi.fn()
  }
}

afterEach(async () => {
  clearVisionProbeStateForTests()
  vi.restoreAllMocks()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
})

describe('executePelagoDirectSessionTurn end-to-end vision probe integration', () => {
  it('never probes when neither current turn nor history replay contains images', async () => {
    const { workspace } = await writeWorkspacePng()
    const store = makeMemoryStore([makeProvider('ztc-fuse', [{ id: 'group/gm', enabled: true }])])
    const completeIrText = vi.fn(async () => makeTextResult('red'))
    const streamIr = vi.fn(async () => makeStreamResult('ztc-fuse', 'group/gm', 'Text reply.'))
    installMockRuntime(store, { completeIrText, streamIr })

    const { sink, notices } = makeTurnSink()
    await executePelagoDirectSessionTurn(
      buildTurnArgs({
        sessionId: 'sess-no-img',
        workspace,
        selection: { providerId: 'ztc-fuse', modelId: 'group/gm' },
        sink,
        text: 'Hello without images'
      })
    )

    expect(completeIrText).not.toHaveBeenCalled()
    expect(notices).not.toContain(VISION_PROBE_CHECKING_NOTICE)
    expect(streamIr).toHaveBeenCalledTimes(1)
  })

  it('sends real images in the SAME turn once an unknown model passes the probe and refreshes live composer options', async () => {
    const { workspace, pngPath } = await writeWorkspacePng()
    const store = makeMemoryStore([makeProvider('ztc-fuse', [{ id: 'group/gm', enabled: true }])])
    const completeIrText = vi.fn(async (meta: ModelFabricInProcessRequestMeta, ir: ModelFabricIrRequest) =>
      answerExactProbeColor(meta, ir)
    )
    const sentMessages: ModelFabricIrMessage[] = []
    const streamIr = vi.fn(async (_meta: unknown, ir: ModelFabricIrRequest) => {
      sentMessages.push(...ir.messages)
      return makeStreamResult('ztc-fuse', 'group/gm', 'Looks like a red chart.')
    })
    installMockRuntime(store, { completeIrText, streamIr })

    // Live session reports `unknown` before the probe runs.
    const record = {
      schemaVersion: 2,
      sessionId: 'sess-live-opt',
      provider: 'pelago-direct',
      location: { executionHostId: 'local', workspaceId: 'fw-1', wslDistro: null },
      launchDirectory: workspace,
      accountHome: { variable: 'PELAGO_DIRECT_HOME', path: workspace },
      providerHandleChain: [],
      lease: { runtimeFence: 1, ownerProcess: null, claimStatus: 'released', provenHandleLinkId: null },
      options: { model: 'ztc-fuse/group/gm' },
      createdAt: 1,
      updatedAt: 1
    } as unknown as AgentSessionRecord
    const adapter = new PelagoDirectSessionAdapter({
      sources: {
        resolveWorkspacePath: async () => workspace,
        resolveBaseEnvironment: async () => ({}),
        resolveAgentEnvironment: async () => ({}),
        store: {} as never
      },
      reads: () => makeJournalReads() as never,
      readRecord: () => record,
      readBotForSession: () => null,
      onLifecycle: vi.fn()
    })
    const acq = await adapter.acquire({
      identity: { sessionId: record.sessionId, workspaceId: 'fw-1', agent: 'pelago-direct', hostId: 'local', providerHandle: null },
      fence: 1,
      spawnToken: 's-opt',
      events: { appendItem: vi.fn(), publish: vi.fn() } as never
    })
    await adapter.open({
      sessionId: record.sessionId,
      fence: 1,
      acquisitionGeneration: acq.acquisitionGeneration,
      signal: new AbortController().signal
    })
    expect((await adapter.readOptions({ sessionId: record.sessionId, fence: 1 })).imageInput).toBe('unknown')

    const { sink, notices } = makeTurnSink()
    await executePelagoDirectSessionTurn(
      buildTurnArgs({
        sessionId: 'sess-img-pass',
        workspace,
        selection: { providerId: 'ztc-fuse', modelId: 'group/gm' },
        sink,
        text: 'What is in this image?',
        userBlocks: [{ type: 'text', text: 'What is in this image?' }, { type: 'image-ref', path: pngPath }]
      })
    )

    expect(completeIrText).toHaveBeenCalledTimes(1)
    expect(notices).toContain(VISION_PROBE_CHECKING_NOTICE)
    expect(notices).not.toContain(VISION_PROBE_UNSUPPORTED_NOTICE)
    expect(streamIr).toHaveBeenCalledTimes(1)
    expect(sentMessages.some((m) => m.parts.some((p) => p.kind === 'image'))).toBe(true)

    // Composer live options & catalog immediately reflect the probed result.
    const optsAfter = await adapter.readOptions({ sessionId: record.sessionId, fence: 1 })
    expect(optsAfter.imageInput).toBe('supported')
    expect(optsAfter.models.find((m) => m.id === 'ztc-fuse/group/gm')?.supportsVision).toBe(true)

    // Unlisted model probed as unsupported also refreshes live readOptions from memory cache.
    await adapter.setOption({ sessionId: record.sessionId, fence: 1, key: 'model', value: 'ztc-fuse/unlisted-blind' })
    expect((await adapter.readOptions({ sessionId: record.sessionId, fence: 1 })).imageInput).toBe('unknown')
    completeIrText.mockRejectedValueOnce(
      new ModelFabricInProcessError('This model does not support vision', 400, 'ztc-fuse')
    )
    await executePelagoDirectSessionTurn(
      buildTurnArgs({
        sessionId: 'sess-unlisted-reject',
        workspace,
        selection: { providerId: 'ztc-fuse', modelId: 'unlisted-blind' },
        sink: makeTurnSink().sink,
        text: 'Check unlisted',
        userBlocks: [{ type: 'text', text: 'Check unlisted' }, { type: 'image-ref', path: pngPath }]
      })
    )
    expect((await adapter.readOptions({ sessionId: record.sessionId, fence: 1 })).imageInput).toBe('unsupported')
    await adapter.closeAll()
  })

  it('downgrades and notices on rejected probe, and preserves fail-closed placeholder without saving on timeout', async () => {
    const { workspace, pngPath } = await writeWorkspacePng()

    const storeReject = makeMemoryStore([makeProvider('ztc-fuse', [{ id: 'text-only', enabled: true }])])
    const sentReject: ModelFabricIrMessage[] = []
    installMockRuntime(storeReject, {
      completeIrText: vi.fn(async () => {
        throw new ModelFabricInProcessError('image_url is not supported by this model', 400, 'ztc-fuse')
      }),
      streamIr: vi.fn(async (_meta: unknown, ir: ModelFabricIrRequest) => {
        sentReject.push(...ir.messages)
        return makeStreamResult('ztc-fuse', 'text-only', 'Got text placeholder.')
      })
    })
    const rejectSink = makeTurnSink()
    await executePelagoDirectSessionTurn(
      buildTurnArgs({
        sessionId: 'sess-img-reject',
        workspace,
        selection: { providerId: 'ztc-fuse', modelId: 'text-only' },
        sink: rejectSink.sink,
        text: 'Check this',
        userBlocks: [{ type: 'text', text: 'Check this' }, { type: 'image-ref', path: pngPath }]
      })
    )
    expect(rejectSink.notices).toContain(VISION_PROBE_CHECKING_NOTICE)
    expect(rejectSink.notices).toContain(VISION_PROBE_UNSUPPORTED_NOTICE)
    expect(sentReject.some((m) => m.parts.some((p) => p.kind === 'image'))).toBe(false)
    expect(JSON.stringify(sentReject)).toContain('omitted')
    const catalogAfterReject = await listPelagoDirectModelOptions(null)
    expect(catalogAfterReject.models.find((m) => m.id === 'ztc-fuse/text-only')?.supportsVision).toBe(false)
    expect(await resolveDirectModelImageInput({ providerId: 'ztc-fuse', modelId: 'text-only' }, storeReject)).toBe('unsupported')

    // Timeout / inconclusive -> does NOT save, does NOT emit unsupported notice, keeps placeholder.
    const storeTimeout = makeMemoryStore([makeProvider('ztc-fuse', [{ id: 'flaky-m', enabled: true }])])
    const sentTimeout: ModelFabricIrMessage[] = []
    installMockRuntime(storeTimeout, {
      completeIrText: vi.fn(async () => {
        throw new ModelFabricInProcessError('Request timed out', 504, 'ztc-fuse', 'upstream_timeout')
      }),
      streamIr: vi.fn(async (_meta: unknown, ir: ModelFabricIrRequest) => {
        sentTimeout.push(...ir.messages)
        return makeStreamResult('ztc-fuse', 'flaky-m', 'Placeholder reply.')
      })
    })
    const timeoutSink = makeTurnSink()
    await executePelagoDirectSessionTurn(
      buildTurnArgs({
        sessionId: 'sess-img-timeout',
        workspace,
        selection: { providerId: 'ztc-fuse', modelId: 'flaky-m' },
        sink: timeoutSink.sink,
        text: 'Check this',
        userBlocks: [{ type: 'text', text: 'Check this' }, { type: 'image-ref', path: pngPath }]
      })
    )
    expect(timeoutSink.notices).toContain(VISION_PROBE_CHECKING_NOTICE)
    expect(timeoutSink.notices).not.toContain(VISION_PROBE_UNSUPPORTED_NOTICE)
    expect(storeTimeout.replaceProviderModels).not.toHaveBeenCalled()
    expect(sentTimeout.some((m) => m.parts.some((p) => p.kind === 'image'))).toBe(false)
    expect(JSON.stringify(sentTimeout)).toContain('omitted')
  })

  it('probes up to 4 unknown route-group targets in parallel, skips mixed known groups, and probes on replay images', async () => {
    const { workspace, pngPath } = await writeWorkspacePng()
    const providers = [
      makeProvider('p1', [
        { id: 'u1', enabled: true },
        { id: 'u2', enabled: true },
        { id: 'u3', enabled: true },
        { id: 'u4', enabled: true },
        { id: 'u5', enabled: true },
        { id: 'known-vl', enabled: true, supportsVision: true },
        { id: 'known-text', enabled: true, supportsVision: false }
      ])
    ]
    const routeGroups: ModelFabricRouteGroup[] = [
      {
        id: 'rg-five',
        label: 'Five Unknowns',
        enabled: true,
        strategy: 'order',
        targets: [
          { providerId: 'p1', modelId: 'u1', enabled: true },
          { providerId: 'p1', modelId: 'u2', enabled: true },
          { providerId: 'p1', modelId: 'u3', enabled: true },
          { providerId: 'p1', modelId: 'u4', enabled: true },
          { providerId: 'p1', modelId: 'u5', enabled: true }
        ],
        createdAt: 1,
        updatedAt: 1
      },
      {
        id: 'rg-two',
        label: 'Two Unknowns',
        enabled: true,
        strategy: 'order',
        targets: [
          { providerId: 'p1', modelId: 'u1', enabled: true },
          { providerId: 'p1', modelId: 'u2', enabled: true }
        ],
        createdAt: 1,
        updatedAt: 1
      },
      {
        id: 'rg-mixed-known',
        label: 'Mixed Known',
        enabled: true,
        strategy: 'order',
        targets: [
          { providerId: 'p1', modelId: 'known-vl', enabled: true },
          { providerId: 'p1', modelId: 'known-text', enabled: true }
        ],
        createdAt: 1,
        updatedAt: 1
      }
    ]
    const rgStore = makeMemoryStore(providers, routeGroups)
    const probedModelIds: string[] = []
    const completeIrText = vi.fn(async (meta: ModelFabricInProcessRequestMeta, ir: ModelFabricIrRequest) => {
      probedModelIds.push(meta.selection.modelId)
      return answerExactProbeColor(meta, ir)
    })
    const rgMessages: ModelFabricIrMessage[] = []
    installMockRuntime(rgStore, {
      completeIrText,
      streamIr: vi.fn(async (_meta: unknown, ir: ModelFabricIrRequest) => {
        rgMessages.push(...ir.messages)
        return makeStreamResult(PELAGO_ROUTE_GROUP_PROVIDER_ID, 'rg-five')
      })
    })
    await executePelagoDirectSessionTurn(
      buildTurnArgs({
        sessionId: 'sess-rg-5',
        workspace,
        selection: { providerId: PELAGO_ROUTE_GROUP_PROVIDER_ID, modelId: 'rg-five' },
        sink: makeTurnSink().sink,
        text: 'Check group',
        userBlocks: [{ type: 'text', text: 'Check group' }, { type: 'image-ref', path: pngPath }]
      })
    )
    expect(probedModelIds).toEqual(['u1', 'u2', 'u3', 'u4'])
    expect(rgMessages.some((m) => m.parts.some((p) => p.kind === 'image'))).toBe(false)
    expect(
      await resolveDirectModelSupportsVision(
        { providerId: PELAGO_ROUTE_GROUP_PROVIDER_ID, modelId: 'rg-two' },
        rgStore
      )
    ).toBe(true)

    // Mixed known-only route group has 0 unknown targets: must not probe or emit checking notice.
    completeIrText.mockClear()
    const mixedSink = makeTurnSink()
    await executePelagoDirectSessionTurn(
      buildTurnArgs({
        sessionId: 'sess-rg-mixed',
        workspace,
        selection: { providerId: PELAGO_ROUTE_GROUP_PROVIDER_ID, modelId: 'rg-mixed-known' },
        sink: mixedSink.sink,
        text: 'Mixed group',
        userBlocks: [{ type: 'text', text: 'Mixed group' }, { type: 'image-ref', path: pngPath }]
      })
    )
    expect(completeIrText).not.toHaveBeenCalled()
    expect(mixedSink.notices).not.toContain(VISION_PROBE_CHECKING_NOTICE)

    // History replay-only image triggers probe and hydrates image into replayed IR messages.
    const replayStore = makeMemoryStore([makeProvider('ztc-fuse', [{ id: 'replay-m', enabled: true }])])
    const replaySent: ModelFabricIrMessage[] = []
    const replayComplete = vi.fn(async (meta: ModelFabricInProcessRequestMeta, ir: ModelFabricIrRequest) =>
      answerExactProbeColor(meta, ir)
    )
    installMockRuntime(replayStore, {
      completeIrText: replayComplete,
      streamIr: vi.fn(async (_meta: unknown, ir: ModelFabricIrRequest) => {
        replaySent.push(...ir.messages)
        return makeStreamResult('ztc-fuse', 'replay-m')
      })
    })
    const history: AgentJournalRenderItem[] = [
      {
        itemId: 'hist-u1',
        sequence: 1,
        body: {
          kind: 'message',
          role: 'user',
          state: 'completed',
          blocks: [{ type: 'text', text: 'Earlier shot' }, { type: 'image-ref', path: pngPath }]
        }
      } as AgentJournalRenderItem,
      {
        itemId: 'hist-a1',
        sequence: 2,
        body: { kind: 'message', role: 'assistant', state: 'completed', blocks: [{ type: 'text', text: 'Noted.' }] }
      } as AgentJournalRenderItem
    ]
    await executePelagoDirectSessionTurn(
      buildTurnArgs({
        sessionId: 'sess-replay-img',
        workspace,
        selection: { providerId: 'ztc-fuse', modelId: 'replay-m' },
        sink: makeTurnSink().sink,
        text: 'Follow up on earlier screenshot',
        history
      })
    )
    expect(replayComplete).toHaveBeenCalledTimes(1)
    expect(replaySent.some((m) => m.parts.some((p) => p.kind === 'image'))).toBe(true)
  })

  it('applies identical probe rules on external-triggered turns (actsForOwner=false) without relaxing path boundaries', async () => {
    const { workspace, pngPath } = await writeWorkspacePng()
    const outsideDir = await mkdtemp(join(tmpdir(), 'pelago-outside-vision-'))
    tempDirs.push(outsideDir)
    const outsidePng = join(outsideDir, 'secret.png')
    await writeFile(outsidePng, generateSolidColorPngBuffer('blue'))

    const extStore = makeMemoryStore([makeProvider('ztc-fuse', [{ id: 'ext-m', enabled: true }])])
    const extComplete = vi.fn(async (meta: ModelFabricInProcessRequestMeta, ir: ModelFabricIrRequest) =>
      answerExactProbeColor(meta, ir)
    )
    const extSent: ModelFabricIrMessage[] = []
    installMockRuntime(extStore, {
      completeIrText: extComplete,
      streamIr: vi.fn(async (_meta: unknown, ir: ModelFabricIrRequest) => {
        extSent.push(...ir.messages)
        return makeStreamResult('ztc-fuse', 'ext-m')
      })
    })

    // Out-of-boundary image is rejected by sandbox -> 0 authorized images -> no probe, no image sent.
    await executePelagoDirectSessionTurn(
      buildTurnArgs({
        sessionId: 'sess-ext-blocked',
        workspace,
        selection: { providerId: 'ztc-fuse', modelId: 'ext-m' },
        sink: makeTurnSink().sink,
        text: 'Look outside',
        userBlocks: [{ type: 'text', text: 'Look outside' }, { type: 'image-ref', path: outsidePng }],
        actsForOwner: false
      })
    )
    expect(extComplete).not.toHaveBeenCalled()
    expect(extSent.some((m) => m.parts.some((p) => p.kind === 'image'))).toBe(false)

    // Authorized in-workspace image probes normally and sends the image in the same turn.
    extSent.length = 0
    await executePelagoDirectSessionTurn(
      buildTurnArgs({
        sessionId: 'sess-ext-allowed',
        workspace,
        selection: { providerId: 'ztc-fuse', modelId: 'ext-m' },
        sink: makeTurnSink().sink,
        text: 'Look in workspace',
        userBlocks: [{ type: 'text', text: 'Look in workspace' }, { type: 'image-ref', path: pngPath }],
        actsForOwner: false
      })
    )
    expect(extComplete).toHaveBeenCalledTimes(1)
    expect(extSent.some((m) => m.parts.some((p) => p.kind === 'image'))).toBe(true)
  })
})
