import { strToU8, zipSync } from 'fflate'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const TEST_OFFICE_TOKEN = ['sk', 'secret', 'office', 'token', '9999'].join('-')
const mockReadBinaryFile = vi.hoisted(() => vi.fn())
const mockCollectSecrets = vi.hoisted(() => vi.fn(async () => [['sk', 'secret', 'office', 'token', '9999'].join('-')]))
const mockBotTurnFor = vi.hoisted(() => vi.fn(async () => 'none'))
const mockGetConversation = vi.hoisted(() =>
  vi.fn((): { location: { workspaceId?: string } } | null => null)
)

vi.mock('../../../bots/bot-turn-for', () => ({
  botTurnFor: mockBotTurnFor
}))

vi.mock('../../../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => ({
    deps: {
      store: {
        getConversation: mockGetConversation
      }
    }
  })
}))

vi.mock('../../../pelago-direct/workspace-bridge/ssh-workspace-bridge', () => ({
  SshFallbackWorkspaceBridge: class {
    readonly rootPath: string
    constructor(opts: { targetId: string; remoteRootPath: string }) {
      this.rootPath = opts.remoteRootPath
    }
    readBinaryFile = mockReadBinaryFile
  }
}))

vi.mock('../../../pelago-direct/pelago-direct-model-catalog', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return {
    ...actual,
    collectActiveModelFabricVaultSecrets: mockCollectSecrets
  }
})

import type { OrcaRuntimeService } from '../../orca-runtime'
import type { RpcContext } from '../core'
import { attachBotCliAuthToContext } from '../server/bot-cli-auth-tokens'
import { PELAGO_ARTIFACTS_OFFICE_PREVIEW_METHOD } from './pelago-artifacts-office-preview'

function buildMinimalDocxBuffer(text: string): Buffer {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body>
</w:document>`
  return Buffer.from(zipSync({ 'word/document.xml': strToU8(xml) }))
}

function makeContext(): RpcContext {
  const runtime = {
    listRepos: () => [{ id: 'ssh-repo', path: '/srv/project', connectionId: 'ssh-prod', kind: 'git' }],
    listManagedWorktrees: vi.fn(async () => ({
      worktrees: [{ id: 'ssh-wt-1', repoId: 'ssh-repo', path: '/srv/project', hostId: 'ssh:ssh-prod' }]
    })),
    bots: { list: () => [] }
  } as unknown as OrcaRuntimeService
  return {
    runtime,
    caller: { kind: 'desktop' }
  } as unknown as RpcContext
}

describe('PELAGO_ARTIFACTS_OFFICE_PREVIEW_METHOD SSH support (R1-32)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('extracts and scrubs DOCX bytes over plain SSH via SshFallbackWorkspaceBridge', async () => {
    const docx = buildMinimalDocxBuffer(`Remote Q4 report token ${TEST_OFFICE_TOKEN} ready`)
    mockReadBinaryFile.mockResolvedValue({
      buffer: docx,
      displayPath: 'docs/report.docx',
      resolvedPath: '/srv/project/docs/report.docx'
    })

    const res = await PELAGO_ARTIFACTS_OFFICE_PREVIEW_METHOD.handler(
      {
        filePath: '/srv/project/docs/report.docx',
        worktreeId: 'ssh-wt-1',
        connectionId: 'ssh-prod'
      },
      makeContext()
    )

    expect(res.label).toBe('docs/report.docx')
    expect(res.mediaType).toContain('wordprocessingml')
    expect(res.text).toContain('Remote Q4 report')
    expect(res.text).not.toContain(TEST_OFFICE_TOKEN)
    expect(mockReadBinaryFile).toHaveBeenCalledWith(
      '/srv/project/docs/report.docx',
      expect.objectContaining({ maxBytes: expect.any(Number) })
    )
  })

  it('rejects unregistered SSH worktree ids and mismatched connectionId', async () => {
    await expect(
      PELAGO_ARTIFACTS_OFFICE_PREVIEW_METHOD.handler(
        {
          filePath: '/srv/project/docs/report.docx',
          worktreeId: 'unknown-wt',
          connectionId: 'ssh-prod'
        },
        makeContext()
      )
    ).rejects.toThrow(/Registered SSH worktree not found/i)

    await expect(
      PELAGO_ARTIFACTS_OFFICE_PREVIEW_METHOD.handler(
        {
          filePath: '/srv/project/docs/report.docx',
          worktreeId: 'ssh-wt-1',
          connectionId: 'wrong-ssh-id'
        },
        makeContext()
      )
    ).rejects.toThrow(/does not belong to SSH connection/i)
    expect(mockReadBinaryFile).not.toHaveBeenCalled()
  })

  it('denies sandboxed agents (actsForOwner=false), unassociated bots, plugins, and browser:true on SSH Office preview BEFORE instantiating SSH bridge (R2-10)', async () => {
    const bot = {
      id: 'bot-sec',
      name: 'Analyst',
      chatSessionId: 'sess-bot-sec',
      paused: false,
      skillProjects: [] as string[]
    }
    const baseRuntime = {
      listRepos: () => [{ id: 'ssh-repo', path: '/srv/project', connectionId: 'ssh-prod', kind: 'git' }],
      listManagedWorktrees: vi.fn(async () => ({
        worktrees: [{ id: 'ssh-wt-1', repoId: 'ssh-repo', path: '/srv/project', hostId: 'ssh:ssh-prod' }]
      })),
      bots: { enabled: () => true, list: () => [bot] },
      lookAround: { botOfLook: (sid: string) => (sid === 'sess-bot-sec' ? bot.id : null) }
    } as unknown as OrcaRuntimeService

    // 1. Sandboxed bot turn (actsForOwner = false) -> DENIED before SshFallbackWorkspaceBridge is touched!
    mockBotTurnFor.mockResolvedValueOnce('someone_else')
    const sandboxedCtx = { runtime: baseRuntime, caller: { kind: 'local-cli' } } as unknown as RpcContext
    attachBotCliAuthToContext(sandboxedCtx, { kind: 'session', sessionId: 'sess-bot-sec' })

    await expect(
      PELAGO_ARTIFACTS_OFFICE_PREVIEW_METHOD.handler(
        { filePath: '/srv/project/docs/report.docx', worktreeId: 'ssh-wt-1', connectionId: 'ssh-prod' },
        sandboxedCtx
      )
    ).rejects.toThrow(/ssh_office_preview_forbidden_for_sandboxed_agent/i)
    expect(mockReadBinaryFile).not.toHaveBeenCalled()

    // 2. Owner-provenance bot (actsForOwner = true) targeting an UNASSOCIATED SSH worktree -> DENIED!
    mockBotTurnFor.mockResolvedValueOnce('owner')
    await expect(
      PELAGO_ARTIFACTS_OFFICE_PREVIEW_METHOD.handler(
        { filePath: '/srv/project/docs/report.docx', worktreeId: 'ssh-wt-1', connectionId: 'ssh-prod' },
        sandboxedCtx
      )
    ).rejects.toThrow(/ssh_office_preview_forbidden_for_unassociated_worktree/i)
    expect(mockReadBinaryFile).not.toHaveBeenCalled()

    // 3. Owner-provenance bot targeting its OWN active session SSH worktree -> ALLOWED!
    mockBotTurnFor.mockResolvedValueOnce('owner')
    mockGetConversation.mockReturnValue({
      location: { workspaceId: 'worktree:ssh-wt-1' }
    })
    const docx = buildMinimalDocxBuffer('Authorized bot SSH doc')
    mockReadBinaryFile.mockResolvedValueOnce({
      buffer: docx,
      displayPath: 'docs/report.docx',
      resolvedPath: '/srv/project/docs/report.docx'
    })
    const okRes = await PELAGO_ARTIFACTS_OFFICE_PREVIEW_METHOD.handler(
      { filePath: '/srv/project/docs/report.docx', worktreeId: 'ssh-wt-1', connectionId: 'ssh-prod' },
      sandboxedCtx
    )
    mockGetConversation.mockReturnValue(null)
    expect(okRes.text).toContain('Authorized bot SSH doc')

    // 4. browser:true and plugin callers -> DENIED!
    const browserCtx = {
      runtime: baseRuntime,
      caller: { kind: 'paired-device', deviceId: 'br-1' },
      pairedDeviceId: 'br-1',
      callerScope: { kind: 'runtime-paired', grants: [], browser: true }
    } as unknown as RpcContext
    await expect(
      PELAGO_ARTIFACTS_OFFICE_PREVIEW_METHOD.handler(
        { filePath: '/srv/project/docs/report.docx', worktreeId: 'ssh-wt-1', connectionId: 'ssh-prod' },
        browserCtx
      )
    ).rejects.toThrow(/Browser-paired/i)

    const pluginCtx = {
      runtime: baseRuntime,
      caller: { kind: 'desktop' },
      plugin: { key: 'ext', name: 'Ext' }
    } as unknown as RpcContext
    await expect(
      PELAGO_ARTIFACTS_OFFICE_PREVIEW_METHOD.handler(
        { filePath: '/srv/project/docs/report.docx', worktreeId: 'ssh-wt-1', connectionId: 'ssh-prod' },
        pluginCtx
      )
    ).rejects.toThrow(/requires an authenticated/i)
  })
})
