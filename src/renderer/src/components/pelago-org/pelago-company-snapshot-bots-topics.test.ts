import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  PELAGO_SNAPSHOT_SCHEMA_VERSION,
  PelagoCompanySnapshotSchema,
  redactPelagoCompanySnapshot,
  scanPelagoSnapshotSecrets
} from '../../../../shared/ztc-bots/pelago-company-snapshot-schema'
import {
  exportSnapshotTopicsAndBots,
  importSnapshotTopicsAndBots
} from './pelago-company-snapshot-bots-topics'
import {
  exportSnapshotGroupMetaFromHost,
  importSnapshotGroupMetaToHost
} from './pelago-company-snapshot-group-meta'
import { exportSnapshotPipelinesFromHost } from './pelago-company-snapshot-pipelines'

const callRuntimeRpcMock = vi.fn()
const readBotHomeFileMock = vi.fn()
const readRuntimeFileContentMock = vi.fn()
const readZtcSharedTopicMock = vi.fn()
const selectFolderWorkspaceMock = vi.fn()

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (...args: unknown[]) => callRuntimeRpcMock(...args)
}))
vi.mock('@/components/settings/bots/bot-home-files', () => ({
  readBotHomeFile: (...args: unknown[]) => readBotHomeFileMock(...args)
}))
vi.mock('@/runtime/files/reads/runtime-file-read-client', () => ({
  readRuntimeFileContent: (...args: unknown[]) => readRuntimeFileContentMock(...args)
}))
vi.mock('@/components/settings/bots/ztc-shared/ztc-shared-bot-client', () => ({
  readZtcSharedTopic: (...args: unknown[]) => readZtcSharedTopicMock(...args),
  saveZtcSharedTopic: vi.fn()
}))
vi.mock('@/store', () => ({
  useAppStore: { getState: () => ({}) }
}))
vi.mock('@/store/folder-workspaces/folder-workspace-record-index', () => ({
  selectFolderWorkspaceOnHost: (...args: unknown[]) => selectFolderWorkspaceMock(...args)
}))

beforeEach(() => {
  callRuntimeRpcMock.mockReset()
  readBotHomeFileMock.mockReset()
  readRuntimeFileContentMock.mockReset()
  readZtcSharedTopicMock.mockReset()
  selectFolderWorkspaceMock.mockReset()
})

describe('exportSnapshotTopicsAndBots per-bot SOUL.md export', () => {
  it('exports custom bot SOUL.md capped at 50k chars, skips empty/missing souls, and integrates with secret redaction', async () => {
    const oversizedSoul = `# Analyst\n${'a'.repeat(55_000)}`
    const syntheticOpenAiKey = ['sk', 'proj', 'abcdefghijklmnopqrstuvwxyz1234567890'].join('-')
    const secretSoul = `# Ops\nNever share ${syntheticOpenAiKey}`
    callRuntimeRpcMock.mockResolvedValue({
      bots: [
        {
          id: 'b1',
          name: 'Analyst',
          agent: 'pelago-direct',
          folderWorkspaceId: 'fw-1',
          org: { role: 'chief', title: 'Chief Analyst', departmentId: null, managerBotId: null }
        },
        {
          id: 'b2',
          name: 'Ops',
          agent: 'claude',
          folderWorkspaceId: 'fw-2',
          org: { role: 'member', title: 'Ops', departmentId: null, managerBotId: 'b1' }
        },
        {
          id: 'b3',
          name: 'Blank',
          agent: 'codex',
          folderWorkspaceId: 'fw-3'
        }
      ]
    })
    selectFolderWorkspaceMock.mockImplementation((_state, fwId: string) => ({
      folderPath: `/bots/${fwId}`
    }))
    readBotHomeFileMock.mockImplementation(async (home: { folderPath: string }) => {
      if (home.folderPath === '/bots/fw-1') {
        return oversizedSoul
      }
      if (home.folderPath === '/bots/fw-2') {
        return secretSoul
      }
      return '   \n  '
    })

    const exported = await exportSnapshotTopicsAndBots({ kind: 'local' }, [])
    expect(exported.bots).toHaveLength(3)
    expect(exported.bots?.[0]?.soul?.length).toBe(50_000)
    expect(exported.bots?.[1]?.soul).toBe(secretSoul)
    expect(exported.bots?.[1]?.managerName).toBe('Analyst')
    expect(exported.bots?.[2]?.soul).toBeUndefined()

    const parsed = PelagoCompanySnapshotSchema.parse({
      schemaVersion: PELAGO_SNAPSHOT_SCHEMA_VERSION,
      exportedAt: 1,
      governancePolicy: 'balanced',
      defaultDelegationTimeoutMinutes: 30,
      chiefGroupTriage: false,
      departments: [],
      sharedSoul: '',
      sharedMemory: '',
      sharedDefaults: {},
      eventRules: [],
      bots: exported.bots
    })
    const findings = scanPelagoSnapshotSecrets(parsed)
    expect(findings.length).toBeGreaterThan(0)
    const redacted = redactPelagoCompanySnapshot(parsed)
    expect(redacted.bots?.[1]?.soul).not.toContain(syntheticOpenAiKey)
  })

  it('exports remote-host bot SOUL.md without local folderWorkspace cache, skips binary, and redacts xapp/Basic/JWT/env secrets', async () => {
    callRuntimeRpcMock.mockResolvedValue({
      bots: [
        { id: 'r1', name: 'RemoteChief', agent: 'claude', folderWorkspaceId: 'rfw-1' },
        { id: 'r2', name: 'BinaryBot', agent: 'codex', folderWorkspaceId: 'rfw-2' }
      ]
    })
    selectFolderWorkspaceMock.mockReturnValue(undefined)
    readRuntimeFileContentMock.mockImplementation(async (args: { worktreeId: string }) => {
      if (args.worktreeId === 'folder:rfw-1') {
        return {
          isBinary: false,
          content:
            'Slack xapp-1-A0123456789-9999999999-abcdef0123456789\nAuthorization: Basic dXNlcjpzZWNyZXRwYXNz\nMY_SERVICE_API_KEY=supersecretvalue123\neyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc123def456ghi789'
        }
      }
      return { isBinary: true, content: '\u0000binary' }
    })

    const exported = await exportSnapshotTopicsAndBots(
      { kind: 'environment', environmentId: 'env-prod' },
      []
    )
    expect(exported.bots?.[0]?.soul).toContain('xapp-1-')
    expect(exported.bots?.[1]?.soul).toBeUndefined()

    const parsed = PelagoCompanySnapshotSchema.parse({
      schemaVersion: PELAGO_SNAPSHOT_SCHEMA_VERSION,
      exportedAt: 1,
      governancePolicy: 'balanced',
      defaultDelegationTimeoutMinutes: 30,
      chiefGroupTriage: false,
      departments: [],
      sharedSoul: '',
      sharedMemory: '',
      sharedDefaults: {},
      eventRules: [],
      bots: exported.bots
    })
    const redacted = redactPelagoCompanySnapshot(parsed)
    const soul = redacted.bots?.[0]?.soul ?? ''
    expect(soul).not.toContain('xapp-1-')
    expect(soul).not.toContain('dXNlcjpzZWNyZXRwYXNz')
    expect(soul).not.toContain('supersecretvalue123')
    expect(soul).not.toContain('eyJhbGciOiJIUzI1NiJ9')
  })

  it('exports pipeline ownerBotId, resets default bot fields in replace mode, and migrates bot MEMORY.md & groupMeta zero-secret (P1-27)', async () => {
    // 1. Pipeline exporter preserves ownerBotId
    callRuntimeRpcMock.mockImplementation(async (_target: unknown, method: string) => {
      if (method === 'pelago.pipelines.list') {
        return {
          pipelines: [
            {
              pipelineId: 'pipe-daily',
              name: 'Daily Brief',
              ownerBotId: 'bot-chief-1',
              enabled: true,
              rootNode: {
                id: 'root',
                kind: 'sequence',
                steps: [
                  {
                    id: 's1',
                    kind: 'agent_step',
                    title: 'Summarize',
                    botTarget: 'bot-chief-1',
                    promptTemplate: 'Summarize'
                  }
                ]
              }
            }
          ]
        }
      }
      if (method === 'bots.list') {
        return {
          bots: [
            {
              id: 'live-b1',
              name: 'Analyst',
              agent: 'pelago-direct',
              folderWorkspaceId: 'fw-live-1',
              inheritSharedSoul: false,
              inheritSharedMemory: false,
              inheritSharedSkills: false,
              permissionMode: 'full-access',
              modelPolicy: { routingMode: 'fixed', maxTier: 'economy' },
              modelFabric: { providerId: 'prov-old', modelId: 'old-m' }
            }
          ]
        }
      }
      if (method === 'bots.groups.list') {
        return { groups: [{ id: 'grp-live-1', name: 'Release Room' }] }
      }
      if (method === 'bots.org.state') {
        return { departments: [], groupMeta: [] }
      }
      return {}
    })
    selectFolderWorkspaceMock.mockReturnValue({ folderPath: '/bots/fw-live-1' })
    readBotHomeFileMock.mockImplementation(async (_home: unknown, relPath: string) => {
      if (relPath === 'MEMORY.md') {
        return '# Memory\n- 2026-12-01 Stale target fact\n'
      }
      return ''
    })

    const exportedPipes = await exportSnapshotPipelinesFromHost({ kind: 'local' })
    expect(exportedPipes?.[0]?.ownerBotId).toBe('bot-chief-1')

    // 2. Replace mode resets omitted inheritShared*, modelPolicy, permissionMode, modelFabric AND syncs bot private MEMORY.md
    await importSnapshotTopicsAndBots({
      incoming: {
        schemaVersion: PELAGO_SNAPSHOT_SCHEMA_VERSION,
        exportedAt: 1,
        bots: [
          {
            snapshotBotId: 'snap-b1',
            name: 'Analyst',
            agent: 'pelago-direct',
            memory: '# Memory\n- 2026-12-10 Portable fact from snapshot\n'
          }
        ]
      },
      existingTopics: [],
      mode: 'replace',
      target: { kind: 'local' }
    })

    expect(callRuntimeRpcMock).toHaveBeenCalledWith(
      { kind: 'local' },
      'bots.org.configureBot',
      expect.objectContaining({
        botId: 'live-b1',
        inheritSharedSoul: true,
        inheritSharedMemory: true,
        inheritSharedSkills: true
      })
    )
    expect(callRuntimeRpcMock).toHaveBeenCalledWith(
      { kind: 'local' },
      'bots.update',
      expect.objectContaining({
        botId: 'live-b1',
        updates: {
          modelPolicy: null,
          permissionMode: null,
          modelFabric: null,
          webAccessEnabled: null
        }
      })
    )
    expect(callRuntimeRpcMock).toHaveBeenCalledWith(
      { kind: 'local' },
      'bots.memory.edit',
      expect.objectContaining({
        botId: 'live-b1',
        text: 'Portable fact from snapshot'
      })
    )
    expect(callRuntimeRpcMock).toHaveBeenCalledWith(
      { kind: 'local' },
      'bots.memory.forget',
      expect.objectContaining({
        botId: 'live-b1',
        fact: 'Stale target fact'
      })
    )

    // 3. groupMeta export + secret redaction + portable import
    const syntheticToken = ['sk', 'proj', 'groupmetasecret1234567890abcd'].join('-')
    const exportedMeta = await exportSnapshotGroupMetaFromHost(
      { kind: 'local' },
      [
        {
          groupId: 'grp-old',
          kind: 'committee',
          customKindLabel: null,
          leaderBotId: 'snap-b1',
          purpose: `Release triage ${syntheticToken}`,
          updatedAt: 1
        }
      ],
      [],
      new Map([['snap-b1', 'Analyst']])
    )
    expect(exportedMeta?.[0]).toMatchObject({
      groupId: 'grp-old',
      kind: 'committee',
      leaderBotName: 'Analyst'
    })
    const redactedSnap = redactPelagoCompanySnapshot(
      PelagoCompanySnapshotSchema.parse({
        schemaVersion: PELAGO_SNAPSHOT_SCHEMA_VERSION,
        exportedAt: 1,
        groupMeta: [{ ...exportedMeta![0]!, groupName: 'Release Room' }]
      })
    )
    expect(redactedSnap.groupMeta?.[0]?.purpose).not.toContain(syntheticToken)

    const appliedMeta = await importSnapshotGroupMetaToHost({
      incoming: redactedSnap,
      existingGroupMeta: [],
      departmentIdMap: new Map(),
      botIdMap: new Map([['snap-b1', 'live-b1']]),
      liveBots: [{ id: 'live-b1', name: 'Analyst' } as never],
      mode: 'replace',
      target: { kind: 'local' }
    })
    expect(appliedMeta).toBe(1)
    expect(callRuntimeRpcMock).toHaveBeenCalledWith(
      { kind: 'local' },
      'bots.org.groupMeta.set',
      expect.objectContaining({
        groupId: 'grp-live-1',
        kind: 'committee',
        leaderBotId: 'live-b1'
      })
    )
  })
})
