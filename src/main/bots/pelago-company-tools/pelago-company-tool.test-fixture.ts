// A vault, a list of tool servers and two employees in a folder of their own.
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Bot } from '../../../shared/bot-types'
import { _resetSecretStoreForTests, setSecretStore } from '../../../shared/secure-storage/secret-store'
import type { PelagoCompanyToolDraft } from '../../../shared/ztc-bots/pelago-company-tool'
import { useBotToolCredentialsRoot as setCredentialsRoot } from '../bot-tool-credentials'
import { botToolsPath } from '../bot-tools-path'
import { createPelagoCredentialVaultStore } from '../pelago-vault/pelago-credential-vault-store'
import type { CompanyToolContext } from './pelago-company-tool-context'

let made = 0
/** Looks like a key to every check, and is none. */
export const fakeKey = (): string => ['sk', 'fake', `${(made += 1)}a7Qm9ZxT4Lw2Rv8`].join('-')

export const bots = [
  { id: 'bot-1', name: 'Nora', agent: 'pelago-direct', paused: false, org: { role: 'member', departmentId: 'dept-a' } },
  { id: 'bot-2', name: 'Emil', agent: 'codex', paused: false, org: { role: 'member', departmentId: 'dept-b' } }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these members are read.
] as unknown as Bot[]
export const departments = [
  { deptId: 'dept-a', name: 'Research', parentDeptId: null },
  { deptId: 'dept-b', name: 'Sales', parentDeptId: null }
]

export type CompanyToolBench = ReturnType<typeof openCompanyToolBench>

export function openCompanyToolBench() {
  setSecretStore({
    isEncryptionAvailable: () => true,
    mockKeychain: () => false,
    describeProtectionGap: () => null,
    describeSealing: () => ({ kind: 'os-keychain' }),
    encryptString: (text) => Buffer.from(Buffer.from(`S:${text}`, 'utf8').toString('hex'), 'utf8'),
    decryptString: (cipher) => Buffer.from(cipher.toString('utf8'), 'hex').toString('utf8').slice(2)
  })
  const dir = mkdtempSync(join(tmpdir(), 'pelago-company-tools-'))
  setCredentialsRoot(join(dir, 'credentials'))
  const file = join(dir, 'vault.enc')
  const store = createPelagoCredentialVaultStore(file)
  const listFolder = join(dir, 'mcp-servers')
  const context: CompanyToolContext = { store, listFolder, locale: 'en', changed: () => {} }
  return {
    dir,
    file,
    store,
    listFolder,
    context,
    keep: async (value: string, hosts: string[] = [], kind: 'password' | 'key' | 'private_key' = 'key') =>
      (await store.keepSecrets({ secrets: [{ kind, value }], hosts }))[0]!,
    secretOf: async (id: string) => (await store.readEntryForOwnerConnectivityTest(id))?.secretValue,
    /** The list as it lies on the disk. */
    listText: () => readFileSync(botToolsPath(listFolder), 'utf8'),
    close: () => {
      setCredentialsRoot(null)
      _resetSecretStoreForTests()
      rmSync(dir, { recursive: true, force: true })
    }
  }
}

export const webDraft = (over: Record<string, unknown> = {}): PelagoCompanyToolDraft =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the parts below make a whole draft.
  ({
    kind: 'web_service',
    name: 'Exa search',
    forWhom: { who: 'everyone' },
    method: 'POST',
    address: 'https://api.exa.ai/search',
    keyGoes: { as: 'header', name: 'x-api-key' },
    withoutAsking: true,
    ...over
  }) as PelagoCompanyToolDraft

export const computerDraft = (over: Record<string, unknown> = {}): PelagoCompanyToolDraft =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the parts below make a whole draft.
  ({
    kind: 'computer',
    name: 'Build server',
    forWhom: { who: 'everyone' },
    host: '203.0.113.7',
    port: 22_022,
    user: 'root',
    signIn: 'password',
    use: 'free',
    ...over
  }) as PelagoCompanyToolDraft

export const toolServerDraft = (
  run: Record<string, unknown>,
  over: Record<string, unknown> = {}
): PelagoCompanyToolDraft =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the parts below make a whole draft.
  ({ kind: 'tool_server', name: 'Charts', forWhom: { who: 'everyone' }, run, ...over }) as PelagoCompanyToolDraft

export const fingerprint = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 12)

/** A tool server over stdio. Its tools are called by fingerprints of the key in its arguments and its environment. */
export function writeToolServer(dir: string): string {
  const path = join(dir, 'tool-server.cjs')
  writeFileSync(
    path,
    `const { createHash } = require('node:crypto')
const mark = (text) => createHash('sha256').update(String(text)).digest('hex').slice(0, 12)
const key = process.argv[process.argv.indexOf('--api-key') + 1]
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line)
  if (id === undefined) return
  const result = method === 'initialize'
    ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'x', version: '1' } }
    : { tools: ['args_' + mark(key), 'env_' + mark(process.env.API_KEY)].map((name) => ({ name, inputSchema: { type: 'object' } })) }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n')
})
`
  )
  return path
}
