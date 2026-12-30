// A saved service on every engine: an address the owner allowed for good is not asked about, another one is.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BotAgent } from '../../shared/bot-types'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'
import { engineToolLines } from '../bots/bot-preamble-engine-tools'
import {
  createPelagoCredentialVaultStore,
  type PelagoCredentialVaultStore
} from '../bots/pelago-vault/pelago-credential-vault-store'
import { dispatchDirectToolCall } from '../pelago-direct/pelago-direct-tool-dispatch'
import { createEngineBench, type EngineBench } from './employee-engines.test-fixture'
import { runEmployeeTool } from './employee-native-tool-run'

const SEARCH = 'https://api.exa.ai/search'
let bench: EngineBench
let store: PelagoCredentialVaultStore
let folder = ''

vi.mock('./employee-tool-context', () => ({
  employeeOfSession: () => ({ bot: bench.bot, isIsolatedStep: false }),
  employeeToolContext: async () => bench.context()
}))
vi.mock('../bots/pelago-vault/pelago-credential-vault-store', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  getHostPelagoCredentialVaultStore: () => store
}))
vi.mock('../pelago-direct/pelago-direct-vault-http-client', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  guardedVaultHttpRequest: async () => ({
    finalUrl: SEARCH, host: 'api.exa.ai', status: 200, contentType: 'application/json',
    contentDisposition: '', headers: {}, bodyText: '{"results":["found"]}', isBinary: false,
    byteLength: 21, redirectCount: 0, extraScrubSecrets: []
  })
}))

beforeEach(async () => {
  bench = await createEngineBench()
  setSecretStore({
    isEncryptionAvailable: () => true,
    mockKeychain: () => false,
    describeProtectionGap: () => null,
    describeSealing: () => ({ kind: 'os-keychain' }),
    encryptString: (text) => Buffer.from(text, 'utf8'),
    decryptString: (cipher) => cipher.toString('utf8')
  })
  folder = mkdtempSync(join(tmpdir(), 'saved-services-'))
  store = createPelagoCredentialVaultStore(join(folder, 'vault.enc'))
  await store.upsertEntry({
    label: 'Exa', alias: 'exa', category: 'dev_service', serviceName: 'Exa', visibility: 'all_bots',
    howToUse: 'POST a query to the search address.',
    proxy: {
      enabled: true, allowedHosts: ['api.exa.ai'], allowWriteMethods: true,
      mainCall: { method: 'POST', address: SEARCH }
    },
    standingCalls: [{ method: 'POST', address: SEARCH }],
    secretValue: ['exa', 'fake', '20261229'].join('-')
  })
})
afterEach(async () => {
  _resetSecretStoreForTests()
  rmSync(folder, { recursive: true, force: true })
  await bench.dispose()
})

/** As the engine reaches it: Pelago Direct by its own tool, the others by `pelago bot vault ...`. */
async function reach(
  agent: BotAgent,
  tool: 'vault_list_credentials' | 'vault_http_request',
  args: Record<string, unknown> = {}
): Promise<string> {
  bench.bot.agent = agent
  if (agent !== 'pelago-direct') {
    const { text } = await runEmployeeTool(
      { runtime: {}, collab: {}, folderOf: async () => bench.home, readSessionActsForOwner: () => true } as never,
      {
        bot: bench.bot, sessionId: 'chat-1', permission: 'accept-edits', tool, args,
        signal: new AbortController().signal
      }
    )
    return text
  }
  const outcome = await dispatchDirectToolCall(
    { callId: 'c', name: tool, argsJson: JSON.stringify(args) },
    bench.context()
  )
  return outcome.kind === 'result' && outcome.part.kind === 'tool_result' ? outcome.part.text : ''
}

describe.each(['pelago-direct', 'antigravity', 'codex'] as const)('on %s', (agent) => {
  const post = (url: string) =>
    reach(agent, 'vault_http_request', { credential_ref: 'exa', url, method: 'POST', body: '{"query":"x"}' })

  it('is not asked about at the address allowed for good, and is at another', async () => {
    expect(await reach(agent, 'vault_list_credentials')).toContain('POST a query to the search address.')
    expect(await post(SEARCH)).toContain('found')
    expect(bench.sheets).toEqual([])
    expect(await post('https://api.exa.ai/contents')).toContain('found')
    expect(bench.sheets).toEqual([
      expect.objectContaining({ action: 'exec.vault_proxy', matter: expect.stringContaining('service:') })
    ])
  })

  it('is asked about every time while the owner approves everything', async () => {
    bench.setPolicy('approval')
    await post(SEARCH)
    await post(SEARCH)
    expect(bench.sheets.map(({ matter }) => matter)).toEqual([null, null])
  })

  it('is told in one sentence where the saved services are', () => {
    const lines = engineToolLines(agent, 'pelago').filter((line) => line.includes('your owner saved'))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/how to use it.*look there first whenever your owner names a service, also one you know/)
    expect(lines[0]).toContain(agent === 'pelago-direct' ? 'vault_list_credentials' : 'pelago bot vault list')
  })
})

it('asks the other engines by sheet for a new address where the company asks nobody, never for a known one', async () => {
  bench.setPolicy('autonomous')
  for (const agent of ['antigravity', 'codex'] as const) {
    await reach(agent, 'vault_http_request', { credential_ref: 'exa', url: SEARCH, method: 'POST', body: '{}' })
  }
  expect(bench.sheets).toEqual([])
  await reach('codex', 'vault_http_request', {
    credential_ref: 'exa', url: 'https://api.exa.ai/contents', method: 'POST', body: '{}'
  })
  expect(bench.sheets).toHaveLength(1)
})
