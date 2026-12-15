import { createRequire } from 'node:module'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { spawnWorkerThread } from '../../worker-threads/worker-thread-spawn'
import type * as OrcaJournalWorker from '../scanners/orca-journal/session-scanner-orca-journal-worker'

const workerClientHolder = vi.hoisted(
  (): { current: OrcaJournalWorker.OrcaJournalSqliteWorkerClient | null } => ({ current: null })
)

vi.mock('../scanners/orca-journal/session-scanner-orca-journal-worker', async (importOriginal) => {
  const actual = await importOriginal<typeof OrcaJournalWorker>()
  const require = createRequire(import.meta.url)
  const loader = require.resolve('tsx/cjs')
  const entry = resolve('src/main/foreign-sqlite-readers/foreign-sqlite-reader-entry.ts')
  const client = () => {
    workerClientHolder.current ??= new actual.OrcaJournalSqliteWorkerClient({
      workerFactory: () =>
        spawnWorkerThread(`require(${JSON.stringify(loader)}); require(${JSON.stringify(entry)})`, {
          name: 'orca-foreign-sqlite-reader',
          eval: true,
          execArgv: ['--conditions=orca-source']
        })
    })
    return workerClientHolder.current
  }
  return {
    ...actual,
    getOrcaJournalSqliteClient: async () => client(),
    discoverOrcaJournalRowsViaWorker: (
      args: Parameters<typeof actual.discoverOrcaJournalRowsViaWorker>[0]
    ) => client().discover(args),
    parseOrcaJournalSessionViaWorker: (
      args: Parameters<typeof actual.parseOrcaJournalSessionViaWorker>[0]
    ) => client().parse(args),
    captureOrcaJournalSessionViaWorker: (
      args: Parameters<typeof actual.captureOrcaJournalSessionViaWorker>[0]
    ) => client().capture(args)
  }
})

import {
  AI_VAULT_AGENTS,
  AI_VAULT_AGENT_LABELS,
  isAiVaultAgent
} from '../../../shared/ai-vault/contracts/ai-vault-types'
import { agentSessionRecordFixture } from '../../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import Database from '../../sqlite/sync-database'
import { JOURNAL_DOMAIN_SCHEMA_001 } from '../../native-chat/agent-session-journal/database/journal-domain-schema-001'
import { ensureJournalTextTailTable } from '../../native-chat/agent-session-journal/database/journal-text-tail-schema'
import { resetSessionParseCacheForTests } from '../parse-cache/session-parse-cache-store'
import { isolatedScanRoots } from '../scanner-fixtures/session-scanner-test-fixtures'
import { scanAiVaultSessions } from '../session-scanner'
import { discoverAiVaultSessionSources } from './session-scanner-source-discovery'
import { resetTranscriptConsumersForTests } from '../transcripts/session-transcript-consumers'

function seedJournalSessions(
  dbPath: string,
  entries: readonly {
    sessionId: string
    provider: 'pelago-direct' | 'devin'
    workspaceId: string
    launchDirectory: string
    conversationName: string
    userText: string
    assistantText: string
  }[]
): void {
  const db = new Database(dbPath)
  try {
    db.exec(JOURNAL_DOMAIN_SCHEMA_001)
    ensureJournalTextTailTable(db)
    const now = 1_776_000_000_000
    for (const entry of entries) {
      const base = agentSessionRecordFixture()
      const record = {
        ...base,
        sessionId: entry.sessionId,
        provider: entry.provider,
        createdAt: now,
        updatedAt: now + 1000,
        launchDirectory: entry.launchDirectory,
        conversationName: entry.conversationName,
        location: {
          executionHostId: 'local',
          wslDistro: null,
          workspaceId: entry.workspaceId,
          workspaceKind: 'git-worktree'
        },
        options: { model: 'deepseek-chat' }
      }
      db.prepare('INSERT INTO agent_session_records(session_id, record_json) VALUES (?, ?)').run(
        entry.sessionId,
        JSON.stringify(record)
      )
      db.prepare(
        `INSERT INTO journal_chat_state(session_id, workspace_id, epoch, last_sequence, highest_fence, last_activity_at)
         VALUES (?, ?, 'epoch-1', 2, 1, ?)`
      ).run(entry.sessionId, entry.workspaceId, now + 1000)
      const messages = [
        { itemId: 'msg-1', ordinal: 1, role: 'user', text: entry.userText },
        { itemId: 'msg-2', ordinal: 2, role: 'assistant', text: entry.assistantText }
      ]
      for (const msg of messages) {
        db.prepare(
          `INSERT INTO journal_items(
             session_id, epoch, item_id, ordinal, revision, sequence, sequence_index,
             owner_fence, hidden, root, kind, message_role, payload_json
           ) VALUES (?, 'epoch-1', ?, ?, 1, ?, 0, 1, 0, 1, 'message', ?, ?)`
        ).run(
          entry.sessionId,
          msg.itemId,
          msg.ordinal,
          msg.ordinal,
          msg.role,
          JSON.stringify({
            itemId: msg.itemId,
            revision: 1,
            sequence: msg.ordinal,
            observedAt: now + msg.ordinal * 100,
            body: { kind: 'message', role: msg.role, blocks: [{ type: 'text', text: msg.text }] }
          })
        )
      }
    }
  } finally {
    db.close()
  }
}

describe('AI Vault Pelago Direct indexing & external agent isolation gate', () => {
  let root: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'pelago-ai-vault-gate-'))
    resetSessionParseCacheForTests()
    resetTranscriptConsumersForTests()
  })

  afterEach(async () => {
    resetSessionParseCacheForTests()
    resetTranscriptConsumersForTests()
    await rm(root, { recursive: true, force: true })
  })

  afterAll(() => {
    workerClientHolder.current?.dispose()
    workerClientHolder.current = null
  })

  it('registers pelago-direct in AI_VAULT_AGENTS and labels', () => {
    expect(AI_VAULT_AGENTS).toContain('pelago-direct')
    expect(isAiVaultAgent('pelago-direct')).toBe(true)
    expect(AI_VAULT_AGENT_LABELS['pelago-direct']).toBe('Pelago Direct')
  })

  it('skips ALL external agent directories when pelagoEnabledExternalAgents is empty while discovering and parsing pelago-direct sessions', async () => {
    const roots = isolatedScanRoots(root)
    const workspaceDir = join(root, 'workspace-a')

    // Populate real on-disk external Claude transcript that MUST NOT be scanned when opted out.
    const claudeBucket = join(roots.claudeProjectsDir, '-tmp-workspace-a')
    await mkdir(claudeBucket, { recursive: true })
    await writeFile(
      join(claudeBucket, 'claude-sess-1.jsonl'),
      `${JSON.stringify({
        type: 'user',
        sessionId: 'claude-sess-1',
        cwd: workspaceDir,
        timestamp: '2026-04-01T10:00:00.000Z',
        message: { role: 'user', content: 'External Claude secret prompt' }
      })}\n`
    )

    // Populate Pelago Direct + external Devin sessions inside the local journal DB.
    seedJournalSessions(roots.orcaJournalDbPath, [
      {
        sessionId: 'pelago-direct-sess-1',
        provider: 'pelago-direct',
        workspaceId: `repo-1::${workspaceDir}`,
        launchDirectory: workspaceDir,
        conversationName: 'Pelago Direct architecture audit',
        userText: 'Audit Pelago Direct session search indexing',
        assistantText: 'Pelago Direct conversations are now indexed directly from the journal.'
      },
      {
        sessionId: 'devin-ext-sess-1',
        provider: 'devin',
        workspaceId: `repo-1::${workspaceDir}`,
        launchDirectory: workspaceDir,
        conversationName: 'External Devin chat',
        userText: 'External Devin prompt',
        assistantText: 'External Devin response'
      }
    ])

    const issues = [] as Parameters<typeof discoverAiVaultSessionSources>[0]['issues']
    const discoveries = await discoverAiVaultSessionSources({
      options: { ...roots, pelagoEnabledExternalAgents: [] },
      limitPerAgent: 50,
      issues
    })

    expect(discoveries.map((d) => d.agent)).toEqual(['pelago-direct'])
    expect(discoveries[0]?.files).toHaveLength(1)

    const scan = await scanAiVaultSessions({
      ...roots,
      pelagoEnabledExternalAgents: []
    })
    expect(scan.sessions).toHaveLength(1)
    expect(scan.sessions[0]).toMatchObject({
      agent: 'pelago-direct',
      title: 'Pelago Direct architecture audit',
      cwd: workspaceDir,
      model: 'deepseek-chat',
      messageCount: 2,
      resumeCommand: ''
    })
    expect(scan.sessions[0]?.previewMessages.map((m) => m.text)).toEqual([
      'Audit Pelago Direct session search indexing',
      'Pelago Direct conversations are now indexed directly from the journal.'
    ])

    // Opting into claude allows BOTH pelago-direct and claude, while still blocking devin.
    const scanWithClaude = await scanAiVaultSessions({
      ...roots,
      pelagoEnabledExternalAgents: ['claude']
    })
    expect(scanWithClaude.sessions.map((s) => s.agent).sort()).toEqual(['claude', 'pelago-direct'])
  })
})
