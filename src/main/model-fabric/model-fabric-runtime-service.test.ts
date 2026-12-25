// Verifies ModelFabricRuntimeService.streamIr releases in-flight budget reservations on unstarted/aborted streams.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'
import { evaluateLayeredBotBudgetStatus } from '../bots/pelago-model-routing/pelago-layered-budget'
import type { PelagoModelLedgerStore } from '../bots/pelago-model-routing/pelago-model-ledger-store'
import type { ModelFabricIrRequest } from './model-fabric-ir-types'
import type { UpstreamFetchFn } from './model-fabric-pinned-fetch'
import {
  createModelFabricProviderStore,
  type ModelFabricProviderStore
} from './model-fabric-provider-store'
import { ModelFabricRuntimeService } from './model-fabric-runtime-service'

const tempDirs: string[] = []

function makeStore(): ModelFabricProviderStore {
  setSecretStore({
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(plain, 'utf8'),
    decryptString: (cipher) => cipher.toString('utf8'),
    describeProtectionGap: () => null
  })
  const dir = mkdtempSync(join(tmpdir(), 'pelago-mf-runtime-inflight-'))
  tempDirs.push(dir)
  return createModelFabricProviderStore({ dataDir: dir })
}

function makeZeroSpendLedger(): PelagoModelLedgerStore {
  const zero = { dailyUsd: 0, weeklyUsd: 0, dailyQuotaUnits: 0 }
  return {
    readBotSpendTotals: () => zero,
    readDepartmentSpendTotals: () => zero,
    readCompanySpendTotals: () => zero
  } as unknown as PelagoModelLedgerStore
}

function makeBudgetedBot(botId: string): Bot {
  return {
    id: botId,
    name: 'Budgeted Bot',
    agent: 'pelago-direct',
    modelPolicy: {
      budget: {
        dailyHardQuotaUnits: 1
      }
    }
  } as unknown as Bot
}

const sampleIr: ModelFabricIrRequest = {
  model: 'gpt-4o-mini',
  system: ['Be concise.'],
  messages: [{ role: 'user', parts: [{ kind: 'text', text: 'hello' }] }],
  tools: [],
  stream: true
}

const sampleSseBody =
  'data: {"id":"c1","model":"gpt-4o-mini","choices":[{"index":0,"delta":{"role":"assistant","content":"ok"},"finish_reason":null}]}\n\n' +
  'data: {"id":"c1","model":"gpt-4o-mini","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n' +
  'data: [DONE]\n\n'

afterEach(() => {
  _resetSecretStoreForTests()
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('ModelFabricRuntimeService.streamIr in-flight budget release', () => {
  it('releases in-flight budget reservation when an unstarted stream is aborted via signal or returned early', async () => {
    const store = makeStore()
    await store.upsertProvider({
      id: 'p-openai',
      presetId: 'openai',
      label: 'OpenAI',
      protocol: 'openai-chat',
      baseUrl: 'https://api.openai.com/v1',
      authHeaderMode: 'bearer',
      enabled: true,
      models: [{ id: 'gpt-4o-mini' }]
    })
    await store.addProviderKey('p-openai', { label: 'primary', secret: 'sk-test-inflight-1111' })

    const fetchUpstream: UpstreamFetchFn = async () =>
      new Response(sampleSseBody, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' }
      })

    const bot = makeBudgetedBot('bot-inflight-leak-test')
    const ledger = makeZeroSpendLedger()
    const isBotHardLocked = async () =>
      (await evaluateLayeredBotBudgetStatus({ bot, ledger })).hardLocked

    const svc = new ModelFabricRuntimeService(store, { fetchUpstream })
    try {
      expect(await isBotHardLocked()).toBe(false)

      // 1. Abort an unstarted stream BEFORE entering `for await`.
      const abortCtrl = new AbortController()
      const removeSpy = vi.spyOn(abortCtrl.signal, 'removeEventListener')
      const unstartedAborted = await svc.streamIr(
        {
          sessionId: 's-unstarted-abort',
          botId: bot.id,
          agent: 'pelago-direct',
          selection: { providerId: 'p-openai', modelId: 'gpt-4o-mini' },
          signal: abortCtrl.signal
        },
        sampleIr
      )
      expect(unstartedAborted.providerId).toBe('p-openai')
      // Reservation is active while stream handle is open.
      expect(await isBotHardLocked()).toBe(true)

      abortCtrl.abort(new Error('caller dropped stream before iterating'))
      // Reservation must be released immediately even though `for await` never ran.
      expect(await isBotHardLocked()).toBe(false)
      expect(removeSpy).toHaveBeenCalledWith('abort', expect.any(Function))

      // 2. Calling `.return()` before entering `for await` (without an AbortSignal) must also release.
      const unstartedReturned = await svc.streamIr(
        {
          sessionId: 's-unstarted-return',
          botId: bot.id,
          agent: 'pelago-direct',
          selection: { providerId: 'p-openai', modelId: 'gpt-4o-mini' }
        },
        sampleIr
      )
      expect(await isBotHardLocked()).toBe(true)
      await unstartedReturned.events.return(undefined)
      expect(await isBotHardLocked()).toBe(false)

      // 3. Normal iteration releases reservation and cleans up abort listener on completion.
      const normalCtrl = new AbortController()
      const normalRemoveSpy = vi.spyOn(normalCtrl.signal, 'removeEventListener')
      const normalStream = await svc.streamIr(
        {
          sessionId: 's-normal',
          botId: bot.id,
          agent: 'pelago-direct',
          selection: { providerId: 'p-openai', modelId: 'gpt-4o-mini' },
          signal: normalCtrl.signal
        },
        sampleIr
      )
      expect(await isBotHardLocked()).toBe(true)
      const events: unknown[] = []
      for await (const ev of normalStream.events) {
        events.push(ev)
      }
      expect(events.length).toBeGreaterThan(0)
      expect(await isBotHardLocked()).toBe(false)
      expect(normalRemoveSpy).toHaveBeenCalledWith('abort', expect.any(Function))
    } finally {
      svc.close()
    }
  })
})
