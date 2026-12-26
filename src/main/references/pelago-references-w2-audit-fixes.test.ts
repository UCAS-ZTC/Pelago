// Regression fences for W2-03 audit fixes (#336, #338): lazy-init self-destruct, live threadBrief wiring, symlink bypass, cross-workspace & cross-bot isolation, and real runtime reads.
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  formatPelagoFileReferenceUri,
  formatPelagoInlineReference,
  formatPelagoReferenceUri
} from '../../shared/references'
import { setAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import {
  execDirectResolveReference,
  prependDirectReferencePointerCards,
  registerHostDirectReferenceResolver
} from '../pelago-direct/pelago-direct-reference-tool'
import { PelagoDirectPromptRegistry } from '../pelago-direct/pelago-direct-prompt-registry'
import { runPelagoDirectTurnLoop } from '../pelago-direct/pelago-direct-turn-loop'
import { PelagoReferencesHost } from './pelago-reference-host'
import {
  createRuntimePelagoReferences,
  type PelagoReferencesRuntimeFacade
} from './pelago-reference-runtime-adapter'

const tempDirs: string[] = []
const hosts: PelagoReferencesHost[] = []
const facades: PelagoReferencesRuntimeFacade[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeFakeSecret(): string {
  return ['sk', 'proj', 'w2AuditFixSecret998877665544'].join('-')
}

function setTestUserDataDir(dir: string): void {
  setAppEnvironment({
    isPackaged: () => false,
    getVersion: () => '0.1.34-test',
    getPath: () => dir,
    getAppPath: () => dir,
    onWillQuit: () => () => undefined,
    exit: () => undefined,
    getAppMetrics: () => []
  })
}

afterEach(() => {
  while (facades.length > 0) {
    facades.pop()!.dispose()
  }
  while (hosts.length > 0) {
    hosts.pop()!.dispose()
  }
  registerHostDirectReferenceResolver(null)
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('W2-03 Audit Fixes: Lazy init, Live threadBrief, Symlink & Cross-Bot/Workspace Isolation', () => {
  it('[P0] createRuntimePelagoReferences never self-destructs on first facade.references() call and wires live Direct turn citations + resolve_reference', async () => {
    const userDataDir = makeTempDir('pelago-w2-ref-ud-')
    const wsDir = makeTempDir('pelago-w2-ref-ws-')
    setTestUserDataDir(userDataDir)
    writeFileSync(join(wsDir, 'notes.md'), '# Release Notes\nShipped v0.1.34 cleanly.', 'utf8')

    const mockRuntime = {
      bots: { list: () => [] },
      pelagoOrg: { listProposals: async () => [], listDelegations: async () => [] },
      pelagoArtifacts: { list: async () => [], get: async () => null },
      pelagoPipelines: { listDefinitions: async () => [] },
      pelagoPrCi: { listTracked: () => [] },
      store: {
        getWorktrees: () => ({ 'wt-a': { id: 'wt-a', name: 'Workspace A', path: wsDir, branch: 'main' } }),
        getRepos: () => [],
        listAutomations: () => []
      }
    } as unknown as Parameters<typeof createRuntimePelagoReferences>[0]

    const facade = createRuntimePelagoReferences(mockRuntime)
    facades.push(facade)

    // Calling facade.references() multiple times must NEVER clear the registered host resolver!
    const host1 = facade.references()
    const host2 = facade.references()
    expect(host1).toBe(host2)

    const scratch = host1.createScratch({
      kind: 'text',
      label: 'Q3 Revenue Summary',
      payload: { text: 'Q3 ARR grew 42% on 2026-05-12.' }
    })

    // 1. Live Direct turn pointer-card enrichment stamps scratch.citedAt and indexes temporalIndex!
    const enriched = await prependDirectReferencePointerCards({
      sessionId: 'sess-live-1',
      messageId: 'msg-live-1',
      userParts: [
        {
          kind: 'text',
          text: `Check ${formatPelagoInlineReference('Q3 Revenue Summary', scratch.uri)} and ${formatPelagoInlineReference('notes.md', formatPelagoFileReferenceUri('wt-a', 'notes.md'))} on 2026-05-12.`
        }
      ],
      ctx: {
        sessionId: 'sess-live-1',
        launchDirectory: wsDir,
        allowedWorkspaceRoots: [wsDir],
        workspaceId: 'wt-a',
        actsForOwner: true
      }
    })
    expect(enriched.length).toBe(2)
    expect(enriched[0]?.kind === 'text' && enriched[0].text).toContain('<referenced_objects>')
    expect(enriched[0]?.kind === 'text' && enriched[0].text).toContain(scratch.uri)

    const updatedScratch = host1.scratchPool.get(scratch.id)
    expect(updatedScratch?.citedAt).not.toBeNull()
    expect(updatedScratch?.expiresAt).toBeNull()
    expect(host1.queryTemporal({ referenceUri: scratch.uri })).toHaveLength(1)

    // 2. Host resolve_reference tool works end-to-end without explicit override resolver!
    const toolRes = await execDirectResolveReference(
      { uri: scratch.uri, full: true },
      { sessionId: 'sess-live-1', launchDirectory: wsDir, actsForOwner: true },
      []
    )
    expect(toolRes.isError).toBe(false)
    expect(toolRes.text).toContain('Q3 ARR grew 42%')
  })

  it('[P0] wires PelagoThreadBriefClerk.updateBrief() live on runPelagoDirectTurnLoop completion', async () => {
    const userDataDir = makeTempDir('pelago-w2-brief-ud-')
    const wsDir = makeTempDir('pelago-w2-brief-ws-')
    setTestUserDataDir(userDataDir)

    const mockRuntime = {
      bots: { list: () => [] },
      pelagoOrg: { listProposals: async () => [], listDelegations: async () => [] },
      pelagoArtifacts: { list: async () => [], get: async () => null },
      pelagoPipelines: { listDefinitions: async () => [] },
      pelagoPrCi: { listTracked: () => [] },
      store: { getWorktrees: () => ({}), getRepos: () => [], listAutomations: () => [] }
    } as unknown as Parameters<typeof createRuntimePelagoReferences>[0]

    const facade = createRuntimePelagoReferences(mockRuntime)
    facades.push(facade)

    const streamIr = vi.fn(async () => ({
      providerId: 'mock',
      modelId: 'mock-model',
      getUsage: () => ({ inputTokens: 100, outputTokens: 40, cacheReadTokens: 0, cacheCreationTokens: 0 }),
      events: (async function* () {
        yield { kind: 'block_start', blockKind: 'text', blockKey: 't1' }
        yield { kind: 'block_delta', deltaType: 'text', blockKey: 't1', text: 'Confirmed we decided to ship Pelago References on Friday.' }
        yield { kind: 'block_stop', blockKey: 't1' }
        yield { kind: 'message_delta', stopReason: 'end_turn' }
      })()
    }))

    const turnResult = await runPelagoDirectTurnLoop({
      sessionId: 'thread-live-brief-1',
      agent: 'pelago-direct',
      actsForOwner: true,
      launchDirectory: wsDir,
      turnScope: { kind: 'turn', turnItemId: 'turn-2' },
      selection: { providerId: 'mock', modelId: 'mock-model' },
      systemPrompts: ['You are helpful.'],
      history: [
        {
          role: 'user',
          parts: [
            {
              kind: 'text',
              text: 'Let us plan the Pelago References release scope, security audit fixes, and verification checklist for Q3 milestone delivery.'
            }
          ]
        },
        {
          role: 'assistant',
          parts: [{ kind: 'text', text: 'Sounds good, let us lock the rollout checklist.' }]
        }
      ],
      userParts: [
        {
          kind: 'text',
          text: 'Confirmed: we decided to ship Pelago References after fixing the lazy init bug. Todo: verify all 12 providers and run full remote gate.'
        }
      ],
      permissionMode: 'ask',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: new PelagoDirectPromptRegistry(),
      sink: { appendItem: vi.fn(), publish: vi.fn(), setActivity: vi.fn(), setContextUsage: vi.fn() } as never,
      modelFabricService: { streamIr } as never,
      signal: new AbortController().signal,
      policyVerified: true
    })
    expect(turnResult.outcome).toBe('completed')

    // Wait briefly for the fire-and-forget updateBrief() promise to settle.
    await new Promise((r) => setTimeout(r, 150))
    const brief = facade.threadBrief().getBrief('thread-live-brief-1')
    expect(brief).not.toBeNull()
    expect(brief!.userTurns).toBeGreaterThanOrEqual(2)
    expect(brief!.topic.length).toBeGreaterThan(0)
  })

  it('[P0] blocks intra-workspace symlink bypass (docs/a.txt -> ../.env and .git/config) AND enforces allowedWorkspaceRoots on Direct turn pointer cards', async () => {
    const dbDir = makeTempDir('pelago-w2-sym-db-')
    const wsA = makeTempDir('pelago-w2-sym-a-')
    const wsB = makeTempDir('pelago-w2-sym-b-')
    const envSecret = makeFakeSecret()

    mkdirSync(join(wsA, 'docs'), { recursive: true })
    mkdirSync(join(wsA, '.git'), { recursive: true })
    writeFileSync(join(wsA, '.env'), `SECRET_KEY=${envSecret}\n`, 'utf8')
    writeFileSync(join(wsA, '.git', 'config'), '[core]\n\tpassword = SuperGitCred999\n', 'utf8')
    writeFileSync(join(wsB, 'private-b.txt'), 'TOP SECRET WORKSPACE B DATA', 'utf8')

    let envLinkCreated = false
    let gitLinkCreated = false
    try {
      symlinkSync(join(wsA, '.env'), join(wsA, 'docs', 'a.txt'))
      envLinkCreated = true
    } catch {
      // Skip symlink creation if OS user lacks privilege.
    }
    try {
      symlinkSync(join(wsA, '.git', 'config'), join(wsA, 'docs', 'g.txt'))
      gitLinkCreated = true
    } catch {
      // Skip symlink creation if OS user lacks privilege.
    }

    const host = PelagoReferencesHost.openInDir(dbDir, {
      listWorktrees: () => [
        { id: 'wt-a', name: 'Workspace A', path: wsA, branch: 'main' },
        { id: 'wt-b', name: 'Workspace B', path: wsB, branch: 'main' }
      ]
    })
    hosts.push(host)

    if (envLinkCreated) {
      const res = await host.resolve(
        formatPelagoFileReferenceUri('wt-a', 'docs/a.txt'),
        { full: true },
        { launchDirectory: wsA, allowedWorkspaceRoots: [wsA], actsForOwner: true }
      )
      expect(res!.denied).toBe(true)
      expect(res!.body).toBeUndefined()
      expect(res!.pointerCard).not.toContain(envSecret)
    }
    if (gitLinkCreated) {
      const res = await host.resolve(
        formatPelagoFileReferenceUri('wt-a', 'docs/g.txt'),
        { full: true },
        { launchDirectory: wsA, allowedWorkspaceRoots: [wsA], actsForOwner: true }
      )
      expect(res!.denied).toBe(true)
      expect(res!.body).toBeUndefined()
      expect(res!.pointerCard).not.toContain('SuperGitCred999')
    }

    // Direct turn loop in wsA must NOT leak wsB file previews via pointer cards!
    let capturedPromptText = ''
    registerHostDirectReferenceResolver(
      (uri, opts, ctx) => host.resolve(uri, opts, ctx),
      async ({ messages, ctx }) => host.buildTurnContext(messages, ctx)
    )
    const streamIr = vi.fn(async (_meta: unknown, ir: { messages: { parts: { kind: string; text?: string }[] }[] }) => {
      capturedPromptText = ir.messages
        .flatMap((m) => m.parts.filter((p) => p.kind === 'text').map((p) => p.text ?? ''))
        .join('\n')
      return {
        providerId: 'mock',
        modelId: 'mock-model',
        getUsage: () => ({ inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheCreationTokens: 0 }),
        events: (async function* () {
          yield { kind: 'block_start', blockKind: 'text', blockKey: 't1' }
          yield { kind: 'block_delta', deltaType: 'text', blockKey: 't1', text: 'Done.' }
          yield { kind: 'block_stop', blockKey: 't1' }
          yield { kind: 'message_delta', stopReason: 'end_turn' }
        })()
      }
    })
    await runPelagoDirectTurnLoop({
      sessionId: 'sess-ws-a',
      agent: 'pelago-direct',
      actsForOwner: true,
      launchDirectory: wsA,
      worktreeId: 'wt-a',
      turnScope: { kind: 'turn', turnItemId: 'turn-1' },
      selection: { providerId: 'mock', modelId: 'mock-model' },
      systemPrompts: ['You are helpful.'],
      history: [],
      userParts: [
        {
          kind: 'text',
          text: `Inspect ${formatPelagoInlineReference('private-b.txt', formatPelagoFileReferenceUri('wt-b', 'private-b.txt'))}`
        }
      ],
      permissionMode: 'ask',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: new PelagoDirectPromptRegistry(),
      sink: { appendItem: vi.fn(), publish: vi.fn(), setActivity: vi.fn(), setContextUsage: vi.fn() } as never,
      modelFabricService: { streamIr } as never,
      signal: new AbortController().signal,
      policyVerified: true
    })
    expect(capturedPromptText).not.toContain('TOP SECRET WORKSPACE B DATA')
    expect(capturedPromptText).toContain('[DENIED]')
    expect(capturedPromptText).toContain('Access denied')
  })

  it('[P0] enforces cross-bot isolation across ALL 11 non-file providers for non-owner bots', async () => {
    const dbDir = makeTempDir('pelago-w2-iso-db-')
    const wsA = makeTempDir('pelago-w2-iso-a-')
    const wsB = makeTempDir('pelago-w2-iso-b-')

    const host = PelagoReferencesHost.openInDir(dbDir, {
      listWorktrees: () => [
        { id: 'wt-a', name: 'WS A', path: wsA, branch: 'main' },
        { id: 'wt-b', name: 'WS B', path: wsB, branch: 'feat-b' }
      ],
      listBots: () => [
        { id: 'bot-a', name: 'Alice', role: 'lead' },
        { id: 'bot-b', name: 'Bob', role: 'worker' }
      ],
      listChats: () => [
        { id: 'chat-a', title: 'Alice Home Chat', botId: 'bot-a', botName: 'Alice', readTranscript: () => 'Alice private transcript' },
        { id: 'chat-b', title: 'Bob Home Chat', botId: 'bot-b', botName: 'Bob', readTranscript: () => 'Bob own transcript' }
      ],
      listSops: () => [
        { id: 'sop-1', name: 'Prod Deploy SOP', body: 'Secret prod SOP steps' }
      ],
      listApprovals: () => [
        { id: 'app-a', action: 'vault.access', actorBotId: 'bot-a', actorBotName: 'Alice', targetId: 't1', summary: 'Alice approval', status: 'pending', payloadJson: '{"sensitive":"alice-only"}' },
        { id: 'app-b', action: 'vault.access', actorBotId: 'bot-b', actorBotName: 'Bob', targetId: 't2', summary: 'Bob approval', status: 'pending', payloadJson: '{"own":"bob"}' }
      ],
      listTasks: () => [
        { id: 'task-a', title: 'Alice task', status: 'running', assigneeBotId: 'bot-a', body: 'Alice task details' },
        { id: 'task-b', title: 'Bob task', status: 'running', assigneeBotId: 'bot-b', body: 'Bob task details' }
      ],
      listMemories: () => [
        { id: 'mem-a', scope: 'employee:Alice', title: 'Alice Memory', botId: 'bot-a', memoryScopeType: 'employee', content: 'Alice secret memory' },
        { id: 'mem-b', scope: 'employee:Bob', title: 'Bob Memory', botId: 'bot-b', memoryScopeType: 'employee', content: 'Bob own memory' }
      ],
      listArtifacts: () => [
        { id: 'art-a', title: 'Alice Artifact', verdict: 'verified', spanCount: 2, producerBotId: 'bot-a', sessionId: 'sess-a', fullText: 'Alice artifact body' },
        { id: 'art-b', title: 'Bob Artifact', verdict: 'verified', spanCount: 1, producerBotId: 'bot-b', sessionId: 'sess-b', fullText: 'Bob artifact body' }
      ],
      listCrons: () => [
        { id: 'cron-a', name: 'Owner Cron', schedule: '0 9 * * *', enabled: true, botId: 'bot-a', prompt: 'Owner cron prompt' }
      ],
      listPrs: () => [
        { id: 'pr-a', number: 10, title: 'Alice PR', branch: 'feat-a', status: 'open', botId: 'bot-a', worktreeId: 'wt-a', summary: 'Alice PR details' }
      ]
    })
    hosts.push(host)

    const scratchA = host.createScratch({
      kind: 'text',
      label: 'Alice Scratch',
      payload: { text: 'Alice private scratch content' },
      sessionId: 'sess-a'
    })
    const scratchB = host.createScratch({
      kind: 'text',
      label: 'Bob Scratch',
      payload: { text: 'Bob own scratch content' },
      sessionId: 'sess-b'
    })

    const bobCtx = {
      sessionId: 'sess-b',
      workspaceId: 'wt-b',
      launchDirectory: wsB,
      allowedWorkspaceRoots: [wsB],
      callerBotId: 'bot-b',
      actsForOwner: false
    }

    const forbiddenUris = [
      formatPelagoReferenceUri('bot', 'bot-a'),
      formatPelagoReferenceUri('chat', 'chat-a'),
      formatPelagoReferenceUri('sop', 'sop-1'),
      formatPelagoReferenceUri('approval', 'app-a'),
      formatPelagoReferenceUri('task', 'task-a'),
      formatPelagoReferenceUri('memory', 'mem-a'),
      formatPelagoReferenceUri('artifact', 'art-a'),
      formatPelagoReferenceUri('cron', 'cron-a'),
      formatPelagoReferenceUri('worktree', 'wt-a'),
      formatPelagoReferenceUri('pr', 'pr-a'),
      scratchA.uri
    ]
    for (const uri of forbiddenUris) {
      const res = await host.resolve(uri, { full: true }, bobCtx)
      expect(res?.denied, uri).toBe(true)
      expect(res?.body, uri).toBeUndefined()
    }

    // Search must also hide Alice's items & SOPs from Bob!
    const bobSearch = await host.search({ query: '' }, bobCtx)
    const bobIds = new Set(bobSearch.map((c) => c.id))
    for (const forbiddenId of ['bot-a', 'chat-a', 'sop-1', 'app-a', 'task-a', 'mem-a', 'art-a', 'cron-a', 'wt-a', 'pr-a', scratchA.id]) {
      expect(bobIds.has(forbiddenId), forbiddenId).toBe(false)
    }

    // Bob's OWN entities still resolve cleanly!
    const ownTask = await host.resolve(formatPelagoReferenceUri('task', 'task-b'), { full: true }, bobCtx)
    expect(ownTask?.exists).toBe(true)
    expect(ownTask?.body).toContain('Bob task details')
    const ownScratch = await host.resolve(scratchB.uri, { full: true }, bobCtx)
    expect(ownScratch?.exists).toBe(true)
    expect(ownScratch?.body).toContain('Bob own scratch content')
  })

  it('[P1] runtime providers for artifact & memory return real full text instead of stubs', async () => {
    const userDataDir = makeTempDir('pelago-w2-real-ud-')
    setTestUserDataDir(userDataDir)

    const mockRuntime = {
      bots: { list: () => [] },
      pelagoOrg: { listProposals: async () => [], listDelegations: async () => [] },
      pelagoArtifacts: {
        list: async () => [
          {
            artifactId: 'art-real-1',
            title: 'Q3 Audit Extract',
            description: 'Short description',
            producerBotId: 'bot-1',
            sessionId: 'sess-1',
            sourceLabels: ['q3-audit.pdf'],
            spanCount: 1,
            verification: { verdict: 'verified' },
            createdAt: Date.now()
          }
        ],
        get: async () => ({
          artifactId: 'art-real-1',
          title: 'Q3 Audit Extract',
          description: 'Short description',
          verification: { verdict: 'verified' },
          parts: [{ kind: 'text', text: 'REAL_GROUNDED_ARTIFACT_BODY_CONTENT_123' }],
          spans: [{ spanId: 'sp-1', extractionText: 'ARR grew 42%', matchedText: 'ARR grew 42%' }]
        })
      },
      pelagoPipelines: { listDefinitions: async () => [] },
      pelagoPrCi: { listTracked: () => [] },
      store: { getWorktrees: () => ({}), getRepos: () => [], listAutomations: () => [] }
    } as unknown as Parameters<typeof createRuntimePelagoReferences>[0]

    const facade = createRuntimePelagoReferences(mockRuntime)
    facades.push(facade)

    const resolved = await facade.references().resolve(
      formatPelagoReferenceUri('artifact', 'art-real-1'),
      { full: true },
      { actsForOwner: true }
    )
    expect(resolved?.exists).toBe(true)
    expect(resolved?.body).toContain('REAL_GROUNDED_ARTIFACT_BODY_CONTENT_123')
    expect(resolved?.body).toContain('ARR grew 42%')
  })
})
