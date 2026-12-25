// Core parity tests for Pelago Direct: Skills allowlist, Non-image attachments, Model Policy & /help.
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentJournalItemBody } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import {
  PELAGO_ROUTE_GROUP_PROVIDER_ID,
  type ModelFabricProvider,
  type ModelFabricRouteGroup
} from '../../shared/model-fabric/model-fabric-schemas'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import { PelagoModelLedgerStore } from '../bots/pelago-model-routing/pelago-model-ledger-store'
import * as ledgerModule from '../bots/pelago-model-routing/pelago-model-ledger-store'
import type { ModelFabricStreamEvent } from '../model-fabric/model-fabric-stream-ir-types'
import { collectPelagoDirectSessionAttachmentFiles } from './pelago-direct-attachment-files'
import { PELAGO_DIRECT_HELP_TEXT } from './pelago-direct-local-commands'
import { enforcePelagoDirectModelPolicy } from './pelago-direct-model-policy'
import { PathSandboxError, resolveSandboxedReadPath } from './pelago-direct-path-sandbox'
import { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import { PelagoDirectSession } from './pelago-direct-session-state'
import {
  buildDirectBudgetCheck,
  prepareDirectSessionLaunchContext
} from './pelago-direct-session-turn-helpers'
import {
  classifyDirectToolPolicy,
  normalizeDirectPermissionMode
} from './pelago-direct-tool-policy'
import { executeDirectSandboxedTool } from './pelago-direct-tool-runner'
import { runPelagoDirectTurnLoop } from './pelago-direct-turn-loop'

const tempDirs: string[] = []

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeProvider(
  id: string,
  models: { id: string; tier?: 'economy' | 'balanced' | 'frontier' }[]
): ModelFabricProvider {
  return {
    id,
    label: id.toUpperCase(),
    presetId: 'openai',
    protocol: 'openai-chat',
    enabled: true,
    baseUrl: 'https://api.example.com/v1',
    authHeaderMode: 'bearer',
    keys: [
      {
        keyId: 'k1',
        label: 'Primary',
        maskedTail: '...1234',
        enabled: true,
        order: 0,
        addedAt: 0
      }
    ],
    models: models.map((m) => ({ id: m.id, enabled: true, ...(m.tier ? { tier: m.tier } : {}) })),
    failover: { cooldownMs: 60_000, maxAttempts: 3 },
    createdAt: 0,
    updatedAt: 0
  }
}

afterEach(async () => {
  vi.restoreAllMocks()
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true }).catch(() => undefined)
  }
})

describe('Pelago Direct P0-1: Skills discovery & strict read-only allowlist', () => {
  it('advertises bot own, shared company, and linked project skills; allows read_file only and blocks writes/escapes/.env', async () => {
    const root = await makeTempDir('pd-skills-')
    const botsRoot = join(root, 'bots')
    const botHome = join(botsRoot, 'bot-alpha')
    const ownSkillDir = join(botHome, 'skills', 'own-triage')
    const sharedSkillDir = join(botsRoot, '_shared', 'skills', 'company-handbook')
    const linkedRepo = join(root, 'external-repo')
    const linkedSkillDir = join(linkedRepo, '.claude', 'skills', 'deploy-check')
    const outsideSecrets = join(root, 'host-secrets')

    await Promise.all([
      mkdir(ownSkillDir, { recursive: true }),
      mkdir(sharedSkillDir, { recursive: true }),
      mkdir(linkedSkillDir, { recursive: true }),
      mkdir(outsideSecrets, { recursive: true })
    ])

    const ownSkillFile = join(ownSkillDir, 'SKILL.md')
    const sharedSkillFile = join(sharedSkillDir, 'SKILL.md')
    const linkedSkillFile = join(linkedSkillDir, 'SKILL.md')
    const repoSecretFile = join(linkedRepo, 'secret.txt')
    const sharedEnvFile = join(sharedSkillDir, '.env')
    const outsideKeyFile = join(outsideSecrets, 'id_rsa.txt')

    await Promise.all([
      writeFile(
        ownSkillFile,
        '---\nname: own-triage\ndescription: Bot private triage guide\n---\n# Own Triage\nStep 1: inspect logs.\n',
        'utf8'
      ),
      writeFile(
        sharedSkillFile,
        '---\nname: company-handbook\ndescription: Shared org standards\n---\n# Handbook\nAlways cite sources.\n',
        'utf8'
      ),
      writeFile(
        linkedSkillFile,
        '---\nname: deploy-check\ndescription: Release verification checklist\n---\n# Deploy Check\nVerify tests.\n',
        'utf8'
      ),
      writeFile(repoSecretFile, 'PRIVATE_REPO_FILE', 'utf8'),
      writeFile(sharedEnvFile, 'SECRET_TOKEN=must-not-read', 'utf8'),
      writeFile(outsideKeyFile, 'HOST_SECRET_OUTSIDE', 'utf8')
    ])

    const escapeLink = join(sharedSkillDir, 'escape-link')
    let symlinkCreated = false
    try {
      await symlink(outsideSecrets, escapeLink, process.platform === 'win32' ? 'junction' : 'dir')
      symlinkCreated = true
    } catch {
      symlinkCreated = false
    }

    let receivedSkillsPrompt: string | null = null
    const ctx = await prepareDirectSessionLaunchContext({
      sessionId: 'sess-skills-1',
      record: { sessionId: 'sess-skills-1', provider: 'pelago-direct' } as AgentSessionRecord,
      launchDirectory: botHome,
      spawnToken: 'spawn-1',
      initialBot: { id: 'bot-alpha', paused: false, inheritSharedSkills: true },
      actsForOwner: true,
      botsRoot,
      sources: {
        store: {} as never,
        resolveWorkspacePath: async () => botHome,
        resolveBaseEnvironment: async () => ({}),
        resolveAgentEnvironment: async () => ({}),
        resolveLinkedSkills: async () => ({
          root: null,
          projects: [
            {
              name: 'ExternalRepo',
              repoPath: linkedRepo,
              skills: [
                {
                  name: 'deploy-check',
                  description: 'Release verification checklist',
                  skillFile: linkedSkillFile
                }
              ]
            }
          ]
        }),
        resolveInstructions: async (_rec, _dir, skillsPrompt) => {
          receivedSkillsPrompt = skillsPrompt
          return skillsPrompt
        }
      }
    })

    // Prompt advertises all 3 skill sources with name, description, and canonical path.
    expect(receivedSkillsPrompt).toContain('own-triage')
    expect(receivedSkillsPrompt).toContain('Bot private triage guide')
    expect(receivedSkillsPrompt).toContain('company-handbook')
    expect(receivedSkillsPrompt).toContain('Shared org standards')
    expect(receivedSkillsPrompt).toContain('deploy-check')
    expect(receivedSkillsPrompt).toContain('Release verification checklist')

    const toolCtx = {
      launchDirectory: botHome,
      sessionId: 'sess-skills-1',
      readonlyAllowedDirs: ctx.readonlyAllowedDirs
    }

    // read_file succeeds on all 3 skill sources.
    for (const [skillPath, expectedText] of [
      [ownSkillFile, 'Step 1: inspect logs.'],
      [sharedSkillFile, 'Always cite sources.'],
      [linkedSkillFile, 'Verify tests.']
    ] as const) {
      const readRes = await executeDirectSandboxedTool('read_file', { path: skillPath }, toolCtx)
      expect(readRes.isError).toBe(false)
      expect(readRes.text).toContain(expectedText)
    }

    // write_file / edit_file / delete_file on external skill directories MUST still fail with PathSandboxError.
    for (const target of [sharedSkillFile, linkedSkillFile]) {
      const writeRes = await executeDirectSandboxedTool(
        'write_file',
        { path: target, content: 'pwned' },
        toolCtx
      )
      expect(writeRes.isError).toBe(true)
      expect(writeRes.text).toMatch(/escapes workspace/i)
    }

    // Entire external repo outside the verified skill directory stays unreadable.
    await expect(
      resolveSandboxedReadPath(botHome, repoSecretFile, {
        readonlyAllowedDirs: ctx.readonlyAllowedDirs
      })
    ).rejects.toThrow(PathSandboxError)

    // Sensitive .env files inside external skill dirs are blocked.
    await expect(
      resolveSandboxedReadPath(botHome, sharedEnvFile, {
        readonlyAllowedDirs: ctx.readonlyAllowedDirs
      })
    ).rejects.toThrow(PathSandboxError)

    // Symlink escape inside an allowed skill directory is blocked.
    if (symlinkCreated) {
      await expect(
        resolveSandboxedReadPath(botHome, join(escapeLink, 'id_rsa.txt'), {
          readonlyAllowedDirs: ctx.readonlyAllowedDirs
        })
      ).rejects.toThrow(PathSandboxError)
    }

    // Bot opting out of shared skills does NOT receive shared skills prompt or read allowlist.
    const optedOut = await prepareDirectSessionLaunchContext({
      sessionId: 'sess-skills-2',
      record: { sessionId: 'sess-skills-2', provider: 'pelago-direct' } as AgentSessionRecord,
      launchDirectory: botHome,
      spawnToken: 'spawn-2',
      initialBot: { id: 'bot-alpha', paused: false, inheritSharedSkills: false },
      actsForOwner: true,
      botsRoot,
      sources: {
        store: {} as never,
        resolveWorkspacePath: async () => botHome,
        resolveBaseEnvironment: async () => ({}),
        resolveAgentEnvironment: async () => ({}),
        resolveInstructions: async (_rec, _dir, skillsPrompt) => skillsPrompt
      }
    })
    expect(optedOut.standingInstructions).toContain('own-triage')
    expect(optedOut.standingInstructions).not.toContain('company-handbook')
    await expect(
      resolveSandboxedReadPath(botHome, sharedSkillFile, {
        readonlyAllowedDirs: optedOut.readonlyAllowedDirs
      })
    ).rejects.toThrow(PathSandboxError)
  })
})

describe('Pelago Direct P0-2: Non-image attachment reading & strict file-level allowlist', () => {
  it('reads session-attached text/csv/json files via read_file while blocking writes, sibling uploads, and symlink escapes', async () => {
    const root = await makeTempDir('pd-attach-files-')
    const workspace = join(root, 'ws')
    const attachRoot = join(root, 'agent-session-attachments')
    const uploadA = join(attachRoot, 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee')
    const uploadOther = join(attachRoot, '11111111-2222-4333-8444-555555555555')
    const outside = join(root, 'outside')
    await Promise.all([
      mkdir(workspace, { recursive: true }),
      mkdir(uploadA, { recursive: true }),
      mkdir(uploadOther, { recursive: true }),
      mkdir(outside, { recursive: true })
    ])

    const attachedCsv = join(uploadA, 'metrics.csv')
    const siblingSecret = join(uploadOther, 'other-session.txt')
    const outsideSecret = join(outside, 'host.txt')
    await Promise.all([
      writeFile(attachedCsv, 'quarter,revenue\nQ1,4200\n', 'utf8'),
      writeFile(siblingSecret, 'OTHER_SESSION_DATA', 'utf8'),
      writeFile(outsideSecret, 'OUTSIDE_HOST_DATA', 'utf8')
    ])

    const symPath = join(uploadA, 'escape.txt')
    let symMade = false
    try {
      await symlink(outsideSecret, symPath)
      symMade = true
    } catch {
      symMade = false
    }

    const allowedFiles = await collectPelagoDirectSessionAttachmentFiles({
      attachmentStoreRoot: attachRoot,
      actsForOwner: true,
      isUploadClaimed: (uploadId) => uploadId === 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      blocks: [
        {
          type: 'text',
          text: `Please inspect @${attachedCsv}${symMade ? ` and @${symPath}` : ''}`
        }
      ]
    })

    expect(allowedFiles).toHaveLength(1)
    const toolCtx = {
      launchDirectory: workspace,
      sessionId: 'sess-att-1',
      readonlyAllowedFiles: allowedFiles
    }

    const readOk = await executeDirectSandboxedTool('read_file', { path: attachedCsv }, toolCtx)
    expect(readOk.isError).toBe(false)
    expect(readOk.text).toContain('Q1,4200')

    // Writing to the attached file is strictly forbidden.
    const writeErr = await executeDirectSandboxedTool(
      'write_file',
      { path: attachedCsv, content: 'overwrite' },
      toolCtx
    )
    expect(writeErr.isError).toBe(true)

    // Unattached sibling uploads and symlinks inside attachment store stay blocked.
    await expect(
      resolveSandboxedReadPath(workspace, siblingSecret, { readonlyAllowedFiles: allowedFiles })
    ).rejects.toThrow(PathSandboxError)
    if (symMade) {
      await expect(
        resolveSandboxedReadPath(workspace, symPath, { readonlyAllowedFiles: allowedFiles })
      ).rejects.toThrow(PathSandboxError)
    }
  })
})

describe('Pelago Direct P0-3: Model Policy enforcement & Department soft budget warnings', () => {
  it('downgrades disallowed frontier selection to highest permitted tier with notice, and fails closed when none match', async () => {
    const providerWithBalanced = makeProvider('anthropic', [
      { id: 'claude-opus-4-6', tier: 'frontier' },
      { id: 'claude-sonnet-4-5', tier: 'balanced' },
      { id: 'claude-haiku-4-5', tier: 'economy' }
    ])
    const providerFrontierOnly = makeProvider('openai', [{ id: 'gpt-5.4-pro', tier: 'frontier' }])
    const routeGroups: ModelFabricRouteGroup[] = [
      {
        id: 'mixed-pool',
        label: 'Mixed Pool',
        enabled: true,
        strategy: 'smart',
        targets: [
          { providerId: 'anthropic', modelId: 'claude-opus-4-6', enabled: true },
          { providerId: 'anthropic', modelId: 'claude-sonnet-4-5', enabled: true }
        ],
        createdAt: 0,
        updatedAt: 0
      }
    ]

    // Unconstrained (all tiers or undefined) passes through untouched.
    const unconstrained = await enforcePelagoDirectModelPolicy({
      selection: { providerId: 'anthropic', modelId: 'claude-opus-4-6' },
      allowedTiers: ['economy', 'balanced', 'frontier'],
      providerStore: { listProviders: async () => ({ providers: [providerWithBalanced], routeGroups }) },
      overrides: []
    })
    expect(unconstrained).toEqual({
      ok: true,
      selection: { providerId: 'anthropic', modelId: 'claude-opus-4-6' },
      downgraded: false
    })

    // Downgrades frontier -> balanced (highest permitted tier) inside runPelagoDirectTurnLoop and emits notice.
    const seenSelections: { providerId: string; modelId: string }[] = []
    const items: AgentJournalItemBody[] = []
    const root = await makeTempDir('pd-policy-loop-')
    const loopRes = await runPelagoDirectTurnLoop({
      sessionId: 'sess-pol-1',
      agent: 'pelago-direct',
      launchDirectory: root,
      turnScope: { kind: 'turn', turnItemId: 't-pol-1' },
      selection: { providerId: 'anthropic', modelId: 'claude-opus-4-6' },
      allowedTiers: ['economy', 'balanced'],
      systemPrompts: ['Be helpful.'],
      history: [],
      userParts: [{ kind: 'text', text: 'Hello' }],
      permissionMode: 'ask',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: new PelagoDirectPromptRegistry(),
      sink: {
        appendItem: (_id, body) => items.push(body),
        publish: () => ({ accepted: true }),
        bindLiveText: () => () => undefined,
        publishLiveText: () => ({ accepted: true })
      },
      signal: new AbortController().signal,
      modelFabricService: {
        store: {
          listProviders: async () => ({ providers: [providerWithBalanced], routeGroups })
        } as never,
        streamIr: async (meta) => {
          seenSelections.push(meta.selection)
          const events: ModelFabricStreamEvent[] = [
            { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: 'Downgraded ok' }
          ]
          return {
            providerId: meta.selection.providerId,
            modelId: meta.selection.modelId,
            protocol: 'openai-chat' as const,
            events: (async function* () {
              for (const ev of events) {
                yield ev
              }
            })(),
            getUsage: () => ({
              inputTokens: 10,
              outputTokens: 5,
              cacheReadTokens: 0,
              cacheCreationTokens: 0
            })
          }
        }
      }
    })
    expect(loopRes.outcome).toBe('completed')
    expect(seenSelections).toEqual([{ providerId: 'anthropic', modelId: 'claude-sonnet-4-5' }])
    expect(
      items.some(
        (b) => b.kind === 'status' && b.tone === 'notice' && /downgraded by organization policy/i.test(b.text)
      )
    ).toBe(true)

    // Route group containing a frontier target downgrades to compliant target in group.
    const groupDowngrade = await enforcePelagoDirectModelPolicy({
      selection: { providerId: PELAGO_ROUTE_GROUP_PROVIDER_ID, modelId: 'mixed-pool' },
      allowedTiers: ['economy', 'balanced'],
      providerStore: { listProviders: async () => ({ providers: [providerWithBalanced], routeGroups }) },
      overrides: []
    })
    expect(groupDowngrade.ok).toBe(true)
    if (groupDowngrade.ok) {
      expect(groupDowngrade.downgraded).toBe(true)
      expect(groupDowngrade.selection).toEqual({
        providerId: 'anthropic',
        modelId: 'claude-sonnet-4-5'
      })
    }

    // Fail-closed when NO runnable model satisfies allowedTiers.
    const blocked = await runPelagoDirectTurnLoop({
      sessionId: 'sess-pol-2',
      agent: 'pelago-direct',
      launchDirectory: root,
      turnScope: { kind: 'turn', turnItemId: 't-pol-2' },
      selection: { providerId: 'openai', modelId: 'gpt-5.4-pro' },
      allowedTiers: ['economy'],
      systemPrompts: [],
      history: [],
      userParts: [{ kind: 'text', text: 'Hi' }],
      permissionMode: 'ask',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: new PelagoDirectPromptRegistry(),
      sink: {
        appendItem: vi.fn(),
        publish: () => ({ accepted: true }),
        bindLiveText: () => () => undefined,
        publishLiveText: () => ({ accepted: true })
      },
      signal: new AbortController().signal,
      modelFabricService: {
        store: {
          listProviders: async () => ({ providers: [providerFrontierOnly], routeGroups: [] })
        } as never,
        streamIr: async () => {
          throw new Error('streamIr must NOT be called when policy fails closed')
        }
      }
    })
    expect(blocked.outcome).toBe('failed')
    expect(blocked.iterations).toBe(0)
    expect(blocked.errorMessage).toMatch(/blocked by organization model policy/i)
  })

  it('fires department-level soft budget warnings in buildDirectBudgetCheck when departments & allBots are provided', async () => {
    const ledger = PelagoModelLedgerStore.open(':memory:')
    try {
      vi.spyOn(ledgerModule, 'getHostModelLedgerRemote').mockReturnValue({
        readAllSpendTotalsSnapshot: async (now?: number) => ledger.readAllSpendTotalsSnapshot(now),
        readBotSpendTotals: async (botId: string, now?: number) =>
          ledger.readBotSpendTotals(botId, now),
        readDepartmentSpendTotals: async (
          deptIds: string | readonly string[],
          now?: number,
          memberBotIds?: readonly string[]
        ) => ledger.readDepartmentSpendTotals(deptIds, now, memberBotIds),
        readCompanySpendTotals: async (now?: number) => ledger.readCompanySpendTotals(now)
      } as never)
      const now = Date.now()
      ledger.recordUsageEvent({
        id: 'evt-dept-1',
        sessionId: 'sess-peer-1',
        agent: 'pelago-direct',
        model: 'claude-sonnet-4-5',
        tier: 'balanced',
        billingKind: 'api',
        quotaWeight: 1,
        inputTokens: 1000,
        outputTokens: 500,
        cacheReadTokens: 0,
        cacheCreationTokens: 0,
        botId: 'bot-peer',
        deptId: 'dept-eng',
        costUsd: 6,
        costBasis: 'measured',
        routingSource: 'pelago-direct',
        createdAt: now
      })

      const bot = {
        id: 'bot-dev',
        name: 'Dev Bot',
        hostId: LOCAL_EXECUTION_HOST_ID,
        folder: 'bot-dev',
        folderWorkspaceId: 'fw-dev',
        agent: 'pelago-direct',
        avatar: null,
        paused: false,
        notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
        members: [],
        slack: null,
        linear: null,
        github: null,
        chatSessionId: null,
        org: { role: 'member', departmentId: 'dept-eng' },
        createdAt: 1,
        updatedAt: 1
      } as Bot
      const peerBot = { ...bot, id: 'bot-peer', name: 'Peer Bot' } as Bot
      const departments: PelagoDepartmentRecord[] = [
        {
          deptId: 'dept-eng',
          name: 'Engineering',
          kind: 'department',
          kindLabel: null,
          parentDeptId: null,
          headBotId: null,
          linkedGroupId: null,
          autoSyncChannel: true,
          charter: null,
          accentToken: 'primary',
          sortOrder: 0,
          modelPolicy: { budget: { dailySoftUsd: 5, dailyHardUsd: 20 } },
          createdAt: 1,
          updatedAt: 1
        }
      ]

      const warnings: string[] = []
      const check = buildDirectBudgetCheck(bot, undefined, null, (msg) => warnings.push(msg), {
        departments,
        allBots: [bot, peerBot]
      })
      expect(check).toBeDefined()
      expect(await check!()).toBeNull()
      expect(warnings).toHaveLength(1)
      expect(warnings[0]).toContain('[Dept: Engineering]')
    } finally {
      ledger.close()
    }
  })
})

describe('Pelago Direct P1: Local /help command (zero token burn)', () => {
  it('handles /help locally with assistant message and completed turn without requiring a model', async () => {
    const items: AgentJournalItemBody[] = []
    const session = new PelagoDirectSession({
      sessionId: 'sess-help-1',
      fence: 1,
      spawnToken: 'spawn-help',
      generation: 'gen-help',
      launchDirectory: process.cwd(),
      sink: {
        appendItem: (_id, body) => {
          items.push(body)
        },
        publish: vi.fn(() => ({ accepted: true })),
        bindLiveText: () => () => undefined,
        publishLiveText: () => ({ accepted: true })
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
      sessionId: 'sess-help-1',
      fence: 1,
      clientMessageId: 'msg-help-1',
      body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: '  /help  ' }] }
    })

    expect(outcome.state).toBe('accepted')
    expect(session.activeTurn).toBeNull()
    const assistantMsg = items.find((b) => b.kind === 'message' && b.role === 'assistant')
    expect(assistantMsg?.kind === 'message' ? assistantMsg.blocks[0] : null).toEqual({
      type: 'text',
      text: PELAGO_DIRECT_HELP_TEXT
    })
    expect(
      items.some((b) => b.kind === 'turn' && b.state === 'completed' && b.outcome === 'success')
    ).toBe(true)
  })

  it('maps permissionMode "auto" to accept-edits without auto-approving delete_file or run_shell', () => {
    const autoMode = normalizeDirectPermissionMode('auto')
    expect(autoMode).toBe('accept-edits')
    const baseCtx = {
      permissionMode: autoMode,
      interactionMode: 'default' as const,
      readOnlyMode: null,
      alwaysAllowed: new Set<string>()
    }
    expect(classifyDirectToolPolicy('read_file', { path: 'a.ts' }, baseCtx).decision).toBe('allow')
    expect(classifyDirectToolPolicy('edit_file', { path: 'a.ts' }, baseCtx).decision).toBe('allow')
    expect(classifyDirectToolPolicy('write_file', { path: 'a.ts' }, baseCtx).decision).toBe('allow')
    expect(classifyDirectToolPolicy('delete_file', { path: 'a.ts' }, baseCtx).decision).toBe('ask')
    expect(classifyDirectToolPolicy('run_shell', { command: 'rm -rf .' }, baseCtx).decision).toBe(
      'ask'
    )
  })
})
