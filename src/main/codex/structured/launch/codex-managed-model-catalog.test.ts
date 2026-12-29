import { mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PELAGO_ROUTE_GROUP_PROVIDER_ID } from '../../../../shared/model-fabric/model-fabric-schemas'
import { resolveDirectContextWindowTokens } from '../../../pelago-direct/pelago-direct-context-usage'
import { buildCodexManagedModelInstructions } from './codex-managed-model-instructions'
import {
  buildCodexManagedModelCatalog,
  resolveCodexManagedModelCatalogInput,
  type CodexManagedModelStore
} from './codex-managed-model-catalog'
import {
  CODEX_MANAGED_CATALOG_SUBDIR,
  prepareVerifiedCodexManagedCatalog,
  prewarmCodexManagedCatalog,
  pruneUnusedCodexManagedCatalogs,
  resetCodexManagedCatalogCacheForTests,
  type CodexCatalogVerifier
} from './codex-managed-model-catalog-store'

function makeStore(snapshot: Awaited<ReturnType<CodexManagedModelStore['listProviders']>>): CodexManagedModelStore {
  return { listProviders: async () => snapshot }
}

describe('codex managed model catalog generation', () => {
  it('uses configured contextWindow first, falls back to Pelago Direct defaults, and maps vision support', async () => {
    const store = makeStore({
      recoveredFromBackup: false,
      providers: [
        {
          id: 'acme',
          label: 'Acme AI',
          presetId: 'custom',
          protocol: 'openai-chat',
          baseUrl: 'https://ai.example.com/v1',
          authHeaderMode: 'bearer',
          enabled: true,
          keys: [],
          models: [
            {
              id: 'acme-vision-pro',
              displayName: 'Acme Vision Pro',
              contextWindow: 160_000,
              supportsVision: true
            },
            {
              id: 'deepseek-chat',
              displayName: 'DeepSeek Text',
              supportsVision: false
            }
          ],
          failover: { cooldownMs: 60_000, maxAttempts: 3 },
          createdAt: 1,
          updatedAt: 1
        }
      ],
      routeGroups: [
        {
          id: 'team-mix',
          label: 'Team Mix Group',
          strategy: 'order',
          enabled: true,
          targets: [
            { providerId: 'acme', modelId: 'acme-vision-pro', enabled: true },
            { providerId: 'acme', modelId: 'deepseek-chat', enabled: true }
          ],
          createdAt: 1,
          updatedAt: 1
        }
      ]
    })

    const withConfigured = await resolveCodexManagedModelCatalogInput({
      providerId: 'acme',
      modelId: 'acme-vision-pro',
      store
    })
    expect(withConfigured).toEqual({
      modelId: 'acme-vision-pro',
      displayName: 'Acme Vision Pro',
      contextWindow: 160_000,
      supportsVision: true
    })
    const docVision = buildCodexManagedModelCatalog(withConfigured)
    const entryVision = docVision.models[0]
    expect(entryVision).toMatchObject({
      slug: 'acme-vision-pro',
      display_name: 'Acme Vision Pro',
      shell_type: 'default',
      visibility: 'list',
      supported_in_api: true,
      priority: 1,
      availability_nux: null,
      upgrade: null,
      default_reasoning_level: null,
      supported_reasoning_levels: [],
      supports_reasoning_summaries: false,
      default_reasoning_summary: 'auto',
      support_verbosity: false,
      default_verbosity: null,
      apply_patch_tool_type: 'freeform',
      web_search_tool_type: 'text',
      truncation_policy: { mode: 'tokens', limit: 10_000 },
      supports_parallel_tool_calls: true,
      supports_image_detail_original: false,
      context_window: 160_000,
      max_context_window: 160_000,
      auto_compact_token_limit: null,
      effective_context_window_percent: 95,
      experimental_supported_tools: [],
      input_modalities: ['text', 'image']
    })

    const fallbackCtx = await resolveDirectContextWindowTokens('acme', 'deepseek-chat', store)
    const withoutConfigured = await resolveCodexManagedModelCatalogInput({
      providerId: 'acme',
      modelId: 'deepseek-chat',
      store
    })
    expect(withoutConfigured).toEqual({
      modelId: 'deepseek-chat',
      displayName: 'DeepSeek Text',
      contextWindow: fallbackCtx,
      supportsVision: false
    })
    expect(buildCodexManagedModelCatalog(withoutConfigured).models[0].input_modalities).toEqual([
      'text'
    ])

    const groupInput = await resolveCodexManagedModelCatalogInput({
      providerId: PELAGO_ROUTE_GROUP_PROVIDER_ID,
      modelId: 'team-mix',
      store
    })
    expect(groupInput).toEqual({
      modelId: 'team-mix',
      displayName: 'Team Mix Group',
      contextWindow: Math.min(160_000, fallbackCtx),
      supportsVision: false
    })
  })

  it('writes concise English base_instructions without forbidden brand terms', () => {
    const doc = buildCodexManagedModelCatalog({
      modelId: 'group/gm',
      displayName: 'Studio Model',
      contextWindow: 128_000,
      supportsVision: true
    })
    const entry = doc.models[0]
    const text = `${entry.display_name}\n${entry.description}\n${entry.base_instructions}`
    expect(entry.base_instructions.length).toBeLessThanOrEqual(5_000)
    expect(entry.base_instructions).toContain('group/gm')
    expect(entry.base_instructions).toContain('the developer message wins')
    expect(entry.base_instructions).toContain('exec_command')
    expect(entry.base_instructions).toContain('write_stdin')
    expect(entry.base_instructions).toContain('request_user_input')
    expect(entry.base_instructions).toContain('*** Begin Patch')
    expect(entry.base_instructions).toContain('*** Add File:')
    expect(entry.base_instructions).toContain('*** Update File:')
    expect(entry.base_instructions).toContain('*** Move to:')
    expect(entry.base_instructions).toContain('*** Delete File:')
    expect(entry.base_instructions).toContain('*** End Patch')
    for (const forbidden of [/\bGPT\b/i, /\bOpenAI\b/i, /\bOrca\b/i, /\bMagpie\b/i, /\bModel Fabric\b/i]) {
      expect(text).not.toMatch(forbidden)
    }
    expect(buildCodexManagedModelInstructions({ modelId: 'm1' })).toContain('m1')
  })
})

describe('codex managed model catalog persistence, verification, fallback and cache', () => {
  let stateDir: string

  beforeEach(async () => {
    resetCodexManagedCatalogCacheForTests()
    stateDir = await mkdtemp(join(tmpdir(), 'pelago-codex-cat-'))
  })

  afterEach(async () => {
    resetCodexManagedCatalogCacheForTests()
    await rm(stateDir, { recursive: true, force: true })
  })

  it('reuses identical content files, caches by program+version+content, and re-verifies on version change', async () => {
    const verify = vi.fn<CodexCatalogVerifier>(async ({ catalogPath, modelId }) => {
      const parsed = JSON.parse(await readFile(catalogPath, 'utf8')) as { models: { slug: string }[] }
      expect(parsed.models[0]?.slug).toBe(modelId)
      return { ok: true }
    })

    const base = {
      stateDirectory: stateDir,
      command: '/usr/bin/codex',
      codexVersion: '0.180.0',
      cwd: stateDir,
      modelId: 'group/gm',
      verify
    }

    const first = await prepareVerifiedCodexManagedCatalog(base)
    const second = await prepareVerifiedCodexManagedCatalog(base)
    expect(first).toBeTruthy()
    expect(second).toBe(first)
    expect(verify).toHaveBeenCalledTimes(1)

    const afterUpgrade = await prepareVerifiedCodexManagedCatalog({ ...base, codexVersion: '0.181.0' })
    expect(afterUpgrade).toBe(first)
    expect(verify).toHaveBeenCalledTimes(2)

    const otherBinary = await prepareVerifiedCodexManagedCatalog({
      ...base,
      command: '/opt/codex/bin/codex'
    })
    expect(otherBinary).toBe(first)
    expect(verify).toHaveBeenCalledTimes(3)
  })

  it('deduplicates concurrent verifications and benefits from prewarm', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const verify = vi.fn<CodexCatalogVerifier>(async () => {
      await gate
      return { ok: true }
    })

    const params = {
      stateDirectory: stateDir,
      command: '/usr/bin/codex',
      codexVersion: '0.180.0',
      cwd: stateDir,
      modelId: 'group/gm',
      verify
    }

    const warming = prewarmCodexManagedCatalog(params)
    const concurrent = prepareVerifiedCodexManagedCatalog(params)
    release()
    await warming
    expect(await concurrent).toBeTruthy()
    expect(verify).toHaveBeenCalledTimes(1)

    const hot = await prepareVerifiedCodexManagedCatalog(params)
    expect(hot).toBeTruthy()
    expect(verify).toHaveBeenCalledTimes(1)
  })

  it('falls back to null and logs a warning on verification failure, timeout, write error, or unusable path', async () => {
    const warn = vi.fn()
    const failed = await prepareVerifiedCodexManagedCatalog({
      stateDirectory: stateDir,
      command: '/usr/bin/codex',
      codexVersion: '0.180.0',
      cwd: stateDir,
      modelId: 'group/gm',
      logger: { warn },
      verify: async () => ({ ok: false, reason: 'debug models timed out after 3000ms' })
    })
    expect(failed).toBeNull()
    expect(warn).toHaveBeenCalledTimes(1)

    const customWslFailed = await prepareVerifiedCodexManagedCatalog({
      stateDirectory: stateDir,
      command: 'wsl.exe',
      prefixArgs: ['codex'],
      codexVersion: '0.180.0',
      cwd: stateDir,
      modelId: 'group/gm',
      logger: { warn },
      verify: async () => ({ ok: false, reason: 'failed to read Windows path inside WSL' })
    })
    expect(customWslFailed).toBeNull()
    expect(warn).toHaveBeenCalledTimes(2)

    const badStateDir = await prepareVerifiedCodexManagedCatalog({
      stateDirectory: 'relative/path',
      command: '/usr/bin/codex',
      codexVersion: '0.180.0',
      cwd: stateDir,
      modelId: 'group/gm',
      logger: { warn }
    })
    expect(badStateDir).toBeNull()

    const fileAsDir = join(stateDir, 'not-a-dir')
    await writeFile(fileAsDir, 'x', 'utf8')
    const writeBlocked = await prepareVerifiedCodexManagedCatalog({
      stateDirectory: fileAsDir,
      command: '/usr/bin/codex',
      codexVersion: '0.180.0',
      cwd: stateDir,
      modelId: 'group/gm',
      logger: { warn }
    })
    expect(writeBlocked).toBeNull()
    expect(warn).toHaveBeenCalledTimes(3)
  })

  it('checks again some minutes after a failed check, and never twice after a good one', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const verify = vi.fn(async () => ({ ok: verify.mock.calls.length > 1 }))
      const prepare = () =>
        prepareVerifiedCodexManagedCatalog({
          stateDirectory: stateDir,
          command: '/usr/bin/codex',
          codexVersion: '0.180.0',
          cwd: stateDir,
          modelId: 'slow/start',
          logger: { warn: vi.fn() },
          verify
        })
      expect(await prepare()).toBeNull()
      expect(await prepare()).toBeNull()
      expect(verify).toHaveBeenCalledTimes(1)
      vi.setSystemTime(Date.now() + 6 * 60_000)
      expect(await prepare()).toBeTruthy()
      vi.setSystemTime(Date.now() + 60 * 60_000)
      expect(await prepare()).toBeTruthy()
      expect(verify).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('prunes old unused catalog files and stale tmp files while keeping active files', async () => {
    const dir = join(stateDir, CODEX_MANAGED_CATALOG_SUBDIR)
    const activePath = await prepareVerifiedCodexManagedCatalog({
      stateDirectory: stateDir,
      command: '/usr/bin/codex',
      codexVersion: '0.180.0',
      cwd: stateDir,
      modelId: 'active/model',
      verify: async () => ({ ok: true })
    })
    expect(activePath).toBeTruthy()
    const oldFile = join(dir, 'catalog-000000000000000000000000.json')
    const staleTmp = join(dir, 'catalog-stale.json.123.tmp')
    await writeFile(oldFile, '{}', 'utf8')
    await writeFile(staleTmp, '{}', 'utf8')
    const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000)
    await utimes(oldFile, tenDaysAgo, tenDaysAgo)
    await utimes(staleTmp, tenDaysAgo, tenDaysAgo)

    const removed = await pruneUnusedCodexManagedCatalogs(stateDir)
    expect(removed).toBe(2)
    const remaining = await readdir(dir)
    expect(remaining).toHaveLength(1)
    expect(join(dir, remaining[0]!)).toBe(activePath)
  })
})
