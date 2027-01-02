// Attack, boundary, and regression tests (>= 33 cases) for auto-carrying referenced files in handed-over work.
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getAppEnvironment,
  hasAppEnvironment,
  setAppEnvironment,
  type AppEnvironment
} from '../../../shared/app-lifecycle/app-environment'
import type { Bot } from '../../../shared/bot-types'
import {
  PELAGO_DELEGATION_MAX_SHARED_FILES,
  PELAGO_DELEGATION_MAX_SHARED_FILE_BYTES
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import { formatCliSkippedSharedFilesSuffix } from '../../../cli/bots/pelago-delegation-shared-files-cli'
import { dispatchCollabDelegation } from '../../pelago-direct/pelago-direct-collab-delegation-ops'
import { initDataPath } from '../../persistence/loading-store/user-data-path'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type * as RecipientRouting from '../../runtime/rpc/methods/orchestration/messaging/recipient-routing'
import {
  journals,
  sessionsOf
} from '../../runtime/rpc/methods/orchestration/messaging/bot-recipient.test-fixture'
import { buildPelagoDirectivePrompt } from './pelago-delegation-prompts'
import { PELAGO_DELEGATION_SHARED_FILES_CLEANUP_MS } from './pelago-delegation-shared-files-cleanup'
import { PelagoDelegationSupervisor, type PelagoSupervisorDeps } from './pelago-delegation-supervisor'
import { extractFileRefSpansFromText, rewriteTextFromStagedSharedFiles } from './pelago-handed-file-refs'
import { createOrgHandoffFixture } from './pelago-handoff-delegation.test-fixture'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PelagoOrgStore } from './pelago-org-store'
import { sweepExpiredPeerHandoffSharedFiles } from './pelago-peer-handoff-shared-files'

vi.mock(
  '../bot-session-tabs',
  async () =>
    (await import('../../runtime/rpc/methods/orchestration/messaging/bot-recipient.test-fixture'))
      .botSessionTabsMock
)
vi.mock(
  '../bot-chat-session',
  async () =>
    (await import('../../runtime/rpc/methods/orchestration/messaging/bot-recipient.test-fixture'))
      .botChatSessionMock
)
vi.mock(
  '../bot-chat-mail-hold',
  async () =>
    (await import('../../runtime/rpc/methods/orchestration/messaging/bot-recipient.test-fixture'))
      .botChatMailHoldMock
)
vi.mock(
  '../bot-chat-status-line',
  async () =>
    (await import('../../runtime/rpc/methods/orchestration/messaging/bot-recipient.test-fixture'))
      .botChatStatusLineMock
)
vi.mock(
  '../../runtime/rpc/methods/orchestration/messaging/recipient-routing',
  async (original) =>
    (
      await import('../../runtime/rpc/methods/orchestration/messaging/bot-recipient.test-fixture')
    ).recipientRoutingMock(await original<typeof RecipientRouting>())
)

const tempDirs: string[] = []
const cleanups: (() => void)[] = []
const savedEnv: { existed: boolean; env: AppEnvironment | null } = { existed: false, env: null }

function installTempAppEnv(root: string): string {
  savedEnv.existed = hasAppEnvironment()
  savedEnv.env = savedEnv.existed ? getAppEnvironment() : null
  const userData = join(root, '.orca')
  setAppEnvironment({
    getPath: (name) => (name === 'userData' ? userData : join(root, name)),
    getAppPath: () => root,
    getVersion: () => '0.0.0-test',
    isPackaged: () => false,
    onWillQuit: () => undefined,
    exit: () => undefined,
    getAppMetrics: () => []
  })
  initDataPath()
  return join(userData, 'bots')
}

afterEach(async () => {
  while (cleanups.length > 0) {
    cleanups.pop()?.()
  }
  if (savedEnv.existed && savedEnv.env) {
    setAppEnvironment(savedEnv.env)
    initDataPath()
    savedEnv.existed = false
    savedEnv.env = null
  }
  vi.restoreAllMocks()
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true }).catch(() => undefined)
  }
})

function makeBot(id: string, name: string, folder: string, org: Bot['org']): Bot {
  return {
    id,
    name,
    hostId: 'local',
    description: name,
    agent: 'pelago-direct',
    folder,
    folderWorkspaceId: `fw-${id}`,
    avatar: null,
    chatSessionId: null,
    paused: false,
    members: [],
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    slack: null,
    linear: null,
    github: null,
    org,
    createdAt: 1_000,
    updatedAt: 1_000
  }
}

async function createDispatchCarryHarness(
  bots: readonly Bot[],
  extraScopeFor?: (bot: Bot, botsRoot: string) => {
    readonlyAllowedDirs?: string[]
    writableAllowedDirs?: string[]
    subordinateHomes?: string[]
  }
) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pelago-carry-')))
  tempDirs.push(root)
  const botsRoot = join(root, '.orca', 'bots')
  for (const bot of bots) {
    await mkdir(join(botsRoot, bot.folder), { recursive: true })
  }
  const dbPath = join(root, 'pelago-org.sqlite')
  const store = PelagoOrgStore.open(dbPath)
  cleanups.push(() => store.dispose())

  let clock = 200_000
  let seq = 1
  const started: { bot: Bot; prompt: string; sessionId: string }[] = []
  const sentRework: { bot: Bot; sessionId: string | null; prompt: string }[] = []

  const deps: PelagoSupervisorDeps = {
    store: () => inProcessPelagoOrg(() => store),
    listBots: () => bots,
    readPolicy: async () => ({ policy: 'balanced', defaultTimeoutMinutes: 30 }),
    botsRoot,
    resolveIssuerReadScope: async (bot) => {
      const extra = extraScopeFor?.(bot, botsRoot) ?? {}
      return {
        launchDirectory: join(botsRoot, bot.folder),
        actsForOwner: true,
        readonlyAllowedDirs: extra.readonlyAllowedDirs ?? [],
        writableAllowedDirs: extra.writableAllowedDirs ?? [],
        subordinateHomes: extra.subordinateHomes ?? []
      }
    },
    startSubordinateSession: async (bot, prompt) => {
      const sessionId = `sess-${bot.id}-${seq++}`
      started.push({ bot, prompt, sessionId })
      return sessionId
    },
    sendToBotSession: async (bot, sessionId, prompt) => {
      sentRework.push({ bot, sessionId, prompt })
      return sessionId ?? 'sess-rework'
    },
    hasActiveWorkersForSession: () => false,
    emitEvent: async () => undefined,
    notifyChanged: () => undefined,
    now: () => clock
  }

  return {
    root,
    botsRoot,
    dbPath,
    store,
    supervisor: new PelagoDelegationSupervisor(deps),
    started,
    sentRework,
    setNow: (ms: number) => {
      clock = ms
    }
  }
}

describe('Part 1A: path extraction & rewriting edge cases', () => {
  it('1. extracts Windows mixed-slash Chinese + spaced paths followed immediately by Chinese punctuation', async () => {
    const text =
      '底稿：D:\\Desktop/pelago\\bots\\bot-3/received\\D-1\\2026 情人节 活动底稿 (终版).md，请按此做表。'
    const spans = await extractFileRefSpansFromText(text)
    expect(spans).toHaveLength(1)
    expect(spans[0]).toMatchObject({
      raw: 'D:\\Desktop/pelago\\bots\\bot-3/received\\D-1\\2026 情人节 活动底稿 (终版).md',
      kind: 'absolute',
      isOutputHint: false
    })
  })

  it('2. extracts POSIX paths with spaces, parentheses, Chinese, and trailing punctuation', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'pelago-scan-')))
    tempDirs.push(root)
    const f = join(root, '2026 情人节 方案 (终版).md')
    await writeFile(f, 'ok', 'utf8')
    const text = `请查看 ${f}，并参考完成！`
    const spans = await extractFileRefSpansFromText(text, {
      pathKind: async (c) => (c === f ? 'file' : 'missing')
    })
    expect(spans.map((s) => s.raw)).toEqual([f])
  })

  it('3. preserves surrounding backticks and quotes (`...`, "...", 「...」, 《...》) on rewrite', async () => {
    const text = '看 `D:\\bots\\a\\f.md` 和 「D:/bots/a/f.md」 以及 “D:\\bots\\a\\f.md”'
    const rewritten = rewriteTextFromStagedSharedFiles(text, [
      { name: 'f.md', path: 'D:\\bots\\b\\received\\D-1\\f.md', sizeBytes: 10, sourcePath: 'D:\\bots\\a\\f.md' }
    ])
    expect(rewritten).toBe(
      '看 `D:\\bots\\b\\received\\D-1\\f.md` 和 「D:\\bots\\b\\received\\D-1\\f.md」 以及 “D:\\bots\\b\\received\\D-1\\f.md”'
    )
  })

  it('4. ignores URLs, emails, and plain prose tokens (Node.js, v2.0, A/B, 2026/12/30)', async () => {
    const text = 'Visit https://example.com/a/b.md or email alice@company.com about Node.js v2.0 A/B 2026/12/30.'
    const spans = await extractFileRefSpansFromText(text)
    expect(spans).toEqual([])
  })

  it('5. detects Chinese and English output/deliverable cues on the same line', async () => {
    const text = [
      '交付文件：/tmp/shared/预算表.xlsx',
      '保存到：/tmp/bot/out.docx',
      'Deliverable: /tmp/shared/final.pdf',
      'Save to /tmp/bot/result.csv',
      '参考底稿：/tmp/bot/input.md'
    ].join('\n')
    const spans = await extractFileRefSpansFromText(text)
    expect(spans.map((s) => [s.raw, s.isOutputHint])).toEqual([
      ['/tmp/shared/预算表.xlsx', true],
      ['/tmp/bot/out.docx', true],
      ['/tmp/shared/final.pdf', true],
      ['/tmp/bot/result.csv', true],
      ['/tmp/bot/input.md', false]
    ])
  })

  it('6. extracts bare Chinese filename glued to Chinese prose without spaces when file exists in issuerHome', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'pelago-bare-')))
    tempDirs.push(root)
    await writeFile(join(root, '情人节活动底稿.md'), 'hi', 'utf8')
    const spans = await extractFileRefSpansFromText('请看情人节活动底稿.md，做好预算。', {
      issuerHome: root,
      issuerHomeFileNames: ['情人节活动底稿.md']
    })
    expect(spans.map((s) => s.raw)).toEqual(['情人节活动底稿.md'])
  })
})

describe('Part 1B: delegation dispatch, rework, retry, restart & security boundaries', () => {
  const chief = makeBot('chief', 'Chief', 'chief', { role: 'chief', managerBotId: null })
  const analyst = makeBot('analyst', 'Analyst', 'analyst', { role: 'member', managerBotId: 'chief' })
  const peer = makeBot('peer', 'Peer', 'peer', { role: 'member', managerBotId: 'chief' })

  it('7. auto-carries files named in title, body, and acceptanceCriteria; rewrites prompt only while keeping SQLite record unchanged', async () => {
    const h = await createDispatchCarryHarness([chief, analyst])
    const chiefHome = join(h.botsRoot, 'chief')
    const fTitle = join(chiefHome, 'brief.md')
    const fBody = join(chiefHome, 'received', 'D-0', '情人节活动底稿.md')
    const fCrit = join(chiefHome, 'rubric.txt')
    await mkdir(join(chiefHome, 'received', 'D-0'), { recursive: true })
    await writeFile(fTitle, 'title doc', 'utf8')
    await writeFile(fBody, 'valentine draft', 'utf8')
    await writeFile(fCrit, 'criteria doc', 'utf8')

    const del = await h.supervisor.dispatch({
      issuerBot: chief,
      toBot: 'Analyst',
      title: `Review ${fTitle}`,
      body: `底稿：${fBody}，请按此做表。`,
      acceptanceCriteria: `Check against ${fCrit}.`
    })

    expect(del.sharedFiles).toHaveLength(3)
    expect(del.skippedSharedFiles).toBeUndefined()
    // Issuer's stored SQLite record keeps the original paths untouched!
    const stored = h.store.getDelegation(del.delegationId)!
    expect(stored.title).toContain(fTitle)
    expect(stored.body).toContain(fBody)
    expect(stored.acceptanceCriteria).toContain(fCrit)
    // Prompt delivered to assignee has ALL 3 paths rewritten to assignee's `received/<delegationId>/`!
    const prompt = h.started[0]!.prompt
    expect(prompt).not.toContain(fTitle)
    expect(prompt).not.toContain(fBody)
    expect(prompt).not.toContain(fCrit)
    for (const sf of del.sharedFiles!) {
      expect(sf.path).toContain(join('analyst', 'received', del.delegationId))
      expect(prompt).toContain(sf.path)
    }
    expect(await readFile(del.sharedFiles![1]!.path, 'utf8')).toBe('valentine draft')
  })

  it('8. deduplicates repeated occurrences (mixed slashes + absolute + relative) into 1 copy and rewrites every occurrence', async () => {
    const h = await createDispatchCarryHarness([chief, analyst])
    const chiefHome = join(h.botsRoot, 'chief')
    await mkdir(join(chiefHome, 'sub'), { recursive: true })
    const abs = join(chiefHome, 'sub', 'plan.md')
    await writeFile(abs, 'plan body', 'utf8')
    const mixed = abs.replace('/sub/', '\\sub\\')
    const del = await h.supervisor.dispatch({
      issuerBot: chief,
      toBot: 'Analyst',
      title: 'Plan',
      body: `先看 ${abs}，再核对 sub/plan.md，最后核对 ${mixed}。`
    })
    expect(del.sharedFiles).toHaveLength(1)
    const stagedPath = del.sharedFiles![0]!.path
    const prompt = h.started[0]!.prompt
    // 3 occurrences in body + 1 in Shared Reference Files section = 4 total
    expect(prompt.split(stagedPath).length - 1).toBeGreaterThanOrEqual(4)
    expect(prompt).not.toContain(abs)
    expect(prompt).not.toContain('sub/plan.md')
  })

  it('9. does not copy twice when the same file is explicitly in sharedFiles and also named in body, only rewrites the path', async () => {
    const h = await createDispatchCarryHarness([chief, analyst])
    const chiefHome = join(h.botsRoot, 'chief')
    const f = join(chiefHome, 'facts.csv')
    await writeFile(f, 'a,b\n1,2\n', 'utf8')

    const del = await h.supervisor.dispatch({
      issuerBot: chief,
      toBot: 'Analyst',
      title: 'Facts',
      body: `Use ${f} directly.`,
      sharedFiles: [f]
    })
    expect(del.sharedFiles).toHaveLength(1)
    expect(h.started[0]!.prompt).toContain(del.sharedFiles![0]!.path)
    expect(h.started[0]!.prompt).not.toContain(f)
  })

  it('10. resolves same-basename collisions cleanly and rewrites each reference to its own staged copy', async () => {
    const h = await createDispatchCarryHarness([chief, analyst])
    const chiefHome = join(h.botsRoot, 'chief')
    await mkdir(join(chiefHome, 'dirA'), { recursive: true })
    await mkdir(join(chiefHome, 'dirB'), { recursive: true })
    const fA = join(chiefHome, 'dirA', 'report.md')
    const fB = join(chiefHome, 'dirB', 'report.md')
    await writeFile(fA, 'from A', 'utf8')
    await writeFile(fB, 'from B', 'utf8')

    const del = await h.supervisor.dispatch({
      issuerBot: chief,
      toBot: 'Analyst',
      title: 'Compare',
      body: `Compare ${fA} with ${fB}.`
    })
    expect(del.sharedFiles?.map((s) => s.name)).toEqual(['report.md', 'report-2.md'])
    expect(await readFile(del.sharedFiles![0]!.path, 'utf8')).toBe('from A')
    expect(await readFile(del.sharedFiles![1]!.path, 'utf8')).toBe('from B')
    expect(h.started[0]!.prompt).toContain(`Compare ${del.sharedFiles![0]!.path} with ${del.sharedFiles![1]!.path}.`)
  })

  it('11. carries Chinese + spaces filename followed by Chinese punctuation', async () => {
    const h = await createDispatchCarryHarness([chief, analyst])
    const chiefHome = join(h.botsRoot, 'chief')
    const f = join(chiefHome, '2026 情人节 活动底稿.md')
    await writeFile(f, 'spaced chinese', 'utf8')

    const del = await h.supervisor.dispatch({
      issuerBot: chief,
      toBot: 'Analyst',
      title: 'Spaced',
      body: `请参考 ${f}，生成预算表！`
    })
    expect(del.sharedFiles).toHaveLength(1)
    expect(h.started[0]!.prompt).toContain(`请参考 ${del.sharedFiles![0]!.path}，生成预算表！`)
  })

  it.each([
    ['12. assignee own home file', 'own'],
    ['13. shared deliverable workspace file', 'shared'],
    ['14. department directory file', 'dept'],
    ['15. registered project file', 'project'],
    ['16. subordinate home file when assignee is superior', 'subordinate']
  ] as const)('%s is NOT copied or rewritten', async (_label, kind) => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'pelago-already-read-')))
    tempDirs.push(root)
    const projectDir = join(root, 'registered-project')
    await mkdir(projectDir, { recursive: true })
    const superior = makeBot('sup', 'Superior', 'sup', { role: 'lead', managerBotId: 'chief' })
    const sub = makeBot('sub', 'Sub', 'sub', { role: 'member', managerBotId: 'sup' })
    const h = await createDispatchCarryHarness([chief, analyst, superior, sub], (bot, botsRoot) => {
      const sharedDir = join(botsRoot, '_shared', 'deliverables')
      const deptDir = join(botsRoot, '_departments', 'ops', 'deliverables')
      return {
        writableAllowedDirs: [sharedDir],
        readonlyAllowedDirs: [
          sharedDir,
          deptDir,
          projectDir,
          ...(bot.id === 'chief' ? [join(botsRoot, 'analyst')] : []),
          ...(bot.id === 'sup' ? [join(botsRoot, 'sub')] : [])
        ],
        subordinateHomes:
          bot.id === 'chief'
            ? [join(botsRoot, 'analyst')]
            : bot.id === 'sup'
              ? [join(botsRoot, 'sub')]
              : []
      }
    })
    const sharedDir = join(h.botsRoot, '_shared', 'deliverables')
    const deptDir = join(h.botsRoot, '_departments', 'ops', 'deliverables')
    await mkdir(sharedDir, { recursive: true })
    await mkdir(deptDir, { recursive: true })

    if (kind === 'subordinate') {
      const subFile = join(h.botsRoot, 'sub', 'work.md')
      await writeFile(subFile, 'sub work', 'utf8')
      const del = await h.supervisor.dispatch({
        issuerBot: chief,
        toBot: 'Superior',
        title: 'Inspect subordinate',
        body: `Review ${subFile}.`
      })
      expect(del.sharedFiles).toBeUndefined()
      expect(del.skippedSharedFiles).toBeUndefined()
      expect(h.started[0]!.prompt).toContain(subFile)
      return
    }

    const fileByKind: Record<'own' | 'shared' | 'dept' | 'project', string> = {
      own: join(h.botsRoot, 'analyst', 'own.md'),
      shared: join(sharedDir, 'shared.md'),
      dept: join(deptDir, 'dept.md'),
      project: join(projectDir, 'spec.md')
    }
    const targetPath = fileByKind[kind]
    await writeFile(targetPath, kind, 'utf8')
    const del = await h.supervisor.dispatch({
      issuerBot: chief,
      toBot: 'Analyst',
      title: 'Already readable',
      body: `Read ${targetPath}.`
    })
    expect(del.sharedFiles).toBeUndefined()
    expect(del.skippedSharedFiles).toBeUndefined()
    expect(h.started[0]!.prompt).toContain(targetPath)
  })

  it('17. leaves deliverable output paths (nonexistent or in writable shared dir) untouched with zero warnings', async () => {
    const h = await createDispatchCarryHarness([chief, analyst], (_bot, botsRoot) => {
      const sharedDir = join(botsRoot, '_shared', 'deliverables')
      return { writableAllowedDirs: [sharedDir], readonlyAllowedDirs: [sharedDir] }
    })
    const sharedDir = join(h.botsRoot, '_shared', 'deliverables')
    await mkdir(sharedDir, { recursive: true })
    const out1 = join(sharedDir, '预算表.xlsx')
    const out2 = join(h.botsRoot, 'chief', 'draft-out.docx')
    const body = `交付文件：${out1}\n保存到：${out2}`
    const del = await h.supervisor.dispatch({
      issuerBot: chief,
      toBot: 'Analyst',
      title: 'Outputs',
      body
    })
    expect(del.sharedFiles).toBeUndefined()
    expect(del.skippedSharedFiles).toBeUndefined()
    expect(h.started[0]!.prompt).toContain(out1)
    expect(h.started[0]!.prompt).toContain(out2)
  })

  it('18. never copies directories and produces no error or warning for folder paths', async () => {
    const h = await createDispatchCarryHarness([chief, analyst])
    const subDir = join(h.botsRoot, 'chief', 'received', 'D-10')
    await mkdir(subDir, { recursive: true })
    await writeFile(join(subDir, 'inside.md'), 'not named', 'utf8')
    const del = await h.supervisor.dispatch({
      issuerBot: chief,
      toBot: 'Analyst',
      title: 'Folder only',
      body: `工作目录参考：${subDir}。`
    })
    expect(del.sharedFiles).toBeUndefined()
    expect(del.skippedSharedFiles).toBeUndefined()
  })

  it.each([
    ['19. fabricated missing path', 'missing'],
    ['20. peer bot private file', 'peer'],
    ['21. secret .env file', 'env'],
    ['22. secret server.pem file', 'pem'],
    ['23. identity SOUL.md / bot.json / MEMORY.md / memory/*', 'identity'],
    ['24. symlink to peer file', 'symlink'],
    ['25. file exceeding 20 MB cap', 'huge']
  ] as const)('%s is skipped with reason without aborting dispatch', async (_label, kind) => {
    const h = await createDispatchCarryHarness([chief, analyst, peer])
    const chiefHome = join(h.botsRoot, 'chief')
    const peerHome = join(h.botsRoot, 'peer')
    await mkdir(join(chiefHome, 'memory'), { recursive: true })
    const okFile = join(chiefHome, 'good.md')
    await writeFile(okFile, 'good content', 'utf8')
    const peerFile = join(peerHome, 'private.md')
    await writeFile(peerFile, 'peer only', 'utf8')

    let badRefs: string[] = []
    if (kind === 'missing') {
      badRefs = [join(chiefHome, 'fabricated.md')]
    } else if (kind === 'peer') {
      badRefs = [peerFile]
    } else if (kind === 'env') {
      const p = join(chiefHome, '.env')
      await writeFile(p, ['API', 'TOKEN=123'].join('_'), 'utf8')
      badRefs = [p]
    } else if (kind === 'pem') {
      const p = join(chiefHome, 'server.pem')
      await writeFile(p, 'cert placeholder', 'utf8')
      badRefs = [p]
    } else if (kind === 'identity') {
      for (const name of ['SOUL.md', 'AGENTS.md', 'CLAUDE.md', 'MEMORY.md', 'USER.md', 'bot.json', 'memory/today.md']) {
        await writeFile(join(chiefHome, name), name, 'utf8')
      }
      badRefs = ['SOUL.md', 'bot.json', 'MEMORY.md', 'memory/today.md']
    } else if (kind === 'symlink') {
      const symPath = join(chiefHome, 'link.md')
      try {
        await symlink(peerFile, symPath)
        badRefs = [symPath]
      } catch {
        return
      }
    } else if (kind === 'huge') {
      const hugeFile = join(chiefHome, 'huge.bin')
      await writeFile(hugeFile, Buffer.alloc(PELAGO_DELEGATION_MAX_SHARED_FILE_BYTES + 1))
      badRefs = [hugeFile]
    }

    const del = await h.supervisor.dispatch({
      issuerBot: chief,
      toBot: 'Analyst',
      title: `Guard ${kind}`,
      body: `Good: ${okFile}\nBlocked: ${badRefs.join(', ')}`
    })
    expect(del.status).toBe('in_progress')
    expect(del.sharedFiles?.map((f) => f.name)).toEqual(['good.md'])
    const skippedPaths = del.skippedSharedFiles?.map((s) => s.path) ?? []
    for (const ref of badRefs) {
      expect(skippedPaths).toContain(ref)
    }
    expect(formatCliSkippedSharedFilesSuffix(del)).toContain('not attached')
  })

  it('26. enforces total 5-file cap across explicit sharedFiles + auto-carried files without failing dispatch', async () => {
    const h = await createDispatchCarryHarness([chief, analyst])
    const chiefHome = join(h.botsRoot, 'chief')
    const files: string[] = []
    for (let i = 1; i <= PELAGO_DELEGATION_MAX_SHARED_FILES + 2; i += 1) {
      const p = join(chiefHome, `doc${i}.md`)
      await writeFile(p, `v${i}`, 'utf8')
      files.push(p)
    }
    const del = await h.supervisor.dispatch({
      issuerBot: chief,
      toBot: 'Analyst',
      title: 'Cap check',
      body: `Files: ${files.slice(2).join(', ')}`,
      sharedFiles: files.slice(0, 2)
    })
    expect(del.sharedFiles).toHaveLength(PELAGO_DELEGATION_MAX_SHARED_FILES)
    expect(del.skippedSharedFiles).toHaveLength(2)
    expect(del.skippedSharedFiles![0]!.reason).toMatch(/5-file limit/i)
  })

  it('27. rework reuses already-staged file without duplicating, stages newly mentioned file, rewrites rework prompt, and keeps SQLite feedback original', async () => {
    const h = await createDispatchCarryHarness([chief, analyst])
    const chiefHome = join(h.botsRoot, 'chief')
    const f1 = join(chiefHome, 'v1.md')
    const f2 = join(chiefHome, 'v2.md')
    await writeFile(f1, 'v1 data', 'utf8')
    await writeFile(f2, 'v2 data', 'utf8')

    const del = await h.supervisor.dispatch({
      issuerBot: chief,
      toBot: 'Analyst',
      title: 'Draft',
      body: `Use ${f1}.`
    })
    await h.supervisor.report({ callerBot: analyst, delegationId: del.delegationId, summary: 'done v1' })
    const origFeedback = `Re-check ${f1} and also compare ${f2}, ignore ${join(chiefHome, 'SOUL.md')}.`
    await writeFile(join(chiefHome, 'SOUL.md'), 'soul', 'utf8')

    const rejected = await h.supervisor.actOnDelegation({
      callerBot: chief,
      delegationId: del.delegationId,
      action: 'reject',
      feedback: origFeedback
    })
    expect(rejected.sharedFiles).toHaveLength(2)
    expect(rejected.sharedFiles!.map((f) => f.name)).toEqual(['v1.md', 'v2.md'])
    expect(rejected.skippedSharedFiles).toHaveLength(1)
    expect(h.store.getDelegation(del.delegationId)!.feedback).toBe(origFeedback)
    const reworkPrompt = h.sentRework.at(-1)!.prompt
    expect(reworkPrompt).toContain(rejected.sharedFiles![0]!.path)
    expect(reworkPrompt).toContain(rejected.sharedFiles![1]!.path)
    expect(reworkPrompt).not.toContain(f1)
    expect(reworkPrompt).not.toContain(f2)
  })

  it('28. restart & retry re-render directive prompts with rewritten staged paths from SQLite sourcePath', async () => {
    const h = await createDispatchCarryHarness([chief, analyst])
    const chiefHome = join(h.botsRoot, 'chief')
    const f1 = join(chiefHome, 'alpha.md')
    await writeFile(f1, 'alpha', 'utf8')

    const del = await h.supervisor.dispatch({
      issuerBot: chief,
      toBot: 'Analyst',
      title: 'Restart test',
      body: `Check ${f1} and alpha.md.`
    })
    // Reopen SQLite from disk to simulate a full process restart.
    const reopened = PelagoOrgStore.open(h.dbPath)
    cleanups.push(() => reopened.dispose())
    const reloaded = reopened.getDelegation(del.delegationId)!
    expect(reloaded.body).toBe(`Check ${f1} and alpha.md.`)
    expect(reloaded.sharedFiles?.[0]?.sourcePath).toBeTruthy()
    const rebuiltPrompt = buildPelagoDirectivePrompt(reloaded, chief, {
      useNativeCollabTools: true,
      issuerHome: chiefHome
    })
    expect(rebuiltPrompt).not.toContain(f1)
    expect(rebuiltPrompt).not.toContain('and alpha.md.')
    expect(rebuiltPrompt).toContain(reloaded.sharedFiles![0]!.path)
  })

  it('29. Direct delegation_dispatch surfaces skippedSharedFiles and note in tool output', async () => {
    const h = await createDispatchCarryHarness([chief, analyst])
    const chiefHome = join(h.botsRoot, 'chief')
    await writeFile(join(chiefHome, 'ok.md'), 'ok', 'utf8')
    await writeFile(join(chiefHome, 'MEMORY.md'), 'mem', 'utf8')
    const fakeRuntime = {
      pelagoOrg: { supervisor: h.supervisor, armStallWatchdog: () => undefined }
    } as unknown as OrcaRuntimeService

    const res = await dispatchCollabDelegation(fakeRuntime, chief, 'sess-chief', {
      toBot: 'Analyst',
      title: 'Direct dispatch',
      body: `Read ${join(chiefHome, 'ok.md')} and MEMORY.md`
    })
    expect(res.ok).toBe(true)
    expect((res.sharedFiles as unknown[]).length).toBe(1)
    expect((res.skippedSharedFiles as { path: string }[])[0]!.path).toBe('MEMORY.md')
    expect(String(res.note)).toContain('MEMORY.md')
    expect(String(res.theirs)).toContain('do not look it up or make it yourself as well')
  })

  it('30. owner (issuerBot=null) dispatch carries external absolute file while still blocking secrets and identity files', async () => {
    const h = await createDispatchCarryHarness([chief, analyst])
    const extFile = join(h.root, 'owner-brief.md')
    const extSecret = join(h.root, '.env')
    await writeFile(extFile, 'owner brief', 'utf8')
    await writeFile(extSecret, ['TOK', 'EN=1'].join('_'), 'utf8')

    const del = await h.supervisor.dispatch({
      issuerBot: null,
      toBot: 'Analyst',
      title: 'Owner task',
      body: `See ${extFile} and ignore ${extSecret}.`
    })
    expect(del.sharedFiles).toHaveLength(1)
    expect(del.sharedFiles![0]!.name).toBe('owner-brief.md')
    expect(del.skippedSharedFiles?.map((s) => s.path)).toEqual([extSecret])
    expect(h.started[0]!.prompt).toContain(del.sharedFiles![0]!.path)
  })
})

describe('Part 1C: peer handoffs (received/<messageId>/, dedupe, rollback, non-owner fence, 7-day cleanup)', () => {
  it('31. peer handoff copies file to <target>/received/<messageId>/, rewrites mail, reports skipped files, and keeps question mail untouched', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'pelago-peer-handoff-')))
    tempDirs.push(root)
    const botsRoot = installTempAppEnv(root)
    const f = createOrgHandoffFixture(cleanups)
    const opsHome = join(botsRoot, f.opsLead.folder)
    const finHome = join(botsRoot, f.finLead.folder)
    await mkdir(join(opsHome, 'received', 'D-99'), { recursive: true })
    await mkdir(finHome, { recursive: true })
    const draftPath = join(opsHome, 'received', 'D-99', '活动底稿.md')
    await writeFile(draftPath, 'campaign facts', 'utf8')
    await writeFile(join(opsHome, 'SOUL.md'), 'ops soul', 'utf8')
    // Seed an active user turn in OpsLead's journal so sendKey deduplication is active.
    journals[f.opsLead.chatSessionId!] = [
      {
        itemId: 'turn-peer-1',
        body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'hand over budget' }] }
      } as never
    ]

    // Peer handoff via CLI RPC (`orchestration.send --type handoff`)
    const receipt = (await f.viaCliRpc(f.opsLead.chatSessionId!, {
      to: 'bot:FinLead',
      type: 'handoff',
      subject: `核算 ${draftPath}`,
      body: `底稿：${draftPath}，顺便跳过 SOUL.md。`
    })) as {
      message: { id: string; subject: string; body: string }
      next: string
      sharedFiles?: { name: string; path: string }[]
      skippedSharedFiles?: { path: string; reason: string }[]
    }

    expect(receipt.sharedFiles).toHaveLength(1)
    const stagedPath = receipt.sharedFiles![0]!.path
    expect(stagedPath).toContain(join('fin-lead', 'received', receipt.message.id))
    expect(await readFile(stagedPath, 'utf8')).toBe('campaign facts')
    const delivered = f.db.getMessageById(receipt.message.id)!
    expect(delivered.subject).toBe(`核算 ${stagedPath}`)
    expect(delivered.body).toBe(`底稿：${stagedPath}，顺便跳过 SOUL.md。`)
    expect(receipt.skippedSharedFiles?.map((s) => s.path)).toEqual(['SOUL.md'])
    expect(receipt.next).toContain('SOUL.md')

    // Duplicate send does NOT copy again!
    const dup = (await f.viaCliRpc(f.opsLead.chatSessionId!, {
      to: 'bot:FinLead',
      type: 'handoff',
      subject: `核算 ${draftPath}`,
      body: `底稿：${draftPath}，顺便跳过 SOUL.md。`
    })) as { duplicate?: boolean; message?: { id: string } }
    expect(dup.duplicate).toBe(true)
    expect(dup.message?.id).toBe(receipt.message.id)

    // Peer `question` does NOT auto-copy files!
    const qReceipt = (await f.viaCliRpc(f.opsLead.chatSessionId!, {
      to: 'bot:FinLead',
      type: 'question',
      subject: 'Question',
      body: `Just asking about ${draftPath}`
    })) as { message: { id: string; body: string }; sharedFiles?: unknown[] }
    expect(qReceipt.sharedFiles).toBeUndefined()
    expect(qReceipt.message.body).toContain(draftPath)
  })

  it('32. peer handoff 7-day cleanup deletes ONLY Pelago-copied files, preserving employee files in received/<messageId>/', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'pelago-peer-clean-')))
    tempDirs.push(root)
    const botsRoot = installTempAppEnv(root)
    const f = createOrgHandoffFixture(cleanups)
    const opsHome = join(botsRoot, f.opsLead.folder)
    const finHome = join(botsRoot, f.finLead.folder)
    await mkdir(opsHome, { recursive: true })
    await mkdir(finHome, { recursive: true })
    const src = join(opsHome, 'budget.csv')
    await writeFile(src, 'item,cost\na,10\n', 'utf8')

    const res = (await f.viaDirect(f.opsLead, f.opsLead.chatSessionId!, {
      toBot: 'FinLead',
      kind: 'handoff',
      subject: 'Budget handoff',
      body: `Data: ${src}`
    })) as { sharedFiles?: { path: string }[]; receipt: { message: { id: string } } }

    const msgId = res.receipt.message.id
    const stagedPath = res.sharedFiles![0]!.path
    expect(await readFile(stagedPath, 'utf8')).toBe('item,cost\na,10\n')

    // Employee creates their own note right inside `received/<messageId>/`.
    const employeeNote = join(finHome, 'received', msgId, 'my-notes.md')
    await writeFile(employeeNote, 'keep my notes', 'utf8')

    // Record outcome (answered) and test before vs after 7 days.
    f.db.recordBotAnswer(msgId)
    const now = Date.now()
    expect(await sweepExpiredPeerHandoffSharedFiles(f.db, botsRoot, now + PELAGO_DELEGATION_SHARED_FILES_CLEANUP_MS - 60_000)).toBe(0)
    expect(await readFile(stagedPath, 'utf8')).toBe('item,cost\na,10\n')

    expect(await sweepExpiredPeerHandoffSharedFiles(f.db, botsRoot, now + PELAGO_DELEGATION_SHARED_FILES_CLEANUP_MS + 60_000)).toBe(1)
    await expect(lstat(stagedPath)).rejects.toThrow()
    expect(await readFile(employeeNote, 'utf8')).toBe('keep my notes')
    // Second sweep is a no-op.
    expect(await sweepExpiredPeerHandoffSharedFiles(f.db, botsRoot, now + PELAGO_DELEGATION_SHARED_FILES_CLEANUP_MS + 120_000)).toBe(0)
  })

  it('33. blocks auto-carrying private files on external non-owner peer handoffs', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'pelago-peer-ext-')))
    tempDirs.push(root)
    const botsRoot = installTempAppEnv(root)
    const f = createOrgHandoffFixture(cleanups)
    const opsHome = join(botsRoot, f.opsLead.folder)
    const finHome = join(botsRoot, f.finLead.folder)
    await mkdir(opsHome, { recursive: true })
    await mkdir(finHome, { recursive: true })
    const secretDraft = join(opsHome, 'internal.md')
    await writeFile(secretDraft, 'internal', 'utf8')

    const extSession = '50000000-0000-4000-8000-000000000077'
    sessionsOf[f.opsLead.id]!.push(extSession)
    f.db.recordBotConversationActsFor(extSession, {
      actsFor: [{ kind: 'person', source: 'slack', userId: 'U1', name: 'Guest', workspaceId: null, role: 'member' }]
    })
    journals[extSession] = []

    const res = (await f.viaCliRpc(extSession, {
      to: 'bot:FinLead',
      type: 'handoff',
      subject: 'External handoff',
      body: `Please check ${secretDraft}`
    })) as { message: { body: string }; sharedFiles?: unknown[] }
    expect(res.sharedFiles).toBeUndefined()
    expect(res.message.body).toContain(secretDraft)
  })

  it('34. promoted subordinate handoff carries files and surfaces skipped files in HandoffDelegationReceipt', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'pelago-promoted-carry-')))
    tempDirs.push(root)
    const botsRoot = installTempAppEnv(root)
    const f = createOrgHandoffFixture(cleanups)
    const opsHome = join(botsRoot, f.opsLead.folder)
    const subHome = join(botsRoot, f.opsSub.folder)
    await mkdir(opsHome, { recursive: true })
    await mkdir(subHome, { recursive: true })
    const src = join(opsHome, 'plan.md')
    await writeFile(src, 'ops plan', 'utf8')
    await writeFile(join(opsHome, 'SOUL.md'), 'ops soul', 'utf8')

    const res = (await f.viaDirect(f.opsLead, f.opsLead.chatSessionId!, {
      toBot: 'OpsSub',
      kind: 'handoff',
      subject: 'Execute plan',
      body: `Read ${src} and skip SOUL.md.`
    })) as {
      promotedToDelegation?: boolean
      delegationId?: string
      sharedFiles?: { path: string }[]
      skippedSharedFiles?: { path: string }[]
      next?: string
    }
    expect(res.promotedToDelegation).toBe(true)
    expect(res.sharedFiles).toHaveLength(1)
    expect(res.skippedSharedFiles?.map((s) => s.path)).toEqual(['SOUL.md'])
    expect(res.next).toContain('SOUL.md')
    expect(f.started[0]!.prompt).toContain(res.sharedFiles![0]!.path)
    expect(f.started[0]!.prompt).not.toContain(src)
  })
})
