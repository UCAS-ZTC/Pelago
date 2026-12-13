import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  PELAGO_SNAPSHOT_SCHEMA_VERSION,
  PelagoCompanySnapshotSchema,
  redactPelagoCompanySnapshot,
  scanPelagoSnapshotSecrets
} from '../../../../shared/ztc-bots/pelago-company-snapshot-schema'
import { exportSnapshotTopicsAndBots } from './pelago-company-snapshot-bots-topics'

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
})
