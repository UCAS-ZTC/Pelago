// Opens, fills and reads again every store that keeps its files in the home's or the app's data folder, and
// writes down each path it touched. It imports nothing of `data-places`, so the same file can be run on a
// version from before the central place: that is how the list in the test was checked.
import { createRequire, syncBuiltinESMExports } from 'node:module'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { vi } from 'vitest'
import { setAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { setSecretStore } from '../../shared/secure-storage/secret-store'
import { fakeAppEnvironment } from '../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'

const PATH_CALLS = (
  'access appendFile chmod copyFile cp createReadStream createWriteStream exists link lstat lutimes mkdir ' +
  'mkdtemp open opendir readdir readFile readlink realpath rename rm rmdir stat statfs symlink truncate ' +
  'unlink utimes watch watchFile writeFile'
).split(' ')

const fs: Record<string, unknown> = createRequire(import.meta.url)('node:fs')

/** Every path given to any call of `node:fs` while `run` works. */
export async function touchedPaths(run: () => Promise<void>): Promise<string[]> {
  const touched = new Set<string>()
  const restore: (() => void)[] = []
  const note = (args: readonly unknown[]) => {
    for (const arg of args.slice(0, 2)) {
      if (typeof arg === 'string' && arg.includes(sep)) {
        touched.add(arg)
      }
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: node:fs carries its promise API here.
  for (const api of [fs, fs.promises as Record<string, unknown>]) {
    for (const name of PATH_CALLS.flatMap((call) => [call, `${call}Sync`])) {
      const original = api[name]
      if (typeof original !== 'function') {
        continue
      }
      api[name] = Object.assign(function watched(this: unknown, ...args: unknown[]) {
        note(args)
        return Reflect.apply(original, this, args)
      }, original)
      restore.push(() => void (api[name] = original))
    }
  }
  syncBuiltinESMExports()
  try {
    await run()
  } finally {
    for (const back of restore) {
      back()
    }
    syncBuiltinESMExports()
  }
  return [...touched]
}

export function installHost(home: string, userData: string): void {
  setAppEnvironment(
    fakeAppEnvironment({
      getPath: (name) =>
        name === 'home'
          ? home
          : name === 'userData'
            ? userData
            : name === 'logs'
              ? join(userData, 'logs')
              : name === 'appData'
                ? join(home, 'AppData', 'Roaming')
                : join(home, name)
    })
  )
  setSecretStore({
    isEncryptionAvailable: () => true,
    mockKeychain: () => false,
    describeProtectionGap: () => null,
    describeSealing: () => ({ kind: 'os-keychain' }),
    encryptString: (text: string) => Buffer.from(`sealed:${Buffer.from(text).toString('hex')}`),
    decryptString: (sealed: Buffer) =>
      Buffer.from(sealed.toString().slice('sealed:'.length), 'hex').toString()
  })
}

/** `word` marks everything that is written, so that a reader can tell whose data it got. */
export async function useEveryStore(word: string, userData: string): Promise<string[]> {
  const read: unknown[] = []
  const key = `${word}-key-0123456789`

  const userDataPath = await import('../persistence/loading-store/user-data-path')
  userDataPath.initDataPath()
  const { getProfileUserDataPath } = await import('../orca-profiles/profile-storage-paths')
  read.push(userDataPath.getDataFile(), getProfileUserDataPath())

  const azure = await import('../azure-devops/credential-store')
  await azure.saveAzureDevOpsCredential({ pat: key })
  azure._setAzureDevOpsCredentialPathForTest(null)
  read.push(await azure.ensureAzureDevOpsCredentialLoaded())
  const gitea = await import('../gitea/credential-store')
  await gitea.saveGiteaCredential({ token: key })
  gitea._setGiteaCredentialPathForTest(null)
  read.push(await gitea.ensureGiteaCredentialLoaded())
  const bitbucket = await import('../bitbucket/credential-store')
  await bitbucket.saveBitbucketCredential({
    authMode: 'api-token' as never,
    email: 'a@example.invalid',
    baseUrl: null,
    account: null,
    accessToken: null,
    apiToken: key
  })
  bitbucket._resetBitbucketCredentialCache()
  read.push(await bitbucket.loadStoredBitbucketCredential({ force: true }))
  const google = await import('../google/google-credential-store')
  await google.saveImportedGoogleClient({ clientId: word, clientSecret: key } as never)
  read.push(await google.resolveGoogleClient(), await google.listGoogleAccounts())
  read.push(await google.readGoogleDefaultAccount())
  const jira = await import('../jira/site-credential-store')
  await jira.saveToken('site-1', key)
  await jira.writeSiteFile({ version: 1, activeSiteId: null, selectedSiteId: null, sites: [] })
  read.push(await jira.readToken('site-1'), await jira.getSiteFile())
  const linear = await import('../linear/accounts/linear-token-store')
  const linearFile = await import('../linear/accounts/linear-workspace-registry')
  await linear.saveWorkspaceToken('ws-1', key)
  await linearFile.writeWorkspaceFile({
    version: 1,
    activeWorkspaceId: null,
    selectedWorkspaceId: null,
    workspaces: []
  })
  linearFile.resetCredentialCaches()
  read.push(await linear.loadToken({ workspaceId: 'ws-1' }), await linearFile.getWorkspaceFile())
  const minimax = await import('../minimax/minimax-cookie-store')
  await minimax.saveMiniMaxSessionCookie(key)
  read.push(await minimax.readMiniMaxSessionCookie())
  const minimaxKey = await import('../minimax/minimax-api-key-store')
  await minimaxKey.saveMiniMaxApiKey(key)
  read.push(await minimaxKey.readMiniMaxApiKey())
  const deepseek = await import('../deepseek/deepseek-api-key-store')
  await deepseek.saveDeepSeekApiKey(key)
  read.push(await deepseek.readSavedDeepSeekApiKey())
  const composio = await import('../composio/composio-key-store')
  await composio.saveComposioKey(key)
  read.push(await composio.readComposioKey())
  const zcode = await import('../zcode/zcode-plan-api-key-store')
  await zcode.saveZcodePlanApiKey(key)
  read.push(await zcode.readZcodePlanApiKey())
  const speech = await import('../speech/openai-api-key-store')
  await speech.saveOpenAiSpeechApiKey(key)
  read.push(await speech.readOpenAiSpeechApiKey())

  // The company: vault, model keys, IM, A2A, web search, voice.
  const { createPelagoCredentialVaultStore } =
    await import('../bots/pelago-vault/pelago-credential-vault-store')
  const vault = createPelagoCredentialVaultStore()
  await vault.upsertEntry({
    label: word,
    category: 'other',
    serviceName: word,
    secretValue: key
  } as never)
  read.push((await vault.listEntries()).entries.map(({ label }) => label))
  const fabric = await import('../model-fabric/model-fabric-key-vault')
  const fabricVault = fabric.createModelFabricKeyVault()
  await fabricVault.setKey('p1', 'k1', key)
  read.push(await fabricVault.getKey('p1', 'k1'))
  const { createModelFabricProviderStore } =
    await import('../model-fabric/model-fabric-provider-store')
  read.push(await createModelFabricProviderStore().hasAnyEnabledProvider())
  const { createImBridgeConfigStore } = await import('../im-bridge/im-bridge-config-store')
  const im = createImBridgeConfigStore()
  await im.updateVoice({ enabled: false })
  read.push(await im.readConfig())
  const { imBridgeStoreFile } = await import('../im-bridge/im-bridge-sqlite-ops')
  const { ImBridgeSqliteStore } = await import('../im-bridge/im-bridge-sqlite-store')
  ImBridgeSqliteStore.open(imBridgeStoreFile(fabric.defaultModelFabricDataDir())).dispose()
  const a2a = await import('../pelago-a2a/pelago-a2a-config-store')
  await a2a.createPelagoA2aConfigStore().write(a2a.createDefaultPelagoA2aConfig())
  read.push(await a2a.createPelagoA2aConfigStore().readIfExists())
  const { createPelagoWebSearchConfigStore } =
    await import('../pelago-direct/pelago-web-search-vault')
  const search = createPelagoWebSearchConfigStore()
  await search.saveConfig({ provider: 'exa', apiKey: key } as never)
  read.push(await search.getProviderKey('exa' as never))
  const { createCloudTtsStore } = await import('../speech/tts/cloud-tts-store')
  await createCloudTtsStore().updateConfig({ apiKey: key } as never)
  read.push(await createCloudTtsStore().getPublicStatus())

  // Employees and what they share.
  const { botsRootFolder, localBotHomeFilesystem, botHomeFolder } = await import('../bots/bot-home')
  const home = botHomeFolder({ folder: 'nora' })
  await localBotHomeFilesystem.makeDirectory(home)
  await localBotHomeFilesystem.writeText(join(home, 'SOUL.md'), word)
  read.push(await localBotHomeFilesystem.readText(join(home, 'SOUL.md')))
  const { ensureZtcSharedBotFolder } = await import('../bots/ztc-shared/ztc-shared-folder')
  await ensureZtcSharedBotFolder()
  const memory = await import('../bots/pelago-org/pelago-department-memory')
  await memory.writePelagoDepartmentMemory('dept-1', word)
  read.push(await memory.readPelagoDepartmentMemory('dept-1'))
  const index = await import('../bots/memory-index/shared-memory-derived-index')
  await index.syncSharedBrainDerivedMemoryIndex()
  index.closeSharedBrainDerivedMemoryIndexes()
  const { pelagoModelLedgerStoreFile } = await import('../bots/db-worker/pelago-model-ledger-ops')
  const { PelagoModelLedgerStore } =
    await import('../bots/pelago-model-routing/pelago-model-ledger-store')
  PelagoModelLedgerStore.open(pelagoModelLedgerStoreFile(botsRootFolder())).dispose()
  const tools = await import('../bots/bot-tools-file')
  const server = { id: 't1', name: word, command: 'node', args: ['x.js'] }
  await tools.changeBotToolServers(home, () => [server] as never)
  read.push((await tools.readBotToolServers(home)).map(({ name }) => name))
  const sealed = await import('../bots/bot-tool-credentials')
  const id = sealed.newBotToolCredentialId()
  await sealed.botToolCredentialsTransaction(home, () =>
    sealed.changeBotToolCredentials(
      home,
      new Map([[id, { url: 'https://example.invalid/mcp', headers: { Authorization: key } }]])
    )
  )
  read.push(sealed.readBotToolCredential(home, id))

  // Settings outside the app's folder.
  const keys = await import('../keybindings/keybinding-file')
  const keysPath = keys.getUserKeybindingsPath(join(userData, '..', '..', '..'))
  keys.ensureKeybindingFile(keysPath)
  read.push(keys.readKeybindingFile(keysPath, 'win32').exists)
  const theme = await import('../claude/theme-sync/claude-code-theme-ownership')
  await theme.withClaudeThemeOwnership('/x', ({ save }) =>
    save({ owner: word, previousTheme: null })
  )
  read.push(Object.fromEntries((await theme.readClaudeThemeOwnership()) ?? []))
  const { HostTerminalPolicy } = await import('../daemon/admission/host-terminal-policy')
  const policy = new HostTerminalPolicy()
  await policy.start()
  policy.dispose()
  const {
    resolveSessionCompactionDir,
    saveSessionToolClearingWatermark,
    createEmptyToolClearingWatermark
  } = await import('../pelago-direct/pelago-direct-tool-clearing-store')
  await saveSessionToolClearingWatermark(createEmptyToolClearingWatermark('s-1'))
  read.push(existsSync(resolveSessionCompactionDir('s-1')))
  const grok = await import('../grok/grok-hook-owners')
  grok.registerGrokHookOwner()
  grok.unregisterGrokHookOwnerSync()

  // The app's own folder.
  const { pelagoOrgStoreFile } = await import('../bots/pelago-org/pelago-org-ops')
  const { PelagoOrgStore } = await import('../bots/pelago-org/pelago-org-store')
  PelagoOrgStore.open(pelagoOrgStoreFile(userDataPath.getCanonicalUserDataPath())).dispose()
  const { mcpHostListFolder } = await import('../mcp-servers/mcp-host-list-folder')
  await tools.changeBotToolServers(mcpHostListFolder(), () => [server] as never)
  read.push((await tools.readBotToolServers(mcpHostListFolder())).map(({ name }) => name))
  const codex = await import('../codex/configuration/homes/codex-home-paths')
  read.push(codex.getOrcaManagedCodexHomePath(), codex.getCodexSessionBackfillStateDirPath())
  const logs = await import('../observability/logs-directory')
  read.push(logs.getLogsDirectory())
  const cli = await import('../../cli/runtime/profile/metadata')
  read.push(cli.getDefaultUserDataPath(), cli.tryReadMetadata(cli.getDefaultUserDataPath()))

  // Hooks in the configuration of every other agent, and their scripts.
  const { MANAGED_AGENT_HOOK_INSTALLERS, MANAGED_AGENT_HOOK_STATUS_READERS } =
    await import('../agent-hooks/installation/managed-agent-hook-registry')
  for (const [, install] of MANAGED_AGENT_HOOK_INSTALLERS) {
    await install({})
  }
  for (const [agent, status] of MANAGED_AGENT_HOOK_STATUS_READERS) {
    read.push([agent, status().state])
  }
  // The plugin with Claude's hooks is published in the background.
  const plugin = join(userData, 'claude-hook-plugin', 'orca-status-hooks', 'hooks', 'hooks.json')
  await vi.waitFor(() => assert(existsSync(plugin)), { timeout: 10_000 })
  return read.map((value) => JSON.stringify(value) ?? 'undefined')
}

/** Files and folders below `home`, without names that are different each time. */
export const steady = (path: string): string =>
  path
    .replaceAll('\\', '/')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<id>')
    .replace(/[0-9a-f]{16,}/gi, '<hash>')
    .replace(/(?<=[./-])\d{2,}(?=[./-]|$)/g, '<n>')

export function filesBelow(home: string): string[] {
  return readdirSync(home, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(home, join(entry.parentPath, entry.name)))
    .map(steady)
    .filter((path, at, all) => all.indexOf(path) === at)
    .sort()
}

/** What the hooks and scripts say, as one number: every other agent runs them word for word. */
export function wordingOfHooks(home: string): string {
  const textOf = (path: string) =>
    steady(
      readFileSync(path, 'utf8')
        .replaceAll(home, '<home>')
        .replaceAll(process.execPath, '<node>')
        .replaceAll(process.cwd(), '<app>')
    )
  const all = createHash('sha256')
  for (const path of filesBelow(home)) {
    const isHookFile = path.startsWith('.orca/agent-hooks/') || !/^(?:\.orca|AppData)\//.test(path)
    if (isHookFile) {
      all.update(`${path}\n${textOf(join(home, path))}\n`)
    }
  }
  return all.digest('hex').slice(0, 32)
}
