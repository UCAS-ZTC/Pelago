// A whole turn with the app's own parts: what reaches the model of a long chat, and that it can open a folded matter
// and go on with what it reads. Only the model itself is played.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModelFabricIrMessage, ModelFabricIrRequest } from '../../model-fabric/model-fabric-ir-types'
import * as providerStoreModule from '../../model-fabric/model-fabric-provider-store'
import * as runtimeServiceModule from '../../model-fabric/model-fabric-runtime-service'
import { PelagoDirectPromptRegistry } from '../pelago-direct-prompt-registry'
import { executePelagoDirectSessionTurn } from '../pelago-direct-session-turn'
import { CHAT_FOLD_PREFIX } from './chat-fold-carry'
import { ChatScript, MINUTE, openChats, OWN_CHAT } from './chat-folding.test-fixture'

const SELECTION = { providerId: 'maker', modelId: 'group/gm' }
let folder: string
let chats: ReturnType<typeof openChats> | null = null

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'pelago-chat-folding-'))
})
afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  chats?.close()
  chats = null
  await rm(folder, { recursive: true, force: true })
})

/** The model opens what `opens` says and then answers. */
function playModel(opens: string): ModelFabricIrRequest[] {
  const requests: ModelFabricIrRequest[] = []
  const streamIr = async (_meta: unknown, request: ModelFabricIrRequest) => {
    requests.push(structuredClone(request))
    const looks = requests.length === 1
    return {
      ...SELECTION,
      protocol: 'openai-chat' as const,
      events: (async function* () {
        yield looks
          ? { kind: 'block_start', blockKey: 'a', blockKind: 'tool_call', callId: 'look', name: 'read_file' }
          : { kind: 'block_start', blockKey: 'a', blockKind: 'text' }
        yield looks
          ? { kind: 'block_delta', blockKey: 'a', deltaType: 'tool_args', text: JSON.stringify({ path: opens }) }
          : { kind: 'block_delta', blockKey: 'a', deltaType: 'text', text: '97 characters.' }
        yield { kind: 'block_stop', blockKey: 'a' }
        yield { kind: 'stream_end', stopReason: looks ? 'tool_use' : 'end_turn' }
      })(),
      getUsage: () => ({ inputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheCreationTokens: 0 })
    }
  }
  const provider = {
    id: 'maker', label: 'maker', presetId: 'openai', protocol: 'openai-chat', baseUrl: 'https://api.example.com/v1',
    authHeaderMode: 'bearer', enabled: true, keys: [], models: [{ id: 'group/gm', enabled: true }],
    failover: { cooldownMs: 1, maxAttempts: 1 }, createdAt: 1, updatedAt: 1
  }
  const store = { listProviders: async () => ({ providers: [provider], routeGroups: [], recoveredFromBackup: false }) }
  vi.spyOn(providerStoreModule, 'getHostModelFabricProviderStore').mockReturnValue(store as never)
  vi.spyOn(runtimeServiceModule, 'getHostModelFabricService').mockReturnValue({ store, streamIr } as never)
  return requests
}

async function turn(text: string): Promise<void> {
  const chat = new ChatScript()
    .errand('Write the notice for the reading day.', 'notice.docx', 'The notice is ready.')
    .wait(60 * MINUTE)
    .errand('Make the price list for the office move.', 'prices.xlsx', 'The total is 4,812 euro.')
  chats = openChats({ [OWN_CHAT]: chat })
  await executePelagoDirectSessionTurn({
    sessionId: OWN_CHAT,
    fence: 1,
    spawnToken: 'spawn',
    launchDirectory: folder,
    bot: null,
    readBot: () => null,
    readActsForOwner: () => true,
    readOnlyMode: null,
    standingInstructions: null,
    selection: SELECTION,
    explicit: true,
    interactionMode: 'default',
    permissionChoice: 'ask',
    alwaysAllowed: new Set(),
    prompts: new PelagoDirectPromptRegistry(),
    sink: { appendItem: vi.fn(), publish: vi.fn(), setActivity: vi.fn(), setContextUsage: vi.fn(), bindLiveText: vi.fn(), publishLiveText: vi.fn() } as never,
    reads: () => chats!.reads() as never,
    skipIds: new Set(),
    turnId: 'turn',
    turnIdentity: { kind: 'turn', agent: 'pelago-direct', sessionId: OWN_CHAT, itemId: 'turn' } as never,
    turnScope: { kind: 'turn', turnItemId: 'turn' },
    userItemId: 'now',
    text,
    startedAt: Date.now(),
    requestedAt: Date.now(),
    controller: new AbortController(),
    isEnded: () => false,
    onDone: vi.fn(),
    compactionStorageRoot: folder
  })
}

const partsOf = (messages: readonly ModelFabricIrMessage[]) => messages.flatMap(({ parts }) => parts)

describe('a turn in a long chat', () => {
  it('starts from overviews, is told which matter is meant, and reads it in full', async () => {
    const requests = playModel('chat:M1')
    await turn('How many characters does notice.docx have?')
    expect(requests).toHaveLength(2)
    const first = partsOf(requests[0]!.messages)
    const fold = first[0]!
    expect(fold.kind === 'text' && fold.text.startsWith(CHAT_FOLD_PREFIX)).toBe(true)
    expect(JSON.stringify(first)).not.toContain('RAW-notice.docx')
    expect(JSON.stringify(first)).toContain('RAW-prices.xlsx')
    const last = requests[0]!.messages.at(-1)!.parts
    expect(last.map((part) => (part.kind === 'text' ? part.text : ''))).toEqual(
      expect.arrayContaining([
        expect.stringContaining('read_file(path="chat:M1")'),
        'How many characters does notice.docx have?'
      ])
    )
    const answer = partsOf(requests[1]!.messages).findLast((part) => part.kind === 'tool_result')
    expect(answer).toMatchObject({ isError: false })
    expect(JSON.stringify(answer)).toContain('RAW-notice.docx')
  })

  it('is sent as before with the switch off', async () => {
    vi.stubEnv('PELAGO_CHAT_FOLDING', 'off')
    const requests = playModel('chat:list')
    await turn('How many characters does notice.docx have?')
    expect(JSON.stringify(requests[0]!.messages)).toContain('RAW-notice.docx')
    expect(JSON.stringify(requests[0]!.messages)).not.toContain(CHAT_FOLD_PREFIX)
  })
})
