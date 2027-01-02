// Comprehensive regression & zero-false-positive suite for merged restart-check readiness, company tools,
// schedule/model checks (B2-B9), real-default-deps empty & healthy company runs, and A3 timing/resilience.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Automation } from '../../../shared/automations/automation-definition'
import type { RateLimitState } from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { Bot, BotAgent } from '../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import type { GoogleAccountView } from '../../../shared/google/google-connect-types'
import type {
  ModelFabricProvider,
  ModelFabricRouteGroup
} from '../../../shared/model-fabric/model-fabric-schemas'
import { _resetSecretStoreForTests, setSecretStore } from '../../../shared/secure-storage/secret-store'
import type { PelagoPipelineDefinition } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { getHostModelFabricProviderStore } from '../../model-fabric/model-fabric-provider-store'
import * as profilePaths from '../../orca-profiles/profile-storage-paths'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { checkPelagoSqliteDatabaseHealth } from '../../sqlite/pelago-sqlite-health-check'
import * as botHome from '../bot-home'
import { pelagoOrgStoreFile } from '../pelago-org/pelago-org-ops'
import { PelagoOrgStore } from '../pelago-org/pelago-org-store'
import { collectCompanyToolFindings } from './pelago-restart-check-company-tools'
import { restartCheckDismissedFilePath } from './pelago-restart-check-dismissals'
import { defaultCheckAgentSignIn } from './pelago-restart-check-employee-signin'
import { collectEmployeeReadinessFindings } from './pelago-restart-check-employees'
import {
  disposePelagoRestartCheck,
  getPelagoRestartCheckReport
} from './pelago-restart-check-host-api'
import { formatRestartCheckFindingHost } from './pelago-restart-check-host-copy'
import { collectScheduleAndModelReferenceFindings } from './pelago-restart-check-schedule-refs'
import {
  DEFAULT_RESTART_CHECK_DELAY_MS,
  PelagoRestartCheckService,
  RESTART_CHECK_EXTRA_CATEGORY_TIMEOUT_MS,
  RESTART_CHECK_PERIODIC_INTERVAL_MS,
  type PelagoRestartCheckDeps
} from './pelago-restart-check-service'

const NOW = Date.UTC(2026, 6, 15, 9, 0, 0)
const tempDirs: string[] = []

function makeDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-restart-readiness-'))
  tempDirs.push(dir)
  return dir
}

function installTestSecretStore(): void {
  setSecretStore({
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(plain, 'utf8'),
    decryptString: (cipher) => cipher.toString('utf8'),
    describeProtectionGap: () => null,
    describeSealing: () => ({ kind: 'os-keychain' }),
    mockKeychain: () => true
  })
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  _resetSecretStoreForTests()
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function makeLocalBot(
  id: string,
  name: string,
  agent: BotAgent = 'pelago-direct',
  extra: Partial<Bot> = {}
): Bot {
  return {
    id,
    name,
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent,
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: `chat-${id}`,
    createdAt: 1_000,
    updatedAt: 1_000,
    ...extra
  } as Bot
}

function makeProvider(
  id: string,
  label: string,
  extra: Partial<ModelFabricProvider> = {}
): ModelFabricProvider {
  return {
    id,
    label,
    protocol: 'openai-chat',
    baseUrl: 'https://api.example.com/v1',
    enabled: true,
    authHeaderMode: 'bearer',
    models: [{ id: 'gpt-4o', displayName: 'GPT-4o', enabled: true }],
    keys: [{ keyId: 'k1', label: 'Primary', maskedTail: '...1234', enabled: true, order: 0, addedAt: 1_000 }],
    createdAt: 1_000,
    updatedAt: 1_000,
    ...extra
  } as ModelFabricProvider
}

function makeBotTarget(botId: string): Automation['bot'] {
  return { botId, runsIn: 'chat', resultsTo: 'chat' }
}

function makeAuto(id: string, name: string, extra: Partial<Automation> = {}): Automation {
  return {
    id,
    name,
    prompt: 'run daily report',
    precheck: null,
    agentId: 'pelago-direct',
    bot: makeBotTarget('bot-1'),
    projectId: '',
    executionTargetType: 'local',
    executionTargetId: 'local',
    schedulerOwner: 'local_host_service',
    workspaceMode: 'existing',
    workspaceId: null,
    baseBranch: null,
    reuseSession: false,
    timezone: 'UTC',
    rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
    dtstart: NOW - 86_400_000,
    enabled: true,
    nextRunAt: NOW + 3_600_000,
    missedRunPolicy: 'run_once_within_grace',
    missedRunGraceMinutes: 60,
    createdAt: 1_000,
    updatedAt: 1_000,
    ...extra
  } as Automation
}

function makeAgentStep(
  id: string,
  title: string,
  botTarget: string,
  modelSpec?: string
): PelagoPipelineDefinition['rootNode']['steps'][number] {
  return {
    id,
    kind: 'agent_step',
    title,
    botTarget,
    promptTemplate: 'go',
    ...(modelSpec ? { modelSpec } : {})
  }
}

function makePipeline(
  pipelineId: string,
  name: string,
  steps: PelagoPipelineDefinition['rootNode']['steps'],
  extra: Partial<PelagoPipelineDefinition> = {}
): PelagoPipelineDefinition {
  return {
    pipelineId,
    name,
    description: null,
    version: 1,
    enabled: true,
    rootNode: { id: 'root', kind: 'sequence', steps },
    defaultState: {},
    maxTotalCostUsd: null,
    maxDurationMs: null,
    maxConcurrentRuns: 2,
    cooldownMs: 0,
    ownerBotId: null,
    createdAt: 1_000,
    updatedAt: 1_000,
    ...extra
  }
}

function makeServiceDeps(dir: string, overrides: Partial<PelagoRestartCheckDeps> = {}): PelagoRestartCheckDeps {
  return {
    dismissedFilePath: () => restartCheckDismissedFilePath(dir),
    botsEnabled: () => true,
    listBots: () => [],
    listDepartments: async () => [],
    listEventRules: async () => [],
    listAutomations: () => [],
    listPipelines: async () => [],
    listDelegations: async () => [],
    listPipelineRuns: async () => [],
    listPendingPipelineProposals: async () => [],
    getPipelineRun: async () => null,
    sessionExists: async () => true,
    isPipelineRunActive: () => false,
    discoverDatabases: async () => [],
    checkDatabase: async (entry) => ({
      path: entry.path,
      name: entry.name,
      category: entry.category,
      bytes: 4096,
      elapsedMs: 1,
      timedOut: false,
      skippedReason: null,
      storedUserVersion: 1,
      knownSchemaVersion: 1,
      schemaNewer: false,
      integrityErrors: [],
      foreignKeyViolations: []
    }),
    notifyChanged: vi.fn(),
    logWarn: vi.fn(),
    now: () => NOW,
    startupAt: NOW,
    ...overrides
  }
}

describe('Real-default-deps empty & healthy company checks (zero injected probe overrides)', () => {
  it('returns 0 findings and clean status on a brand-new empty company with real default host wiring', async () => {
    const dir = makeDir()
    vi.spyOn(profilePaths, 'getProfileUserDataPath').mockReturnValue(dir)
    vi.spyOn(botHome, 'botsRootFolder').mockReturnValue(join(dir, 'bots'))

    const runtime = {
      bots: { enabled: () => true, list: () => [] },
      listAutomations: () => [],
      pelagoOrg: {
        listDepartments: async () => [],
        listDelegations: async () => [],
        listPendingPipelineProposals: async () => []
      },
      ztcEvents: { engine: { listRules: async () => [] } },
      pelagoPipelines: {
        listDefinitions: async () => [],
        listRunsPage: async () => ({ runs: [], total: 0 }),
        getRun: async () => null,
        engine: { hasActiveRun: () => false }
      },
      pelagoStorage: {
        healthCheck: async () => {
          throw new Error('empty company has no sqlite files')
        }
      },
      notifyBotsChanged: vi.fn()
    } as unknown as OrcaRuntimeService

    try {
      const report = await getPelagoRestartCheckReport(runtime, { refresh: true })
      expect(report.status).toBe('clean')
      expect(report.findings).toEqual([])
      expect(report.allFindings).toEqual([])
      expect(report.uncheckedParts).toEqual([])
    } finally {
      disposePelagoRestartCheck(runtime)
    }
  })

  it('returns 0 findings on a healthy company with 3 normal active local employees and 1 normal scheduled task', async () => {
    const dir = makeDir()
    installTestSecretStore()
    vi.spyOn(profilePaths, 'getProfileUserDataPath').mockReturnValue(dir)
    vi.spyOn(botHome, 'botsRootFolder').mockReturnValue(join(dir, 'bots'))

    const providerStore = getHostModelFabricProviderStore()
    await providerStore.upsertProvider({
      id: 'openai-main',
      presetId: 'custom',
      label: 'OpenAI Main',
      protocol: 'openai-chat',
      baseUrl: 'https://api.example.com/v1',
      enabled: true,
      authHeaderMode: 'bearer',
      models: [{ id: 'gpt-4o', displayName: 'GPT-4o', enabled: true }]
    })
    const syntheticKey = ['demo', 'usable', 'provider', 'key', '20260715'].join('-')
    await providerStore.addProviderKey('openai-main', { label: 'Primary', secret: syntheticKey })

    const healthyBots = [
      makeLocalBot('b1', 'Chief', 'pelago-direct', {
        modelFabric: { providerId: 'openai-main', modelId: 'gpt-4o' }
      }),
      makeLocalBot('b2', 'Analyst', 'pelago-direct', {
        modelFabric: { providerId: 'openai-main', modelId: 'gpt-4o' }
      }),
      makeLocalBot('b3', 'Writer', 'pelago-direct', {
        modelFabric: { providerId: 'openai-main', modelId: 'gpt-4o' }
      })
    ]
    const healthyTask = makeAuto('auto-daily', 'Morning Brief', {
      agentId: 'pelago-direct',
      bot: makeBotTarget('b1'),
      launchPreferences: { model: 'openai-main/gpt-4o' }
    })

    const orgStore = PelagoOrgStore.open(pelagoOrgStoreFile(dir))
    const runtime = {
      bots: { enabled: () => true, list: () => healthyBots },
      listAutomations: () => [healthyTask],
      pelagoOrg: {
        listDepartments: async () => orgStore.listDepartments(),
        listDelegations: async () => orgStore.listDelegations({ activeOnly: true, limit: 200 }),
        listPendingPipelineProposals: async () => orgStore.listPendingPipelineProposals()
      },
      ztcEvents: { engine: { listRules: async () => [] } },
      pelagoPipelines: {
        listDefinitions: async () => [],
        listRunsPage: async () => ({ runs: [], total: 0 }),
        getRun: async () => null,
        engine: { hasActiveRun: () => false }
      },
      pelagoStorage: {
        healthCheck: async (entry: Parameters<typeof checkPelagoSqliteDatabaseHealth>[0]) =>
          checkPelagoSqliteDatabaseHealth(entry)
      },
      notifyBotsChanged: vi.fn()
    } as unknown as OrcaRuntimeService

    try {
      const report = await getPelagoRestartCheckReport(runtime, { refresh: true })
      expect(report.status).toBe('clean')
      expect(report.findings).toEqual([])
      expect(report.allFindings).toEqual([])
      expect(report.uncheckedParts).toEqual([])
    } finally {
      disposePelagoRestartCheck(runtime)
      orgStore.dispose()
    }
  })
})

describe('Zero-false-positive guards B2 through B9', () => {
  it('B2: treats a key in temporary cooldown or near-full utilization as OK, and flags only 0 enabled/usable keys', async () => {
    const cooldownProvider = makeProvider('p-cool', 'CoolProvider', {
      keys: [
        {
          keyId: 'k1',
          label: 'Busy Key',
          maskedTail: '...cool',
          enabled: true,
          order: 0,
          addedAt: 1_000,
          cooldownUntil: NOW + 600_000
        } as unknown as ModelFabricProvider['keys'][number]
      ]
    })
    const bot = makeLocalBot('b1', 'Alice', 'pelago-direct', {
      modelFabric: { providerId: 'p-cool', modelId: 'gpt-4o' }
    })

    const okRes = await collectEmployeeReadinessFindings(
      { bots: [bot], fabricSnap: { providers: [cooldownProvider], routeGroups: [], recoveredFromBackup: false }, now: NOW },
      {
        detectInstalledAgents: async () => [],
        readRateLimitState: async () => null,
        countUsableProviderKeys: async () => 1,
        readGlobalDefaultModelFabric: () => null
      },
      new AbortController().signal
    )
    expect(okRes.findings).toEqual([])

    const badRes = await collectEmployeeReadinessFindings(
      { bots: [bot], fabricSnap: { providers: [cooldownProvider], routeGroups: [], recoveredFromBackup: false }, now: NOW },
      {
        detectInstalledAgents: async () => [],
        readRateLimitState: async () => null,
        countUsableProviderKeys: async () => 0,
        readGlobalDefaultModelFabric: () => null
      },
      new AbortController().signal
    )
    expect(badRes.findings).toHaveLength(1)
    expect(badRes.findings[0]!.kind).toBe('employee_provider_no_key')
  })

  it('B3: marks models unlisted in provider catalog as unchecked (not broken) across employee, task, and workflow via shared validator', async () => {
    const provider = makeProvider('p-open', 'OpenRouter', {
      models: [
        { id: 'gpt-4o', displayName: 'GPT-4o', enabled: true },
        { id: 'legacy-off', displayName: 'Legacy Off', enabled: false }
      ]
    })
    const fabricSnap = {
      providers: [provider],
      routeGroups: [] as ModelFabricRouteGroup[],
      recoveredFromBackup: false
    }
    const botUnlisted = makeLocalBot('b-unlisted', 'UnlistedEmp', 'pelago-direct', {
      modelFabric: { providerId: 'p-open', modelId: 'custom-user-model-v2' }
    })
    const autoUnlisted = makeAuto('a-unlisted', 'Custom Model Task', {
      agentId: 'pelago-direct',
      bot: makeBotTarget('b-unlisted'),
      launchPreferences: { model: 'p-open/custom-user-model-v2' }
    })
    const pipeUnlisted = makePipeline('pipe-unlisted', 'Custom Flow', [
      makeAgentStep('s1', 'Draft', 'b-unlisted', 'p-open/custom-user-model-v2')
    ])

    const empRes = await collectEmployeeReadinessFindings(
      { bots: [botUnlisted], fabricSnap, now: NOW },
      {
        detectInstalledAgents: async () => [],
        readRateLimitState: async () => null,
        countUsableProviderKeys: async () => 1,
        readGlobalDefaultModelFabric: () => null
      },
      new AbortController().signal
    )
    expect(empRes.findings).toEqual([])
    expect(empRes.uncheckedParts).toContainEqual({ source: 'model_routing', reason: 'unverified' })

    const refRes = collectScheduleAndModelReferenceFindings({
      bots: [botUnlisted],
      departments: [],
      automations: [autoUnlisted],
      pipelines: [pipeUnlisted],
      fabricSnap,
      now: NOW
    })
    expect(refRes.findings).toEqual([])
    expect(refRes.uncheckedParts).toContainEqual({ source: 'model_routing', reason: 'unverified' })

    // Explicitly disabled model IS broken everywhere.
    const botDisabled = makeLocalBot('b-off', 'DisabledEmp', 'pelago-direct', {
      modelFabric: { providerId: 'p-open', modelId: 'legacy-off' }
    })
    const empDisabled = await collectEmployeeReadinessFindings(
      { bots: [botDisabled], fabricSnap, now: NOW },
      {
        detectInstalledAgents: async () => [],
        readRateLimitState: async () => null,
        countUsableProviderKeys: async () => 1,
        readGlobalDefaultModelFabric: () => null
      },
      new AbortController().signal
    )
    expect(empDisabled.findings.map((f) => f.kind)).toEqual(['employee_model_missing'])
  })

  it('B4: ignores external CLI model names in scheduled tasks and workflows without false Model Routing Center errors', () => {
    const cliBot = makeLocalBot('b-codex', 'Coder', 'codex')
    const fabricSnap = { providers: [], routeGroups: [], recoveredFromBackup: false }
    const cliAuto = makeAuto('a-cli', 'CLI Task', {
      agentId: 'codex',
      bot: makeBotTarget('b-codex'),
      launchPreferences: { model: 'openai/gpt-5' }
    })
    const cliPipe = makePipeline('pipe-cli', 'CLI Flow', [
      makeAgentStep('s1', 'Code', 'b-codex', 'anthropic/claude-sonnet-4-5'),
      makeAgentStep('s2', 'Review', 'b-codex', 'openai/gpt-5@high'),
      makeAgentStep('s3', 'Verify', 'b-codex', 'claude::opus')
    ])
    const res = collectScheduleAndModelReferenceFindings({
      bots: [cliBot],
      departments: [],
      automations: [cliAuto],
      pipelines: [cliPipe],
      fabricSnap,
      now: NOW
    })
    expect(res.findings).toEqual([])
  })

  it('B5: never uses substring error.includes("auth") and treats auto-refreshable tokens as OK, flagging only explicit sign-in-required kinds', async () => {
    const sig = new AbortController().signal
    const mkState = (
      patch: Partial<RateLimitState>
    ): RateLimitState => ({ ...patch } as unknown as RateLimitState)

    // Auto-refreshable failure kinds MUST return 'ok' (never signed_out).
    expect(
      await defaultCheckAgentSignIn(
        'claude',
        mkState({
          claude: {
            provider: 'claude',
            status: 'error',
            error: 'auth token refreshing',
            usageMetadata: { failureKind: 'stale-token' }
          } as RateLimitState['claude']
        }),
        sig
      )
    ).toBe('ok')

    expect(
      await defaultCheckAgentSignIn(
        'codex',
        mkState({
          codex: {
            provider: 'codex',
            status: 'error',
            error: 'delegated refresh',
            usageMetadata: { failureKind: 'delegated-refresh-required' }
          } as RateLimitState['codex']
        }),
        sig
      )
    ).toBe('ok')

    expect(
      await defaultCheckAgentSignIn(
        'claude',
        mkState({
          claude: {
            provider: 'claude',
            status: 'error',
            error: 'auth pending',
            usageMetadata: { failureKind: 'refreshable-credentials-without-token' }
          } as RateLimitState['claude']
        }),
        sig
      )
    ).toBe('ok')

    expect(
      await defaultCheckAgentSignIn(
        'codex',
        mkState({
          codex: {
            provider: 'codex',
            status: 'error',
            error: 'live session owns auth',
            usageMetadata: { failureKind: 'deferred-by-live-session' }
          } as RateLimitState['codex']
        }),
        sig
      )
    ).toBe('ok')

    // Substring "auth" in generic error with no structured failureKind MUST NOT return 'signed_out' for kimi.
    expect(
      await defaultCheckAgentSignIn(
        'kimi',
        mkState({
          kimi: {
            provider: 'kimi',
            status: 'error',
            error: 'HTTP 502 upstream auth proxy reset'
          } as RateLimitState['kimi']
        }),
        sig
      )
    ).toBe('unchecked')

    // Explicit missing-credentials MUST return 'signed_out'.
    expect(
      await defaultCheckAgentSignIn(
        'antigravity',
        mkState({
          antigravity: {
            provider: 'antigravity',
            status: 'error',
            error: 'sign in',
            usageMetadata: { failureKind: 'missing-credentials' }
          } as RateLimitState['antigravity']
        }),
        sig
      )
    ).toBe('signed_out')
  })

  it('B6: ignores Google needs-permission / api-disabled / blocked-by-admin and flags ONLY disconnected accounts (status === reconnect)', async () => {
    const nonFatalAccounts = [
      {
        accountId: 'g1',
        email: 'a@example.com',
        status: 'connected',
        services: {
          gmail: { state: 'needs-permission' },
          calendar: { state: 'api-disabled' },
          drive: { state: 'blocked-by-admin' }
        }
      }
    ] as unknown as GoogleAccountView[]

    const baseDeps = {
      listVaultEntries: async () => [],
      listHostMcpEntries: async () => [],
      readRecordedToolStates: async () => [],
      checkHostRemoteMcpProblems: async () => ({}),
      readBotTools: async () => [],
      checkBotRemoteProblems: async () => ({})
    }

    const okRes = await collectCompanyToolFindings(
      { bots: [], now: NOW },
      { ...baseDeps, listGoogleAccounts: async () => nonFatalAccounts },
      new AbortController().signal
    )
    expect(okRes.findings).toEqual([])

    const disconnectedAccounts = [
      { accountId: 'g2', email: 'b@example.com', status: 'reconnect', services: {} }
    ] as unknown as GoogleAccountView[]
    const brokenRes = await collectCompanyToolFindings(
      { bots: [], now: NOW },
      { ...baseDeps, listGoogleAccounts: async () => disconnectedAccounts },
      new AbortController().signal
    )
    expect(brokenRes.findings).toHaveLength(1)
    expect(brokenRes.findings[0]!.kind).toBe('company_tool_google_disconnected')
    expect(brokenRes.findings[0]!.actionTarget).toEqual({ kind: 'company_tools', subTab: 'providers' })

    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the check reads only these members.
    const staff = [
      { id: 'b-off', name: 'Off', hostId: 'local', google: false },
      { id: 'b-other', name: 'Other', hostId: 'local', google: true, googleAccounts: ['a@example.com'] },
      { id: 'b-user', name: 'User', hostId: 'local', google: true, googleAccounts: ['b@example.com'] }
    ] as unknown as Bot[]
    const forUser = await collectCompanyToolFindings(
      { bots: staff, now: NOW },
      { ...baseDeps, listGoogleAccounts: async () => disconnectedAccounts },
      new AbortController().signal
    )
    expect(forUser.findings[0]!.actionTarget).toEqual({ kind: 'employee_settings', botId: 'b-user', place: 'connectors' })
  })

  it('does not call a remote tool broken because it cannot be reached, as on a computer that is offline', async () => {
    const remote = { id: 'notes', extras: { title: 'Notes' }, server: { type: 'http', url: 'https://notes.example.com/mcp' } }
    const check = (kind: 'failed' | 'sign-in', problem: 'unreachable' | null = null) =>
      collectCompanyToolFindings(
        { bots: [], now: NOW },
        {
          listVaultEntries: async () => [],
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the check reads only the id and the address.
          listHostMcpEntries: async () => [remote] as never,
          readRecordedToolStates: async () => [
            { state: problem ? 'fails' : 'works', problem, checkedAt: NOW }
          ],
          checkHostRemoteMcpProblems: async () => ({ notes: { kind } }),
          listGoogleAccounts: async () => [],
          readBotTools: async () => [],
          checkBotRemoteProblems: async () => ({})
        },
        new AbortController().signal
      )
    const offline = await check('failed')
    expect(offline.findings).toEqual([])
    expect(offline.uncheckedParts).toEqual([
      { source: 'company_tools', reason: 'read_failed', items: [{ kind: 'tool', name: 'Notes', reason: 'unreachable' }] }
    ])
    expect((await check('failed', 'unreachable')).findings).toEqual([])
    expect((await check('sign-in')).findings).toHaveLength(1)
  })

  it('B7: skips one-shot and already-finished recurring automations, flagging only active uncomputable schedules', () => {
    const bot = makeLocalBot('b1', 'Alice')
    const oneShot = makeAuto('a-once', 'One-off Reminder', {
      once: { by: NOW + 3_600_000 },
      bot: makeBotTarget('b1'),
      rrule: 'INVALID_BUT_ONCE',
      nextRunAt: 0
    })
    const pastUntil = makeAuto('a-until', 'Ended Campaign', {
      bot: makeBotTarget('b1'),
      rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0;UNTIL=20250101T000000Z',
      lastRunAt: NOW - 86_400_000,
      nextRunAt: 0
    })
    const doneCount = makeAuto('a-count', '3-Day Check', {
      bot: makeBotTarget('b1'),
      rrule: 'FREQ=DAILY;COUNT=3;BYHOUR=9;BYMINUTE=0',
      lastRunAt: NOW - 86_400_000,
      nextRunAt: 0
    })
    const brokenActive = makeAuto('a-broken', 'Broken Cron', {
      bot: makeBotTarget('b1'),
      rrule: 'NOT_A_VALID_RRULE',
      nextRunAt: NOW + 1_000
    })

    const res = collectScheduleAndModelReferenceFindings({
      bots: [bot],
      departments: [],
      automations: [oneShot, pastUntil, doneCount, brokenActive],
      pipelines: [],
      fabricSnap: null,
      now: NOW
    })
    expect(res.findings).toHaveLength(1)
    expect(res.findings[0]!.kind).toBe('automation_invalid_next_run')
    expect(res.findings[0]!.subjectName).toBe('Broken Cron')
  })

  it('B8: merges multiple scheduled tasks and workflows blocked by one paused employee into 1 reminder per employee', () => {
    const pausedEmp = makeLocalBot('b-paused', 'XiaoMing', 'pelago-direct', { paused: true })
    const a1 = makeAuto('a1', 'Morning Check', { bot: makeBotTarget('b-paused') })
    const a2 = makeAuto('a2', 'Evening Check', { bot: makeBotTarget('b-paused') })
    const wf = makePipeline('wf1', 'Weekly Digest', [
      makeAgentStep('s1', 'Write', 'b-paused')
    ])

    const res = collectScheduleAndModelReferenceFindings({
      bots: [pausedEmp],
      departments: [],
      automations: [a1, a2],
      pipelines: [wf],
      fabricSnap: null,
      now: NOW
    })
    expect(res.findings).toHaveLength(1)
    expect(res.findings[0]).toMatchObject({
      kind: 'paused_employee_blocks_work',
      subjectName: 'XiaoMing',
      affectedCount: 3,
      actionTarget: { kind: 'org_employee', botId: 'b-paused' }
    })
  })

  it('B9: merges shared employee readiness root causes across multiple employees into 1 finding with 1 action button', async () => {
    const agyBots = Array.from({ length: 9 }, (_, idx) =>
      makeLocalBot(`agy-${idx + 1}`, `Agy ${idx + 1}`, 'antigravity')
    )
    const codexBots = Array.from({ length: 4 }, (_, idx) =>
      makeLocalBot(`cdx-${idx + 1}`, `Codex ${idx + 1}`, 'codex')
    )
    const res = await collectEmployeeReadinessFindings(
      { bots: [...agyBots, ...codexBots], fabricSnap: { providers: [], routeGroups: [], recoveredFromBackup: false }, now: NOW },
      {
        detectInstalledAgents: async () => ['antigravity'],
        readRateLimitState: async () => null,
        checkAgentSignIn: async () => 'signed_out',
        countUsableProviderKeys: async () => 0,
        readGlobalDefaultModelFabric: () => null
      },
      new AbortController().signal
    )

    expect(res.findings).toHaveLength(2)
    const agyFinding = res.findings.find((f) => f.kind === 'employee_not_signed_in')!
    const codexFinding = res.findings.find((f) => f.kind === 'employee_program_missing')!
    expect(agyFinding.affectedCount).toBe(9)
    expect(agyFinding.actionTarget).toEqual({ kind: 'accounts_settings' })
    expect(codexFinding.affectedCount).toBe(4)
    expect(codexFinding.actionTarget).toEqual({ kind: 'agents_settings' })

    const zhCopy = formatRestartCheckFindingHost(agyFinding, (s) => s ?? '', 'zh')
    expect(zhCopy.subject).toBe('Antigravity')
    expect(zhCopy.problem).toContain('没登录')
    expect(zhCopy.problem).toContain('影响 9 位员工')
  })
})

describe('A3 timing caps, independent timeouts, dismissal preservation & 12h periodic checks', () => {
  it('caps employee_readiness and company_tool independently at 10s without affecting other categories or clearing saved Got-it dismissals', async () => {
    vi.useFakeTimers()
    const dir = makeDir()
    const rule = {
      id: 'rule-1',
      name: 'Alert',
      enabled: true,
      eventTypes: ['bot.custom'],
      matchMode: 'all',
      maxDepth: 6,
      cooldownMs: 30_000,
      routes: [{ id: 'rt-1', name: 'wake', action: { kind: 'wake_bot', botId: 'ghost-bot', promptTemplate: 'hi' } }],
      failureCount: 0,
      circuitBroken: false,
      createdAt: 1_000,
      updatedAt: 1_000
    } as unknown as Awaited<ReturnType<PelagoRestartCheckDeps['listEventRules']>> extends readonly (infer R)[] | null ? R : never

    // First run finds broken rule -> user clicks "Got it".
    const svc1 = new PelagoRestartCheckService(
      makeServiceDeps(dir, { listEventRules: async () => [rule] })
    )
    const first = await svc1.runCheck()
    expect(first.findings).toHaveLength(1)
    await svc1.dismissFinding(first.findings[0]!.id, first.findings[0]!.fingerprint)

    // Second run: both employee_readiness & company_tool hang forever -> 10s cap records both as timeout,
    // broken_reference still works, and saved "Got it" dismissal stays intact!
    const hangForever = () => new Promise<never>(() => {})
    const svc2 = new PelagoRestartCheckService(
      makeServiceDeps(dir, {
        listEventRules: async () => [rule],
        runEmployeeReadiness: hangForever,
        runCompanyTools: hangForever,
        extraCategoryTimeoutMs: RESTART_CHECK_EXTRA_CATEGORY_TIMEOUT_MS
      })
    )
    const checkPromise = svc2.runCheck()
    await vi.advanceTimersByTimeAsync(RESTART_CHECK_EXTRA_CATEGORY_TIMEOUT_MS + 50)
    const report = await checkPromise

    expect(report.uncheckedParts).toContainEqual({ source: 'employee_readiness', reason: 'timeout' })
    expect(report.uncheckedParts).toContainEqual({ source: 'company_tools', reason: 'timeout' })
    // Previously dismissed finding remains dismissed despite incomplete check.
    expect(report.findings).toEqual([])
    expect(report.counts.dismissed).toBe(1)
    svc1.dispose()
    svc2.dispose()
  })

  it('keeps 15s startup delay, repeats full DB check every 12 hours, and skips DB checks on live recheck', async () => {
    vi.useFakeTimers()
    const dir = makeDir()
    let nowMs = NOW
    const discoverDatabases = vi.fn(async () => [])
    const listBots = vi.fn(() => [makeLocalBot('b1', 'Alice', 'pelago-direct', { org: { managerBotId: 'ghost' } })])
    const svc = new PelagoRestartCheckService(
      makeServiceDeps(dir, {
        now: () => nowMs,
        listBots,
        discoverDatabases
      })
    )

    svc.scheduleAfterWindowReady()
    expect(discoverDatabases).not.toHaveBeenCalled()

    // Fires at 15s startup delay.
    await vi.advanceTimersByTimeAsync(DEFAULT_RESTART_CHECK_DELAY_MS)
    await vi.waitFor(() => {
      expect(svc.getCachedReport().status).toBe('issues')
    })
    expect(discoverDatabases).toHaveBeenCalledTimes(1)

    // Live recheck skips database checks completely.
    nowMs += 5_000
    svc.scheduleLiveRecheckIfNeeded()
    await vi.advanceTimersByTimeAsync(1_500)
    await vi.waitFor(() => {
      expect(listBots.mock.calls.length).toBeGreaterThanOrEqual(2)
    })
    expect(discoverDatabases).toHaveBeenCalledTimes(1)

    // Repeats full check (including databases) 12 hours later.
    await vi.advanceTimersByTimeAsync(RESTART_CHECK_PERIODIC_INTERVAL_MS)
    await vi.waitFor(() => {
      expect(discoverDatabases).toHaveBeenCalledTimes(2)
    })

    // Dispose stops further periodic runs.
    svc.dispose()
    await vi.advanceTimersByTimeAsync(RESTART_CHECK_PERIODIC_INTERVAL_MS * 2)
    expect(discoverDatabases).toHaveBeenCalledTimes(2)
  })
})
