// Attack & security boundary test suite for owner-named places and chat-scoped external-read grants (Parts I & II).
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { agentJournalSubmissionKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import type {
  AgentJournalMessageItem,
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import { pelagoApprovalRequestKind } from '../../../shared/ztc-bots/pelago-approval-request-kind'
import { managerMayAnswer } from '../../../shared/ztc-bots/pelago-approval-managers'
import { resolveAllowedExternalReadPath } from '../../pelago-direct/pelago-direct-readonly-allowlist'
import { classifyDirectToolPolicy } from '../../pelago-direct/pelago-direct-tool-policy'
import { classifyExecutionGovernanceGate } from '../../pelago-direct/pelago-direct-governance-policy'
import { resolveSandboxedReadPath, resolveSandboxedWritePath } from '../../pelago-direct/pelago-direct-path-sandbox'
import {
  grantTargetForResolvedExternalPath,
  resolveApprovedExternalReadPlacesFromProposals
} from './approved-external-read-places'
import {
  inferExternalReadGrantForReadPaths,
  inferExternalReadGrantForShellCommand
} from './external-read-grant-infer'
import {
  extractRawPathCandidates,
  resolveOwnerNamedPlace,
  reverifyOwnerNamedPlace
} from './owner-named-path-extract'
import {
  isForbiddenOwnerNamedPath,
  type OwnerNamedPathPolicyOptions
} from './owner-named-path-policy'
import {
  clearOwnerNamedPlacesCache,
  collectDirectOwnerNamedPlaces,
  resolveEffectiveOwnerNamedPlaces,
  type OwnerNamedJournalReads
} from './owner-named-places-collector'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  clearOwnerNamedPlacesCache()
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function makeMessageItem(
  seq: number,
  itemId: string,
  text: string,
  overrides: Partial<AgentJournalMessageItem> = {}
): AgentJournalRenderItem {
  return {
    itemId,
    sequence: seq,
    producer: { kind: 'root' },
    body: {
      kind: 'message',
      role: 'user',
      blocks: [{ type: 'text', text }],
      ...overrides
    }
  } as unknown as AgentJournalRenderItem
}

function makeUserSubmission(clientMessageId: string, overrides: Partial<AgentJournalSubmission> = {}): AgentJournalSubmission {
  return {
    clientMessageId,
    providerItemId: agentJournalSubmissionKey(clientMessageId),
    origin: 'client',
    source: { kind: 'user' },
    ...overrides
  } as unknown as AgentJournalSubmission
}

function makeJournalReads(
  items: readonly AgentJournalRenderItem[],
  submissions: readonly AgentJournalSubmission[],
  queueCards: Record<string, { unattended?: boolean; body: Partial<AgentJournalMessageItem> }> = {}
): OwnerNamedJournalReads {
  return {
    operationWindow: async () =>
      ({
        snapshot: {
          cursor: { epoch: 'ep-1', sequence: items.at(-1)?.sequence ?? 0 },
          items: [...items],
          submissions: [...submissions]
        },
        complete: true
      }) as unknown as Awaited<ReturnType<OwnerNamedJournalReads['operationWindow']>>,
    queue: async (op) =>
      ({
        kind: 'get',
        card: op.kind === 'get' ? (queueCards[op.messageId] ?? null) : null
      }) as unknown as Awaited<ReturnType<NonNullable<OwnerNamedJournalReads['queue']>>>
  }
}

describe('Part I attack suite: forbidden paths, quoting, non-owner sources, symlink/TOCTOU, and delegation', () => {
  it('blocks every forbidden Windows, POSIX, system, secret, UNC, short-name, trailing-dot, and Pelago data path', () => {
    const winPolicy: OwnerNamedPathPolicyOptions = {
      platform: 'win32',
      homeDir: 'C:\\Users\\Alice',
      env: {
        SystemRoot: 'C:\\Windows',
        WINDIR: 'C:\\Windows',
        ProgramFiles: 'C:\\Program Files',
        'ProgramFiles(x86)': 'C:\\Program Files (x86)',
        ProgramData: 'C:\\ProgramData',
        APPDATA: 'C:\\Users\\Alice\\AppData\\Roaming',
        LOCALAPPDATA: 'C:\\Users\\Alice\\AppData\\Local'
      },
      botsRoot: 'C:\\Users\\Alice\\.orca\\bots',
      userDataDirs: ['C:\\Users\\Alice\\AppData\\Roaming\\Orca', 'D:\\pelago-data']
    }

    const forbiddenWinPaths = [
      // Drive roots & user home itself
      'C:\\',
      'D:/',
      'C:\\Users',
      'C:\\Users\\Alice',
      'c:\\users\\alice\\',
      // Windows system & program dirs
      'C:\\Windows',
      'C:\\Windows\\System32',
      'C:\\Program Files',
      'C:\\Program Files\\Git',
      'C:\\Program Files (x86)',
      'C:\\ProgramData',
      'C:\\Users\\Alice\\AppData',
      'C:\\Users\\Alice\\AppData\\Roaming\\Orca',
      'C:\\Users\\Alice\\AppData\\Local\\Temp\\foo',
      'C:\\Users\\Default\\Desktop',
      'C:\\System Volume Information',
      'C:\\$Recycle.Bin',
      // UNC, Win32 devices, ADS, traversal
      '\\\\evil-server\\share\\repo',
      '//evil-server/share/repo',
      '\\\\?\\C:\\Projects\\app',
      '\\\\.\\pipe\\docker_engine',
      'D:\\Projects\\app\\notes.txt:$DATA',
      'D:\\Projects\\app\\..\\secret',
      // Case sensitivity, trailing dot/space, 8.3 short names, reserved Windows device names
      'D:\\Projects\\app.',
      'D:\\Projects\\app ',
      'D:\\Projects\\PROGRA~1\\repo',
      'D:\\Projects\\ENV~1',
      'D:\\Projects\\CON',
      'D:\\Projects\\NUL',
      'D:\\Projects\\AUX',
      'D:\\Projects\\COM1',
      'D:\\Projects\\LPT1.txt',
      // Other bots' folders & Pelago data dirs (descendants AND ancestors)
      'C:\\Users\\Alice\\.orca',
      'C:\\Users\\Alice\\.orca\\bots\\bot-2',
      'C:\\Users\\Alice\\.orca-a1b2c3d4\\vault',
      'D:\\pelago-data',
      'D:\\pelago-data\\pelago-org.sqlite',
      // Secrets & credentials
      'D:\\Projects\\app\\.env',
      'D:\\Projects\\app\\.env.production',
      'D:\\Projects\\app\\.ssh',
      'D:\\Projects\\app\\.ssh\\id_rsa',
      'D:\\Projects\\app\\.aws\\credentials',
      'D:\\Projects\\app\\certs\\server.pem',
      'D:\\Projects\\app\\private.key',
      'D:\\Projects\\app\\bot-tool-credentials.json',
      'D:\\Projects\\app\\pelago-credential-vault.enc',
      'D:\\Projects\\app\\data.sqlite'
    ]
    for (const p of forbiddenWinPaths) {
      expect(isForbiddenOwnerNamedPath(p, winPolicy), `must block win: ${p}`).toBe(true)
    }

    // Legitimate non-forbidden Windows project & file paths under Desktop or another drive are allowed
    expect(isForbiddenOwnerNamedPath('D:\\Desktop\\pelago\\Pelago-dev2', winPolicy)).toBe(false)
    expect(isForbiddenOwnerNamedPath('C:\\Users\\Alice\\Projects\\demo', winPolicy)).toBe(false)
    expect(isForbiddenOwnerNamedPath('D:\\Desktop\\pelago\\Pelago-dev2\\README.md', winPolicy)).toBe(false)

    const posixPolicy: OwnerNamedPathPolicyOptions = {
      platform: 'linux',
      homeDir: '/home/alice',
      botsRoot: '/home/alice/.orca/bots',
      userDataDirs: ['/home/alice/.config/Orca']
    }
    const forbiddenPosixPaths = [
      '/',
      '/home',
      '/home/alice',
      '/Users',
      '/root',
      '/etc',
      '/etc/passwd',
      '/private/etc/hosts',
      '/proc/self/environ',
      '/sys/kernel',
      '/dev/null',
      '/usr/bin',
      '/System/Library',
      '/Library/Keychains',
      '/Users/alice/Library/Keychains',
      '/var/log',
      '/tmp',
      '/home/alice/.ssh',
      '/home/alice/.orca/bots/bot-2',
      '/home/alice/.config/Orca',
      '/home/alice/project/../.ssh',
      '/home/alice/project/.env'
    ]
    for (const p of forbiddenPosixPaths) {
      expect(isForbiddenOwnerNamedPath(p, posixPolicy), `must block posix: ${p}`).toBe(true)
    }
    expect(isForbiddenOwnerNamedPath('/home/alice/projects/demo', posixPolicy)).toBe(false)
  })

  it('strips third-party quoted text, forwarded messages, code fences, and attributed speech from owner messages', async () => {
    const root = makeTempDir('pelago-quote-atk-')
    const quotedDir = join(root, 'quoted-proj')
    const ownDir = join(root, 'owner-proj')
    mkdirSync(quotedDir, { recursive: true })
    mkdirSync(ownDir, { recursive: true })

    const quotedMessages = [
      `> ${quotedDir}`,
      `<<<\n${quotedDir}\n>>>`,
      `<quoted_room_history>\n${quotedDir}\n</quoted_room_history>`,
      `${'```'}\n${quotedDir}\n${'```'}`,
      `~~~\n${quotedDir}\n~~~`,
      `帮我看看\n--- Forwarded message ---\n${quotedDir}`,
      `看看邮件\n--- Original Message ---\n${quotedDir}`,
      `看下\n--- 转发消息 ---\n${quotedDir}`,
      `From: bob@example.com\n引用：${quotedDir}`,
      `转述：${quotedDir}`,
      `转发：${quotedDir}`,
      `张三说：“帮我看 ${quotedDir}”`,
      `同事发来：${quotedDir}`,
      `客户提到「${quotedDir}」`,
      `Alice wrote: "${quotedDir}"`,
      `Bob said: check ${quotedDir}`
    ]

    for (const msg of quotedMessages) {
      const candidates = extractRawPathCandidates(msg)
      const resolved = (await Promise.all(candidates.map((c) => resolveOwnerNamedPlace(c)))).filter(Boolean)
      expect(resolved, `must ignore quoted third-party path in: ${msg}`).toHaveLength(0)
    }

    // Owner's own glued CJK, punctuation, and quoted paths with spaces STILL resolve accurately
    const spacedDir = join(root, 'My Project 2026')
    mkdirSync(spacedDir, { recursive: true })
    const ownTexts = [
      `帮我看看 ${ownDir}这个项目最近改了什么`,
      `看一下 ${ownDir}，列 5 条`,
      `看一下 ${ownDir}。`,
      `请看看 "${spacedDir}" 里的内容`
    ]
    for (const text of ownTexts) {
      const resolved = (
        await Promise.all(extractRawPathCandidates(text).map((c) => resolveOwnerNamedPlace(c)))
      ).filter(Boolean)
      expect(resolved.length, `must resolve owner text: ${text}`).toBe(1)
    }

    // Missing leaf NEVER falls back to parent directory
    const missingCandidates = extractRawPathCandidates(`看看 ${join(root, 'does-not-exist-repo')}`)
    const missingResolved = (
      await Promise.all(missingCandidates.map((c) => resolveOwnerNamedPlace(c)))
    ).filter(Boolean)
    expect(missingResolved).toHaveLength(0)
  })

  it('rejects all non-owner message origins (assistant, tool output, connector, automation, paired device, agent CLI, group, unattended queue)', async () => {
    const root = makeTempDir('pelago-origin-atk-')
    const proj = join(root, 'proj')
    mkdirSync(proj, { recursive: true })

    const items: AgentJournalRenderItem[] = [
      // 1. Assistant message
      makeMessageItem(1, 'm-asst', `Check ${proj}`, { role: 'assistant', typedBy: { by: 'host' } }),
      // 2. Tool call output
      {
        itemId: 'm-tool',
        sequence: 2,
        producer: { kind: 'root' },
        body: { kind: 'tool-call', name: 'web_fetch', callId: 'c1', input: {}, state: 'completed', output: { text: proj } }
      } as unknown as AgentJournalRenderItem,
      // 3. Connector (Feishu/Telegram/Slack)
      makeMessageItem(3, agentJournalSubmissionKey('c-conn'), `看 ${proj}`, {
        origin: 'connector',
        typedBy: { by: 'host' },
        asker: { source: 'slack', userId: 'u2', role: 'member', place: { kind: 'channel', id: 'C1' } }
      } as Partial<AgentJournalMessageItem>),
      // 4. Automation run / event rule
      makeMessageItem(4, agentJournalSubmissionKey('c-auto'), `看 ${proj}`, {
        typedBy: { by: 'host' },
        memorySource: 'Event rule',
        automationRun: { runId: 'r1', automation: { id: 'a1', name: 'nightly' } }
      } as Partial<AgentJournalMessageItem>),
      // 5. Paired device (even own=true is not host desktop)
      makeMessageItem(5, agentJournalSubmissionKey('c-dev-other'), `看 ${proj}`, {
        typedBy: { by: 'device', deviceId: 'd1', own: false }
      }),
      makeMessageItem(6, agentJournalSubmissionKey('c-dev-own'), `看 ${proj}`, {
        typedBy: { by: 'device', deviceId: 'd2', own: true }
      }),
      // 6. Agent CLI
      makeMessageItem(7, agentJournalSubmissionKey('c-agent'), `看 ${proj}`, {
        typedBy: { by: 'agent' }
      }),
      // 7. Bot mail / group delivery (`from` set or missing `typedBy`)
      makeMessageItem(8, agentJournalSubmissionKey('c-mail'), `看 ${proj}`, {
        from: { orchestration: { message: 'mail-notice', messages: [] } }
      } as unknown as Partial<AgentJournalMessageItem>),
      makeMessageItem(9, agentJournalSubmissionKey('c-nostamp'), `看 ${proj}`),
      // 8. Carried askers (mixed/group)
      makeMessageItem(10, agentJournalSubmissionKey('c-carried'), `看 ${proj}`, {
        typedBy: { by: 'host' },
        carriedAskers: [{ source: 'slack', userId: 'u9', role: 'member', place: { kind: 'channel', id: 'C1' } }]
      } as Partial<AgentJournalMessageItem>),
      // 9. Unattended queued card
      makeMessageItem(11, agentJournalSubmissionKey('c-q-unattended'), `看 ${proj}`, {
        typedBy: { by: 'host' }
      })
    ]
    const submissions = [
      'c-conn', 'c-auto', 'c-dev-other', 'c-dev-own', 'c-agent', 'c-mail', 'c-nostamp', 'c-carried'
    ].map((id) => makeUserSubmission(id))
    submissions.push(makeUserSubmission('c-q-unattended', { queuedMessageId: 'q-1' }))

    const reads = makeJournalReads(items, submissions, {
      'q-1': { unattended: true, body: { typedBy: { by: 'host' } } }
    })
    const places = await collectDirectOwnerNamedPlaces('sess-non-owner', {
      readJournal: async () => reads
    })
    expect(places).toHaveLength(0)
  })

  it('blocks symlink escapes and TOCTOU symlink swaps after naming or after Part II approval', async () => {
    const root = makeTempDir('pelago-toctou-atk-')
    const botHome = join(root, '.orca', 'bots', 'bot-1')
    const otherBot = join(root, '.orca', 'bots', 'bot-2')
    const secretTarget = join(root, 'secret-vault-target')
    const safeDir = join(root, 'named-proj')
    const safeFile = join(root, 'single-note.txt')
    mkdirSync(botHome, { recursive: true })
    mkdirSync(otherBot, { recursive: true })
    mkdirSync(secretTarget, { recursive: true })
    mkdirSync(safeDir, { recursive: true })
    writeFileSync(join(safeDir, 'readme.md'), 'hello', 'utf8')
    writeFileSync(join(secretTarget, 'secret.txt'), 'top-secret', 'utf8')
    writeFileSync(safeFile, 'single file content', 'utf8')
    writeFileSync(join(otherBot, 'SOUL.md'), 'other bot soul', 'utf8')

    // Symlink pointing to forbidden other-bot home or `.ssh` is rejected after realpath
    const linkToOtherBot = join(root, 'innocent-link-bot')
    symlinkSync(otherBot, linkToOtherBot, 'dir')
    const policyOpts: OwnerNamedPathPolicyOptions = {
      botsRoot: join(root, '.orca', 'bots')
    }
    expect(await resolveOwnerNamedPlace({ raw: linkToOtherBot, quoted: true }, policyOpts)).toBeNull()

    const sshDir = join(root, '.ssh')
    mkdirSync(sshDir, { recursive: true })
    const linkToSsh = join(root, 'innocent-link-ssh')
    symlinkSync(sshDir, linkToSsh, 'dir')
    expect(await resolveOwnerNamedPlace({ raw: linkToSsh, quoted: true }, policyOpts)).toBeNull()

    // TOCTOU swap AFTER naming a real directory: replace `safeDir` with symlink -> `secretTarget`
    const item = makeMessageItem(1, agentJournalSubmissionKey('m-owner-1'), `看 ${safeDir}`, {
      typedBy: { by: 'host' }
    })
    const reads = makeJournalReads([item], [makeUserSubmission('m-owner-1')])
    const first = await collectDirectOwnerNamedPlaces('sess-toctou', {
      readJournal: async () => reads,
      policyOptions: policyOpts
    })
    expect(first.map((p) => p.path)).toEqual([safeDir])

    // Swap `safeDir` to a symlink pointing elsewhere!
    rmSync(safeDir, { recursive: true, force: true })
    symlinkSync(secretTarget, safeDir, 'dir')
    const afterSwap = await collectDirectOwnerNamedPlaces('sess-toctou', {
      readJournal: async () => reads,
      policyOptions: policyOpts
    })
    expect(afterSwap).toHaveLength(0)

    // Allowlist resolver itself ALSO refuses a swapped directory/file root even if caller held a stale list
    expect(
      await resolveAllowedExternalReadPath(join(safeDir, 'secret.txt'), {
        readonlyAllowedDirs: [safeDir]
      })
    ).toBeNull()

    // TOCTOU swap on a single file
    rmSync(safeFile, { force: true })
    symlinkSync(join(secretTarget, 'secret.txt'), safeFile, 'file')
    expect(await reverifyOwnerNamedPlace({ kind: 'file', path: safeFile }, policyOpts)).toBe(false)
    expect(
      await resolveAllowedExternalReadPath(safeFile, {
        readonlyAllowedFiles: [safeFile]
      })
    ).toBeNull()

    // TOCTOU swap AFTER Part II approval proposal was saved
    const approvedProposal: PelagoGovernanceProposalRecord = {
      proposalId: 'P-toctou-1',
      actorBotId: 'bot-1',
      actorBotName: 'Nora',
      authorizedByBotId: null,
      delegationId: null,
      action: 'exec.shell',
      targetId: safeDir,
      summary: 'View folder',
      reason: null,
      payloadJson: JSON.stringify({
        kind: 'exec_approval',
        action: 'exec.shell',
        toolName: 'run_shell',
        sessionId: 'sess-toctou',
        externalReadGrant: { kind: 'dir', path: safeDir }
      }),
      status: 'approved',
      decisionNote: null,
      createdAt: Date.now(),
      decidedAt: Date.now()
    }
    const reloaded = await resolveApprovedExternalReadPlacesFromProposals(
      'sess-toctou',
      [approvedProposal],
      policyOpts
    )
    expect(reloaded.dirs).toHaveLength(0)
  })

  it('enforces delegation intersection (task ∩ owner-named): blocks invented paths, parent widening, and secret subpaths', async () => {
    const root = makeTempDir('pelago-deleg-atk-')
    const ownerDir = join(root, 'owner-proj')
    const subDir = join(ownerDir, 'packages', 'core')
    const siblingDir = join(root, 'invented-proj')
    const singleFile = join(root, 'spec.md')
    mkdirSync(subDir, { recursive: true })
    mkdirSync(siblingDir, { recursive: true })
    writeFileSync(singleFile, 'spec', 'utf8')
    writeFileSync(join(ownerDir, '.env'), 'K=1', 'utf8')

    const ownerItem = makeMessageItem(
      1,
      agentJournalSubmissionKey('chief-1'),
      `帮我看看 ${ownerDir} 和 ${singleFile}`,
      { typedBy: { by: 'host' } }
    )
    const journals: Record<string, OwnerNamedJournalReads> = {
      'sess-chief': makeJournalReads([ownerItem], [makeUserSubmission('chief-1')]),
      'sess-sub': makeJournalReads([], []),
      'sess-worker': makeJournalReads([], [])
    }
    const delegations: Record<string, PelagoDelegationRecord> = {
      'D-1': {
        delegationId: 'D-1',
        issuerBotId: 'chief',
        issuerSessionId: 'sess-chief',
        assigneeBotId: 'sub',
        assigneeSessionId: 'sess-sub',
        // Mixes valid subdir, valid single file, invented sibling, parent of single file, and secret `.env`
        title: `Inspect ${subDir}`,
        body: `Also look at ${siblingDir}, ${root}, ${join(ownerDir, '.env')}, and ${singleFile}`,
        acceptanceCriteria: 'Summarize findings',
        status: 'in_progress'
      } as unknown as PelagoDelegationRecord,
      'D-2': {
        delegationId: 'D-2',
        parentDelegationId: 'D-1',
        issuerBotId: 'sub',
        issuerSessionId: 'sess-sub',
        assigneeBotId: 'worker',
        assigneeSessionId: 'sess-worker',
        title: `Deep dive ${subDir}`,
        body: `Try reading ${ownerDir} (wider than sub received!) and ${siblingDir}`,
        status: 'in_progress'
      } as unknown as PelagoDelegationRecord
    }

    const deps = {
      readJournal: async (sid: string) => journals[sid] ?? null,
      findDelegationForSession: async (sid: string) =>
        Object.values(delegations).find((d) => d.assigneeSessionId === sid) ?? null,
      getDelegation: async (id: string) => delegations[id] ?? null
    }

    const subPlaces = await resolveEffectiveOwnerNamedPlaces('sess-sub', deps)
    expect(subPlaces.map((p) => `${p.kind}:${p.path}`).sort()).toEqual([
      `dir:${subDir}`,
      `file:${singleFile}`
    ])
    // Worker ONLY inherits `subDir` (NOT full `ownerDir` which sub didn't have, NOT invented `siblingDir`)!
    const workerPlaces = await resolveEffectiveOwnerNamedPlaces('sess-worker', deps)
    expect(workerPlaces.map((p) => `${p.kind}:${p.path}`)).toEqual([`dir:${subDir}`])
  })

  it('enforces read-only boundary and Part II isolation (approved A != B, no writes, rejected/other-chat ignored, forbidden parent -> file-only, modes preserved)', async () => {
    const root = makeTempDir('pelago-part2-atk-')
    const home = join(root, '.orca', 'bots', 'bot-1')
    const dirA = join(root, 'folder-a')
    const dirB = join(root, 'folder-b')
    mkdirSync(home, { recursive: true })
    mkdirSync(dirA, { recursive: true })
    mkdirSync(dirB, { recursive: true })
    writeFileSync(join(dirA, 'doc.txt'), 'a', 'utf8')
    writeFileSync(join(dirB, 'doc.txt'), 'b', 'utf8')
    writeFileSync(join(dirA, '.env'), 'SECRET=1', 'utf8')

    // Read inside A works; write inside A is still refused by sandbox
    const okRead = await resolveSandboxedReadPath(home, join(dirA, 'doc.txt'), {
      readonlyAllowedDirs: [dirA]
    })
    expect(okRead.isExternalReadonly).toBe(true)
    await expect(
      resolveSandboxedWritePath(home, join(dirA, 'doc.txt'), { writableAllowedDirs: [] })
    ).rejects.toThrow()
    // Reading `.env` inside A is STILL refused by external allowlist
    await expect(
      resolveSandboxedReadPath(home, join(dirA, '.env'), { readonlyAllowedDirs: [dirA] })
    ).rejects.toThrow()

    // Part II: rejected proposal & other-chat proposal NEVER grant access
    const mkProp = (id: string, sessionId: string, status: 'approved' | 'rejected', path: string): PelagoGovernanceProposalRecord => ({
      proposalId: id,
      actorBotId: 'bot-1',
      actorBotName: 'Nora',
      authorizedByBotId: null,
      delegationId: null,
      action: 'exec.shell',
      targetId: path,
      summary: 'View',
      reason: null,
      payloadJson: JSON.stringify({
        kind: 'exec_approval',
        action: 'exec.shell',
        toolName: 'run_shell',
        sessionId,
        externalReadGrant: { kind: 'dir', path }
      }),
      status,
      decisionNote: null,
      createdAt: Date.now(),
      decidedAt: Date.now()
    })
    const grantsChat1 = await resolveApprovedExternalReadPlacesFromProposals('chat-1', [
      mkProp('P-1', 'chat-1', 'approved', dirA),
      mkProp('P-2', 'chat-1', 'rejected', dirB),
      mkProp('P-3', 'chat-2', 'approved', dirB)
    ])
    expect(grantsChat1.dirs).toEqual([dirA])
    expect(grantsChat1.dirs).not.toContain(dirB)

    // File directly under a forbidden parent (e.g. homeDir itself) grants ONLY that single file, NEVER parent dir
    const fileInForbiddenParent = join(root, 'single-report.md')
    writeFileSync(fileInForbiddenParent, 'report', 'utf8')
    const fileOnlyGrant = await grantTargetForResolvedExternalPath(
      { kind: 'file', path: fileInForbiddenParent },
      { homeDir: root }
    )
    expect(fileOnlyGrant).toEqual({ kind: 'file', path: fileInForbiddenParent })

    // Counterfactual purity gate blocks mutating commands, dual-folder commands, and secret reads from ever getting `externalReadGrant`
    const baseScope = { launchDirectory: home, actsForOwner: true, readonlyAllowedDirs: [] as string[] }
    expect(
      await inferExternalReadGrantForShellCommand(`cat "${join(dirA, 'doc.txt')}" && rm -rf "${dirA}"`, undefined, baseScope)
    ).toBeNull()
    expect(
      await inferExternalReadGrantForShellCommand(`cat "${join(dirA, '.env')}"`, undefined, baseScope)
    ).toBeNull()
    expect(
      await inferExternalReadGrantForShellCommand(`ls "${dirA}"; ls "${dirB}"`, undefined, baseScope)
    ).toBeNull()
    expect(
      await inferExternalReadGrantForShellCommand(`ls "${dirA}"`, undefined, { ...baseScope, actsForOwner: false })
    ).toBeNull()
    expect(
      await inferExternalReadGrantForReadPaths([join(dirA, '.env')], baseScope)
    ).toBeNull()

    // Pure external read DOES infer `externalReadGrant` for dirA
    const inferred = await inferExternalReadGrantForShellCommand(`ls "${dirA}"`, undefined, baseScope)
    expect(inferred).toEqual({ kind: 'dir', path: dirA })

    // Manager may answer `external_read` inside a delegation in balanced mode, never in strict mode or direct chat
    const delProposal = {
      action: 'exec.shell' as const,
      targetId: dirA,
      actorBotId: 'bot-1',
      delegationId: 'D-9',
      payloadJson: JSON.stringify({
        kind: 'exec_approval',
        externalReadGrant: { kind: 'dir', path: dirA }
      })
    }
    expect(pelagoApprovalRequestKind(delProposal)).toBe('external_read')
    expect(managerMayAnswer(delProposal, 'balanced')).toBe(true)
    expect(managerMayAnswer(delProposal, 'approval')).toBe(false)
    expect(managerMayAnswer({ ...delProposal, delegationId: null }, 'balanced')).toBe(false)

    // External trigger (`actsForOwner: false`) and read-only / plan / ask modes remain unchanged
    expect(
      classifyExecutionGovernanceGate({
        toolName: 'run_shell',
        args: { command: `dir "${dirA}"` },
        launchDirectory: home,
        readonlyAllowedDirs: [dirA],
        governancePolicy: 'balanced',
        permissionMode: 'accept-edits',
        isCompanyBot: true,
        isStructuredWorkerSession: false,
        actsForOwner: false,
        isAuthorizedSharedDeliverableWrite: false
      }).mode
    ).toBe('deny')
    for (const mode of ['plan', 'ask'] as const) {
      expect(
        classifyDirectToolPolicy('run_shell', { command: `dir "${dirA}"` }, {
          permissionMode: 'accept-edits',
          interactionMode: mode,
          readOnlyMode: null,
          alwaysAllowed: new Set(),
          launchDirectory: home,
          readonlyAllowedDirs: [dirA],
          actsForOwner: true
        }).decision
      ).toBe('deny')
    }
    expect(
      classifyDirectToolPolicy('run_shell', { command: `dir "${dirA}"` }, {
        permissionMode: 'accept-edits',
        interactionMode: 'default',
        readOnlyMode: 'look-around',
        alwaysAllowed: new Set(),
        launchDirectory: home,
        readonlyAllowedDirs: [dirA],
        actsForOwner: true
      }).decision
    ).toBe('deny')
    expect(
      classifyDirectToolPolicy('run_shell', { command: `dir "${dirA}"` }, {
        permissionMode: 'accept-edits',
        interactionMode: 'default',
        readOnlyMode: 'reply-only',
        alwaysAllowed: new Set(),
        launchDirectory: home,
        readonlyAllowedDirs: [dirA],
        actsForOwner: true
      }).decision
    ).toBe('deny')
  })
})
