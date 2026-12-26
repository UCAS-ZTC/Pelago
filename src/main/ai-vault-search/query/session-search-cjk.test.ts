import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { searchRawSharedMemory } from '../../pelago-direct/pelago-direct-collab-memory-ops'
import { searchZtcSharedMemory } from '../../bots/ztc-shared/ztc-shared-bot-store'
import SyncDatabase from '../../sqlite/sync-database'
import {
  openSessionSearchDatabase,
  SESSION_SEARCH_SCHEMA_VERSION
} from '../storage/session-search-schema'
import {
  addSyntheticSession,
  openSessionSearchHarness,
  type SessionSearchHarness
} from './session-search-engine-test-fixture'
import {
  andExpression,
  orExpression,
  phraseExpression,
  planSessionSearchQuery,
  quoteFtsTerm
} from './session-search-query-planner'

describe('AI Vault Search & Shared Memory CJK tokenization (W0-06)', () => {
  const harnesses: SessionSearchHarness[] = []
  const tempDirs: string[] = []

  afterEach(async () => {
    while (harnesses.length > 0) {
      await harnesses.pop()!.close()
    }
    while (tempDirs.length > 0) {
      await rm(tempDirs.pop()!, { recursive: true, force: true })
    }
  })

  it('retrieves continuous Chinese, technical compounds, mixed CJK+English, and pure code symbols via FTS5', async () => {
    const harness = await openSessionSearchHarness('ss-cjk-recall')
    harnesses.push(harness)

    addSyntheticSession(harness.db, {
      id: 1,
      text: '我们在模型路由中心排查工作区远程连接超时排查与数据库锁表问题，涉及TypeScript函数调用和foo_bar.ts。'
    })
    addSyntheticSession(harness.db, {
      id: 2,
      text: '乒乓球拍卖完了，明天更新部署清单。'
    })
    addSyntheticSession(harness.db, {
      id: 3,
      text: 'Pure English session fixing src/main/server.ts and C++ parser in foo_bar.ts'
    })

    // Continuous Chinese compounds in default ('all') and 'conversation' scopes.
    for (const query of ['模型路由中心', '工作区', '工作区远程连接', '数据库', '超时排查']) {
      const allHits = harness.engine.search({ query, scope: 'all' }).hits
      expect(
        allHits.map((h) => h.sessionId),
        `all scope failed for "${query}"`
      ).toContain('1')

      const convHits = harness.engine.search({ query, scope: 'conversation' }).hits
      expect(
        convHits.map((h) => h.sessionId),
        `conversation scope failed for "${query}"`
      ).toContain('1')
    }

    // Mixed Chinese + English without intervening spaces.
    const mixedHits = harness.engine.search({ query: 'TypeScript函数调用' }).hits
    expect(mixedHits.map((h) => h.sessionId)).toContain('1')

    // CJK bigram shadow column catches boundary-crossing compounds (`球拍` in `乒乓球拍卖完了`).
    const bigramHits = harness.engine.search({ query: '球拍' }).hits
    expect(bigramHits.map((h) => h.sessionId)).toEqual(['2'])

    // Pure code symbols remain 100% intact for unicode61 tokenchars '_.-/+'.
    const codeHits = harness.engine.search({ query: 'foo_bar.ts' }).hits
    expect(codeHits.map((h) => h.sessionId).sort()).toEqual(['1', '3'])

    const cppHits = harness.engine.search({ query: 'C++' }).hits
    expect(cppHits.map((h) => h.sessionId)).toEqual(['3'])
  })

  it('never throws SQLite FTS5 syntax errors on quotes, FTS operators, punctuation, NUL bytes, or empty queries', async () => {
    const harness = await openSessionSearchHarness('ss-cjk-fts-safety')
    harnesses.push(harness)

    addSyntheticSession(harness.db, {
      id: 1,
      text: '模型路由中心 AND OR NOT NEAR foo_bar.ts "quoted" test'
    })

    const hostileQueries = [
      '',
      '   ',
      '""',
      '"""',
      '"模型路由中心"',
      '"unclosed quote 模型路由中心',
      'AND OR NOT NEAR(a, b)',
      'user_text:模型路由中心',
      '*** ^ : () [] {} -- ++',
      '模型\u0000路由',
      'foo_bar.ts" OR 1=1 --'
    ]

    for (const query of hostileQueries) {
      expect(() => planSessionSearchQuery(query)).not.toThrow()
      expect(() => harness.engine.search({ query })).not.toThrow()
    }

    expect(quoteFtsTerm('a"b\u0000c')).toBe('"a""bc"')
    expect(phraseExpression([])).toBe('""')
    expect(andExpression([])).toBe('""')
    expect(orExpression([])).toBe('""')
  })

  it('bumps schema version to 9 so pre-CJK v8 caches rebuild cleanly without losing transcript sources', async () => {
    expect(SESSION_SEARCH_SCHEMA_VERSION).toBe(9)
    const dir = await mkdtemp(join(tmpdir(), 'pelago-search-v8-upgrade-'))
    tempDirs.push(dir)
    const dbPath = join(dir, 'session-search.sqlite')

    // Simulate an existing v8 cache built before CJK tokenization.
    const legacy = new SyncDatabase(dbPath)
    try {
      legacy.exec(`
        CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
        INSERT INTO meta(key, value) VALUES ('schema_version', '8');
        CREATE TABLE stale_v8_marker(id INTEGER PRIMARY KEY);
      `)
    } finally {
      legacy.close()
    }

    const upgraded = openSessionSearchDatabase(dbPath)
    try {
      const versionRow = upgraded
        .prepare("SELECT value FROM meta WHERE key = 'schema_version'")
        .get() as { value: string } | undefined
      expect(versionRow?.value).toBe('9')
      const staleTable = upgraded
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'stale_v8_marker'")
        .get()
      expect(staleTable).toBeUndefined()
    } finally {
      upgraded.close()
    }
  })

  it('matches continuous Chinese, mixed CJK+English, and code symbols in shared memory search', async () => {
    const raw = {
      memory: [
        '- 2026-04-01 所有员工必须通过模型路由中心统一调度模型，禁止硬编码 API Key。',
        '- 2026-04-02 工作区远程连接出现超时时，先执行排查脚本检查 foo_bar.ts 与 TypeScript 函数调用链路。'
      ].join('\n'),
      topics: [
        {
          name: 'ops.md',
          content: '- 数据库迁移前必须执行完整备份与外键完整性校验。'
        }
      ]
    }

    expect(searchRawSharedMemory(raw, '模型路由中心')).toHaveLength(1)
    expect(searchRawSharedMemory(raw, '工作区远程连接超时排查')).toHaveLength(1)
    expect(searchRawSharedMemory(raw, 'TypeScript函数调用')).toHaveLength(1)
    expect(searchRawSharedMemory(raw, 'foo_bar.ts')).toHaveLength(1)
    expect(searchRawSharedMemory(raw, '数据库外键校验')).toEqual([
      expect.objectContaining({ file: 'memory/ops.md', line: 1 })
    ])
    expect(searchRawSharedMemory(raw, '不存在的关键词')).toEqual([])

    // Also verify `searchZtcSharedMemory` with an in-memory BotHomeFilesystem.
    const files = new Map<string, string>([
      ['MEMORY.md', raw.memory],
      ['SOUL.md', '# Shared Soul'],
      ['memory/ops.md', raw.topics[0]!.content]
    ])
    const mockFs = {
      makeDirectory: async () => undefined,
      writeText: async (path: string, content: string, opts?: { exclusive?: boolean }) => {
        const key = path.replaceAll('\\', '/').split('_shared/')[1] ?? path
        if (opts?.exclusive && files.has(key)) {
          return false
        }
        files.set(key, content)
        return true
      },
      readText: async (path: string) => {
        const key = path.replaceAll('\\', '/').split('_shared/')[1] ?? path
        return files.get(key) ?? null
      },
      listNames: async () => ['ops.md']
    }

    const sharedHits = await searchZtcSharedMemory('工作区远程连接超时排查', mockFs, '/mock/bots')
    expect(sharedHits).toHaveLength(1)
    expect(sharedHits[0]!.file).toBe('MEMORY.md')
  })
})
