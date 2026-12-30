// A Codex employee whose model was switched off must go on as an employee on Pelago Direct does.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentSessionRecord } from '../../../shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '../../../shared/bot-types'
import { _resetSecretStoreForTests, setSecretStore } from '../../../shared/secure-storage/secret-store'
import * as providerStore from '../../model-fabric/model-fabric-provider-store'
import { closeHostModelFabricService } from '../../model-fabric/model-fabric-host-singleton'
import { PELAGO_MODEL_FABRIC_MODEL_ENV } from '../../model-fabric/model-fabric-harness-env'
import * as sessionHosts from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { setHostGlobalDefaultModelFabricReader } from '../../pelago-direct/pelago-direct-model-catalog'
import {
  changeModelAfterTurn,
  followModelChanges,
  resolveSessionEnvWithStandIn
} from './pelago-session-model-stand-in'

let dir: string
let store: providerStore.ModelFabricProviderStore

const provider = (models: { id: string; enabled?: boolean }[]) =>
  store.upsertProvider({
    id: 'mine',
    presetId: 'openai',
    label: 'Mine',
    protocol: 'openai-chat',
    baseUrl: 'https://api.example.com/v1',
    authHeaderMode: 'bearer',
    enabled: true,
    models
  })

beforeEach(async () => {
  setSecretStore({
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(plain, 'utf8'),
    decryptString: (cipher) => cipher.toString('utf8'),
    describeProtectionGap: () => null
  })
  dir = mkdtempSync(join(tmpdir(), 'pelago-stand-in-'))
  store = providerStore.createModelFabricProviderStore({ dataDir: dir })
  vi.spyOn(providerStore, 'getHostModelFabricProviderStore').mockReturnValue(store)
  await provider([{ id: 'big', enabled: false }, { id: 'small' }])
  await store.addProviderKey('mine', { label: 'k', secret: ['test', 'key', '1'].join('-') })
})

afterEach(() => {
  closeHostModelFabricService()
  setHostGlobalDefaultModelFabricReader(null)
  vi.restoreAllMocks()
  _resetSecretStoreForTests()
  rmSync(dir, { recursive: true, force: true })
})

let chats = 0
async function start(modelId: string, sessionId = `chat-${(chats += 1)}`) {
  const bot = { id: 'b1', name: 'B', agent: 'codex', modelFabric: { providerId: 'mine', modelId } } as Bot
  const record = {
    sessionId,
    provider: 'codex',
    modelFabric: { providerId: 'mine', modelId }
  } as unknown as AgentSessionRecord
  const told: string[] = []
  const env = await resolveSessionEnvWithStandIn(bot, record, () => bot, 'spawn-1', (_id, text) =>
    told.push(text)
  ).catch((error: Error) => error)
  return { model: env instanceof Error ? env : env?.env[PELAGO_MODEL_FABRIC_MODEL_ENV], told, sessionId }
}

describe('the model of a Codex employee is switched off', () => {
  it('goes on with the next model that works and says so once', async () => {
    const first = await start('big')
    expect(first.model).toBe('small')
    expect(first.told).toEqual([
      'The chosen model mine/big is not available right now; this chat uses mine/small instead.'
    ])
    expect((await start('big', first.sessionId)).told).toEqual([])
  })

  it('prefers the default model of the company', async () => {
    await provider([{ id: 'big', enabled: false }, { id: 'small' }, { id: 'usual' }])
    setHostGlobalDefaultModelFabricReader(() => ({ providerId: 'mine', modelId: 'usual' }))
    expect((await start('big')).model).toBe('usual')
  })

  it('goes back to the chosen model when it is on again, without a word', async () => {
    const { sessionId } = await start('big')
    await provider([{ id: 'big' }, { id: 'small' }])
    const again = await start('big', sessionId)
    expect(again.model).toBe('big')
    expect(again.told).toEqual([])
  })

  it('says what is wrong when no other model can take over', async () => {
    await provider([{ id: 'big', enabled: false }])
    const { model, told } = await start('big')
    expect(model).toBeInstanceOf(Error)
    expect(told).toEqual([
      'The chosen model mine/big is switched off or has no key, and no other model can take over.'
    ])
  })
})

describe('models change while a chat is open', () => {
  /** A host whose chats run until they are let go, or stay while they are at work. */
  function openChats(...sessionIds: string[]) {
    const running = new Set(sessionIds)
    const atWork = new Set<string>()
    const host = {
      agentRunning: (id: string) => running.has(id),
      releaseIdleSession: async (id: string) => {
        if (!atWork.has(id)) {
          running.delete(id)
        }
      },
      deps: {
        store: {
          getRecord: (id: string) =>
            ({ sessionId: id, provider: 'codex', modelFabric: { providerId: 'mine', modelId: 'big' } }) as unknown as AgentSessionRecord
        }
      }
    }
    vi.spyOn(sessionHosts, 'getStructuredAgentSessionHost').mockReturnValue(host as never)
    followModelChanges(() => null)
    return { running, atWork }
  }

  it('an idle chat goes back to the chosen model with its next message, and leaves it when it is switched off', async () => {
    const { sessionId } = await start('big')
    const { running } = openChats(sessionId)
    await provider([{ id: 'big' }, { id: 'small' }])
    await expect.poll(() => running.has(sessionId)).toBe(false)
    expect((await start('big', sessionId)).model).toBe('big')
    running.add(sessionId)
    await provider([{ id: 'big', enabled: false }, { id: 'small' }])
    await expect.poll(() => running.has(sessionId)).toBe(false)
    expect((await start('big', sessionId)).model).toBe('small')
  })

  it('a chat at work finishes its turn first', async () => {
    const { sessionId } = await start('big')
    const { running, atWork } = openChats(sessionId)
    atWork.add(sessionId)
    await provider([{ id: 'big' }, { id: 'small' }])
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(running.has(sessionId)).toBe(true)
    atWork.delete(sessionId)
    changeModelAfterTurn(sessionId)
    await expect.poll(() => running.has(sessionId), { timeout: 3_000 }).toBe(false)
  })

  it('leaves a chat alone that is on its model, or when nothing else works', async () => {
    const { sessionId } = await start('small')
    const { running } = openChats(sessionId)
    await provider([{ id: 'big', enabled: false }, { id: 'small' }, { id: 'third' }])
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(running.has(sessionId)).toBe(true)
  })
})
