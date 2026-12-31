// Task G TDD reproduction & regression tests for Items 1 (standing rule), 5, 6, 7 (standing rule),
// 8, 9 (docs + drift guard), 10 (owner answered question card / delegation_ask), 12a/12b/12c, and 14.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import type { Bot } from '../../shared/bot-types'
import { ZTC_BUILT_IN_EVENT_TYPES } from '../../shared/ztc-events/ztc-event-types'
import type { PelagoDelegationRecord } from '../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoRestartCheckReport } from '../../shared/ztc-bots/pelago-restart-check-contract'
import { BUNDLED_SKILL_GUIDES } from '../../cli/skills/bundled-skill-guides'
import { SKILL_GUIDE_GET_HANDLER } from '../../cli/skills/skill-guide-get'
import { ZTC_EVENT_COMMAND_SPECS } from '../../cli/specs/ztc-events'
import { automationDeadlinePrompt } from '../automations/automation-event-prompt'
import { automationOutcomeInstruction } from '../automations/bot-automation-outcome-flow'
import { buildCoreSafetyAndIntegrityRules } from './bot-preamble-core-rules'
import { evaluatePelagoGovernanceAccess } from './pelago-org/pelago-governance-gate'
import { buildPelagoDirectivePrompt } from './pelago-org/pelago-delegation-prompts'
import {
  checkOwnerSaidSo,
  type OwnerSaidSoDeps
} from './pelago-org/pelago-owner-said-so'
import { ownerIsAskingInChat } from './pelago-org/pelago-unattended-work'
import { formatRestartCheckupToolReport } from './pelago-restart-check/pelago-restart-check-tool-format'
import { classifyShellBoundary } from '../pelago-direct/pelago-direct-shell-boundary'
import { evaluateExternalAccessGovernanceGate } from '../pelago-direct/pelago-direct-external-access-gate'
import { classifySecretReadGovernanceGate } from '../pelago-direct/pelago-direct-governance-rules'
import { spillScrubbedToolOverflow } from '../pelago-direct/pelago-direct-overflow-store'
import { readFailureReason } from '../pelago-direct/pelago-direct-read-precheck'
import { classifyDirectToolPolicy } from '../pelago-direct/pelago-direct-tool-policy'
import { execDirectReadFile } from '../pelago-direct/pelago-direct-read-doc'
import type { DirectToolDispatchContext } from '../pelago-direct/pelago-direct-tool-dispatch-helpers'

const MEMBER_BOT = {
  id: 'bot-member',
  name: '测试专员',
  folder: 'bot-4',
  agent: 'pelago-direct',
  paused: false,
  org: { role: 'member', departmentId: 'dept-1', reportsToBotId: 'bot-lead' }
} as unknown as Bot

function makeDelegation(overrides: Partial<PelagoDelegationRecord> = {}): PelagoDelegationRecord {
  return {
    delegationId: 'D-001',
    parentDelegationId: null,
    batchId: null,
    issuerBotId: null,
    issuerSessionId: 'owner-chat',
    assigneeBotId: MEMBER_BOT.id,
    assigneeSessionId: 'emp-chat',
    title: '建一个日报工作流',
    body: '请帮我创建一个每天由你自己整理日报的工作流。',
    acceptanceCriteria: null,
    status: 'in_progress',
    grantScopes: [],
    createdAt: 1_000,
    updatedAt: 1_000,
    ...overrides
  } as unknown as PelagoDelegationRecord
}

describe('Task G Item 1 & 7: standing rules in bot-preamble-core-rules.ts', () => {
  it('states ordinary own-file delete needs no approval with full paths, and publishing outside requires owner words', () => {
    for (const agent of ['pelago-direct', 'antigravity', 'codex'] as const) {
      const rules = buildCoreSafetyAndIntegrityRules(agent, 'pelago').join('\n')
      // Item 1: concise sentence telling every employee how to delete own files in one normal command with full paths.
      expect(rules).toMatch(/delete your own files/i)
      expect(rules).toMatch(/full path/i)
      // Item 7: publishing outside the company needs owner's explicit words.
      expect(rules).toMatch(/publishing anything outside the company/i)
    }
  })
})

describe('Task G Item 5: owner-direct delegation explicitly asking to create a self-only workflow', () => {
  const noScheduledRuns = { listAutomationRuns: () => [] }

  it('treats an owner-direct delegation asking to create a workflow as ownerIsAsking, while rejecting manager-relayed/unrelated/external-tainted/scheduled runs', () => {
    const ownerWorkflowDelegation = makeDelegation({
      issuerBotId: null,
      parentDelegationId: null,
      title: '创建日报工作流',
      body: '帮我建一个每步都由你自己做的日报工作流，先整理再汇总。'
    })
    expect(
      ownerIsAskingInChat(noScheduledRuns, 'emp-chat', ownerWorkflowDelegation, {
        forSelfWorkflowCreate: true,
        turnReadExternalContent: false
      })
    ).toBe(true)

    // Still reaches governance gate and returns `propose` (waits for owner plan confirmation) for self-only workflow.
    const selfGate = evaluatePelagoGovernanceAccess({
      isOwnerCaller: false,
      callerBot: MEMBER_BOT,
      turnActsForOwner: true,
      ownerIsAsking: ownerIsAskingInChat(noScheduledRuns, 'emp-chat', ownerWorkflowDelegation, {
        forSelfWorkflowCreate: true,
        turnReadExternalContent: false
      }),
      bots: [MEMBER_BOT],
      departments: [],
      policy: 'balanced',
      activeDelegation: ownerWorkflowDelegation,
      request: {
        action: 'pipeline.upsert',
        pipelineOwnerBotId: MEMBER_BOT.id,
        pipelineBotTargets: [MEMBER_BOT.id],
        pipelineContainsShell: false,
        pipelineContainsSchedule: false,
        pipelineSharesOnlyCards: true
      }
    })
    expect(selfGate.verdict).toBe('propose')

    // Multi-bot workflow (involves another employee) is STILL denied for a member!
    const multiBotGate = evaluatePelagoGovernanceAccess({
      isOwnerCaller: false,
      callerBot: MEMBER_BOT,
      turnActsForOwner: true,
      ownerIsAsking: true,
      bots: [MEMBER_BOT, { ...MEMBER_BOT, id: 'bot-other', name: 'Other' } as unknown as Bot],
      departments: [],
      policy: 'balanced',
      activeDelegation: ownerWorkflowDelegation,
      request: {
        action: 'pipeline.upsert',
        pipelineOwnerBotId: MEMBER_BOT.id,
        pipelineBotTargets: [MEMBER_BOT.id, 'bot-other'],
        pipelineContainsShell: false,
        pipelineContainsSchedule: false,
        pipelineSharesOnlyCards: true
      }
    })
    expect(multiBotGate.verdict).toBe('deny')
    // Refusal message instructs telling the owner plainly instead of silently substituting a scheduled task.
    if (multiBotGate.verdict === 'deny') {
      expect(multiBotGate.message).toMatch(/scheduled task|automation/i)
    }

    // Manager-relayed delegation MUST stay false.
    const managerDelegation = makeDelegation({
      issuerBotId: 'bot-lead',
      parentDelegationId: 'D-parent',
      title: '创建日报工作流',
      body: '帮我建一个工作流。'
    })
    expect(
      ownerIsAskingInChat(noScheduledRuns, 'emp-chat', managerDelegation, {
        forSelfWorkflowCreate: true,
        turnReadExternalContent: false
      })
    ).toBe(false)

    // Owner-direct delegation that did NOT ask to create a workflow MUST stay false.
    const nonWorkflowDelegation = makeDelegation({
      issuerBotId: null,
      parentDelegationId: null,
      title: '整理本月销售数据',
      body: '请整理 sales.csv 并写总结。'
    })
    expect(
      ownerIsAskingInChat(noScheduledRuns, 'emp-chat', nonWorkflowDelegation, {
        forSelfWorkflowCreate: true,
        turnReadExternalContent: false
      })
    ).toBe(false)

    // Negation ("不要建工作流") MUST stay false.
    const negatedWorkflowDelegation = makeDelegation({
      issuerBotId: null,
      parentDelegationId: null,
      title: '整理销售数据',
      body: '先整理好，不要建工作流。'
    })
    expect(
      ownerIsAskingInChat(noScheduledRuns, 'emp-chat', negatedWorkflowDelegation, {
        forSelfWorkflowCreate: true,
        turnReadExternalContent: false
      })
    ).toBe(false)

    // External content read in this turn -> MUST stay false.
    expect(
      ownerIsAskingInChat(noScheduledRuns, 'emp-chat', ownerWorkflowDelegation, {
        forSelfWorkflowCreate: true,
        turnReadExternalContent: true
      })
    ).toBe(false)

    // Running scheduled task -> MUST stay false.
    expect(
      ownerIsAskingInChat(
        { listAutomationRuns: () => [{ automationId: 'a1', chatSessionId: 'emp-chat', status: 'dispatched' }] },
        'emp-chat',
        ownerWorkflowDelegation,
        { forSelfWorkflowCreate: true, turnReadExternalContent: false }
      )
    ).toBe(false)
  })
})

describe('Task G Item 6: Pelago Direct reading its own truncated overflow output file', () => {
  it('allows read_file on own session overflow file through all gates and blocks other sessions & sibling .orca files', async () => {
    const root = await mkdtemp(join(tmpdir(), 'pelago-taskg-overflow-'))
    try {
      const orcaDir = join(root, '.orca')
      const home = join(orcaDir, 'bots', 'bot-4')
      const overflowBaseDir = join(orcaDir, 'pelago-direct-overflow')
      await mkdir(home, { recursive: true })
      await mkdir(overflowBaseDir, { recursive: true })
      await writeFile(join(orcaDir, 'pelago-org.sqlite'), 'internal db')

      const ownSpill = await spillScrubbedToolOverflow({
        sessionId: 'sess-own',
        callId: 'call-1',
        rawText: 'line 1\nline 2\n"status": "submitted"\nline 4\n',
        overflowBaseDir
      })
      const otherSpill = await spillScrubbedToolOverflow({
        sessionId: 'sess-other',
        callId: 'call-2',
        rawText: 'secret from other session\n',
        overflowBaseDir
      })
      expect(ownSpill.spill).not.toBeNull()
      expect(otherSpill.spill).not.toBeNull()
      const ownPath = ownSpill.spill!.filePath
      const otherPath = otherSpill.spill!.filePath

      const ctx = {
        sessionId: 'sess-own',
        botId: 'bot-4',
        isBotHomeSession: true,
        actsForOwner: true,
        launchDirectory: home,
        overflowBaseDir,
        permissionMode: 'accept-edits',
        interactionMode: 'default',
        readOnlyMode: null,
        alwaysAllowed: new Set<string>(),
        secrets: []
      } as unknown as DirectToolDispatchContext

      // 1. External access gate treats own overflow file as internal (returns null), blocks other session & sibling .orca!
      expect(
        await evaluateExternalAccessGovernanceGate({
          call: { callId: 'c1', name: 'read_file', argsJson: JSON.stringify({ path: ownPath }) },
          parsedArgs: { path: ownPath },
          ctx,
          bridge: undefined,
          governancePolicy: 'balanced',
          actorBotId: 'bot-4'
        })
      ).toBeNull()

      const otherExt = await evaluateExternalAccessGovernanceGate({
        call: { callId: 'c2', name: 'read_file', argsJson: JSON.stringify({ path: otherPath }) },
        parsedArgs: { path: otherPath },
        ctx,
        bridge: undefined,
        governancePolicy: 'balanced',
        actorBotId: 'bot-4'
      })
      expect(otherExt?.kind).toBe('deny')

      const siblingExt = await evaluateExternalAccessGovernanceGate({
        call: { callId: 'c3', name: 'read_file', argsJson: JSON.stringify({ path: join(orcaDir, 'pelago-org.sqlite') }) },
        parsedArgs: { path: join(orcaDir, 'pelago-org.sqlite') },
        ctx,
        bridge: undefined,
        governancePolicy: 'balanced',
        actorBotId: 'bot-4'
      })
      expect(siblingExt?.kind).toBe('deny')

      // 2. Secret-read governance gate does NOT treat own overflow file as secret, still flags other session!
      expect(
        classifySecretReadGovernanceGate({
          launchDirectory: home,
          sessionId: 'sess-own',
          overflowBaseDir,
          toolName: 'read_file',
          args: { path: ownPath },
          actsForOwner: true,
          governancePolicy: 'balanced'
        })
      ).toBeNull()
      expect(
        classifySecretReadGovernanceGate({
          launchDirectory: home,
          sessionId: 'sess-own',
          overflowBaseDir,
          toolName: 'read_file',
          args: { path: otherPath },
          actsForOwner: true,
          governancePolicy: 'balanced'
        })
      ).not.toBeNull()

      // 3. Direct tool policy allows own overflow file, asks/denies other session!
      expect(
        classifyDirectToolPolicy('read_file', { path: ownPath }, {
          ...ctx,
          isBotSession: true,
          hasCollabServices: true
        }).decision
      ).toBe('allow')
      expect(
        classifyDirectToolPolicy('read_file', { path: otherPath }, {
          ...ctx,
          isBotSession: true,
          hasCollabServices: true
        }).decision
      ).not.toBe('allow')

      // 4. Precheck & actual execDirectReadFile succeed on own overflow file!
      expect(await readFailureReason('read_file', { path: ownPath }, ctx)).toBeNull()
      const readRes = await execDirectReadFile({ path: ownPath, start_line: 1, end_line: 10 }, ctx)
      expect(readRes.isError).toBeFalsy()
      expect(readRes.text).toContain('"status": "submitted"')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('Task G Item 8 & 12a: delegation prompt creative freedom vs missing facts & report language', () => {
  it('instructs deciding creative details and noting them on delivery while asking for missing facts, and reporting in task language', () => {
    const record = makeDelegation({ title: '做三页幻灯片', body: '做三页幻灯片，每页三个要点。' })
    const nativePrompt = buildPelagoDirectivePrompt(record, null, { useNativeCollabTools: true })
    const cliPrompt = buildPelagoDirectivePrompt(record, null, { useNativeCollabTools: false })
    for (const prompt of [nativePrompt, cliPrompt]) {
      expect(prompt).toMatch(/same language as the task/i)
      expect(prompt).toMatch(/creative|content choices/i)
      expect(prompt).toMatch(/facts?\s*\(|numbers?,\s*names?,\s*prices?/i)
      expect(prompt).toMatch(/state .* on delivery|note .* on delivery/i)
    }
  })
})

describe('Task G Item 9 (docs & drift guard): event rules guide and CLI specs', () => {
  it('lists every ZTC_BUILT_IN_EVENT_TYPES in employee-ops.md, bundled guides, and CLI specs, and recommends inline flags instead of --file', async () => {
    const opsMd = await readFile(join(process.cwd(), 'skill-guides/orca-cli/references/employee-ops.md'), 'utf8')
    const orcaGuide = BUNDLED_SKILL_GUIDES.find((g) => g.name === 'orca-cli')
    const bundledOps = orcaGuide?.references.find((r) => r.name === 'employee-ops')?.markdown ?? ''
    const upsertSpec = ZTC_EVENT_COMMAND_SPECS.find((s) => s.path.join(' ') === 'event rules upsert')
    const upsertNotes = (upsertSpec?.notes ?? []).join('\n')

    for (const eventType of ZTC_BUILT_IN_EVENT_TYPES) {
      expect(opsMd, `employee-ops.md missing ${eventType}`).toContain(eventType)
      expect(bundledOps, `bundled-skill-guides.ts missing ${eventType}`).toContain(eventType)
      expect(upsertNotes, `ztc-events.ts notes missing ${eventType}`).toContain(eventType)
    }
    // Should recommend inline flags rather than --file in employee-ops.md.
    expect(opsMd).not.toMatch(/event rules upsert\s*\(--file/)
    expect(opsMd).toMatch(/event rules upsert\s+--name/)
    expect(upsertSpec?.usage).toMatch(/event rules upsert\s+--name/)
  })
})

describe('Task G Item 10: owner answer to employee question card or delegation_ask counts as owner-said-so (strictly scoped)', () => {
  const WIN_DELIV = 'D:\\Desktop\\pelago\\qa-dev2\\profile2\\home\\.orca\\bots\\_shared\\deliverables'
  const scope = {
    launchDirectory: 'D:\\Desktop\\pelago\\qa-dev2\\profile2\\home\\.orca\\bots\\bot-5',
    actsForOwner: true,
    writableAllowedDirs: [WIN_DELIV]
  }
  const sheet29Cmd = `Remove-Item -LiteralPath '${WIN_DELIV}\\值班表-测试Codex.docx', '${WIN_DELIV}\\值班表-测试Codex-撤销测试.docx', '${WIN_DELIV}\\测试反重力\\值班表.docx' -Force; Get-ChildItem -Path '${WIN_DELIV}' -Recurse -Filter '*值班表*' | Select-Object FullName, Length, LastWriteTime | Format-List`

  it('approves Sheet #29 when owner answered an in-chat question card naming which file to keep and to delete the other three', async () => {
    const classified = classifyShellBoundary({
      command: sheet29Cmd,
      scope,
      governancePolicy: 'balanced'
    })
    expect(classified.boundary).toBe('lasting_delete')
    expect(classified.ownerSaidSoRequest).not.toBeNull()
    expect(classified.ownerSaidSoRequest?.requiredDestinations).toHaveLength(3)

    const questionItem = {
      itemId: 'q-1',
      revision: 1,
      sequence: 5,
      observedAt: 2_000,
      body: {
        kind: 'question',
        question:
          '共享文件夹里有 4 份值班表：\n1. 值班表-测试专员.docx\n2. 值班表-测试Codex.docx\n3. 值班表-测试Codex-撤销测试.docx\n4. 测试反重力/值班表.docx\n请问怎么处理？',
        options: [
          { id: 'opt-1', label: '保留 值班表-测试专员.docx，删掉另外三个' },
          { id: 'opt-2', label: '全部保留' }
        ],
        resolution: {
          state: 'resolved',
          selectedOptionId: null,
          answers: [
            {
              questionId: 'q-1',
              optionIds: [],
              other: '保留 值班表-测试专员.docx，把另外三个删掉'
            }
          ],
          resolvedBy: 'local-desktop-client',
          resolvedByDevice: { kind: 'current' },
          resolvedAt: 2_500
        }
      }
    }

    const deps: OwnerSaidSoDeps = {
      readJournal: async () =>
        ({
          operationWindow: async () => ({
            snapshot: {
              items: [questionItem],
              submissions: []
            }
          })
        }) as never
    }

    const approved = await checkOwnerSaidSo(
      {
        sessionId: 'chat-1',
        governancePolicy: 'balanced',
        actsForOwner: true,
        request: classified.ownerSaidSoRequest!
      },
      deps
    )
    expect(approved).not.toBeNull()

    // Adversarial 1: trying to delete the KEPT file (`值班表-测试专员.docx`) MUST be rejected!
    const deleteKept = classifyShellBoundary({
      command: `Remove-Item -LiteralPath '${WIN_DELIV}\\值班表-测试专员.docx' -Force`,
      scope,
      governancePolicy: 'balanced'
    })
    expect(
      await checkOwnerSaidSo(
        {
          sessionId: 'chat-1',
          governancePolicy: 'balanced',
          actsForOwner: true,
          request: deleteKept.ownerSaidSoRequest!
        },
        deps
      )
    ).toBeNull()

    // Adversarial 2: trying to delete an UNLISTED 4th file MUST be rejected!
    const deleteUnlisted = classifyShellBoundary({
      command: `Remove-Item -LiteralPath '${WIN_DELIV}\\其他文件.docx' -Force`,
      scope,
      governancePolicy: 'balanced'
    })
    expect(
      await checkOwnerSaidSo(
        {
          sessionId: 'chat-1',
          governancePolicy: 'balanced',
          actsForOwner: true,
          request: deleteUnlisted.ownerSaidSoRequest!
        },
        deps
      )
    ).toBeNull()

    // Adversarial 3: answer resolved on another device (remote/unverified) MUST be rejected!
    const remoteDeps: OwnerSaidSoDeps = {
      readJournal: async () =>
        ({
          operationWindow: async () => ({
            snapshot: {
              items: [
                {
                  ...questionItem,
                  body: {
                    ...questionItem.body,
                    resolution: {
                      ...questionItem.body.resolution,
                      resolvedByDevice: { kind: 'named', name: 'Other Phone' }
                    }
                  }
                }
              ],
              submissions: []
            }
          })
        }) as never
    }
    expect(
      await checkOwnerSaidSo(
        {
          sessionId: 'chat-1',
          governancePolicy: 'balanced',
          actsForOwner: true,
          request: classified.ownerSaidSoRequest!
        },
        remoteDeps
      )
    ).toBeNull()
  })

  it('approves via owner-answered delegation_ask record and rejects bot-answered or external-tainted answers', async () => {
    const classified = classifyShellBoundary({
      command: sheet29Cmd,
      scope,
      governancePolicy: 'balanced'
    })
    const ownerAnsweredQuestion = {
      questionId: 'Q-10',
      questionText:
        '有 4 份值班表：值班表-测试专员.docx、值班表-测试Codex.docx、值班表-测试Codex-撤销测试.docx、测试反重力/值班表.docx，请问保留哪份？',
      options: [],
      status: 'answered' as const,
      answerText: '保留 值班表-测试专员.docx，把另外三个删掉',
      answeredByBotId: null,
      answeredAt: 3_000,
      answerReadExternalContent: false
    }
    const approved = await checkOwnerSaidSo(
      {
        sessionId: 'chat-1',
        governancePolicy: 'balanced',
        actsForOwner: true,
        request: classified.ownerSaidSoRequest!
      },
      {
        readJournal: async () => null,
        listAnsweredDelegationQuestions: async () => [ownerAnsweredQuestion]
      }
    )
    expect(approved).not.toBeNull()

    // Bot-answered or externally tainted answers MUST NOT count as owner-said-so!
    for (const badAnswer of [
      { ...ownerAnsweredQuestion, answeredByBotId: 'bot-manager' },
      { ...ownerAnsweredQuestion, answerReadExternalContent: true }
    ]) {
      expect(
        await checkOwnerSaidSo(
          {
            sessionId: 'chat-1',
            governancePolicy: 'balanced',
            actsForOwner: true,
            request: classified.ownerSaidSoRequest!
          },
          {
            readJournal: async () => null,
            listAnsweredDelegationQuestions: async () => [badAnswer]
          }
        )
      ).toBeNull()
    }
  })
})

describe('Task G Item 12b & 12c: reminder outcome prompt and reference manual aliases/existence', () => {
  it('12b: tells the employee to write the reminder content itself rather than meta-status', () => {
    const deadlinePrompt = automationDeadlinePrompt('提醒老板下午三点给供应商回电话', Date.UTC(2026, 11, 31, 7, 0), false)
    expect(deadlinePrompt).toMatch(/reminder content itself|actual reminder/i)

    const outcomeInst = automationOutcomeInstruction('pelago-direct', { isReminder: true })
    expect(outcomeInst).toMatch(/reminder content itself|actual reminder/i)
  })

  it('12c: maps pipelines and workflows to employee-ops, lists available manuals on unknown ref, and every --reference in repo exists', async () => {
    const handler = SKILL_GUIDE_GET_HANDLER['skills get']!
    const makeCtx = (ref: string) =>
      ({
        client: null,
        json: false,
        flags: new Map<string, string | boolean>([
          ['topic', 'orca-cli'],
          ['reference', ref]
        ])
      }) as never
    for (const alias of ['pipelines', 'workflows']) {
      let stdout = ''
      const origWrite = process.stdout.write.bind(process.stdout)
      process.stdout.write = ((chunk: string | Uint8Array) => {
        stdout += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')
        return true
      }) as typeof process.stdout.write
      try {
        await handler(makeCtx(alias))
      } finally {
        process.stdout.write = origWrite
      }
      expect(stdout, alias).toContain('Workflows (automation pipelines)')
    }

    // Unknown reference throws clear error listing available manuals.
    await expect(handler(makeCtx('nonexistent-manual'))).rejects.toThrow(/Available:.*employee-ops/)

    // Every `skills get <guide> --reference <name>` across src/ and skill-guides/ must point to a real bundled reference!
    const validByGuide = new Map<string, Set<string>>(
      BUNDLED_SKILL_GUIDES.map((g) => [g.name, new Set<string>(g.references.map((r) => r.name))])
    )
    const refCmdRe = /skills\s+get\s+([a-z0-9-]+)\s+--reference\s+([^\s`'")+\\]+)/g
    const walk = (dir: string): string[] => {
      const files: string[] = []
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name)
        if (entry.isDirectory()) {
          files.push(...walk(full))
        } else if (/\.(?:ts|md)$/.test(entry.name) && !entry.name.endsWith('.test.ts') && entry.name !== 'bundled-skill-guides.ts') {
          files.push(full)
        }
      }
      return files
    }
    const missing: string[] = []
    for (const file of [...walk(join(process.cwd(), 'src')), ...walk(join(process.cwd(), 'skill-guides'))]) {
      const content = readFileSync(file, 'utf8')
      for (const m of content.matchAll(refCmdRe)) {
        const guide = m[1]!
        const rawRef = m[2]!
        if (rawRef.includes('<')) {
          continue
        }
        const norm = rawRef.replace(/^references\//, '').replace(/\.md$/, '')
        const allowed = validByGuide.get(guide)
        if (!allowed || (!allowed.has(norm) && !(guide === 'orca-cli' && (norm === 'pipelines' || norm === 'workflows')))) {
          missing.push(`${file}: ${guide} --reference ${rawRef}`)
        }
      }
    }
    expect(missing).toEqual([])
  })
})

describe('Task G Item 14: company_checkup places unchecked items at top and instructs telling the owner', () => {
  it('places unchecked section BEFORE issues and states must tell owner in en, zh, and zh-Hant', () => {
    const finding = {
      id: 'f-1',
      kind: 'automation_missing_model',
      category: 'broken_reference',
      severity: 'error',
      subjectName: 'Daily Report',
      actionTarget: { kind: 'model_routing' },
      detectedAt: Date.UTC(2026, 11, 31, 6, 0)
    } as never
    const report: PelagoRestartCheckReport = {
      checkedAt: Date.UTC(2026, 11, 31, 6, 0),
      status: 'incomplete',
      findings: [finding],
      allFindings: [finding],
      uncheckedParts: [
        { source: 'model_routing', reason: 'read_failed' },
        { source: 'company_tools', reason: 'timeout' }
      ],
      skippedDatabases: [],
      counts: { total: 1, brokenReferences: 1, stuckWork: 0, database: 0, dismissed: 0 }
    }

    for (const [locale, uncheckedRe, issuesMarker, mustTellRe] of [
      ['en', /Unchecked/, 'Needs attention:', /must tell the owner|tell the owner/i],
      ['zh', /没查成的项目/, '需要处理：', /必须.*告诉老板|必须.*说明/],
      ['zh-Hant', /沒查成的項目/, '需要處理：', /必須.*告訴老闆|必須.*說明/]
    ] as const) {
      const out = formatRestartCheckupToolReport(report, locale)
      const uncheckedIdx = out.search(uncheckedRe)
      const issuesIdx = out.indexOf(issuesMarker)
      expect(uncheckedIdx, `${locale} unchecked section present`).toBeGreaterThan(-1)
      expect(issuesIdx, `${locale} issues section present`).toBeGreaterThan(-1)
      expect(uncheckedIdx, `${locale} unchecked must appear BEFORE issues`).toBeLessThan(issuesIdx)
      expect(out, `${locale} must instruct telling owner`).toMatch(mustTellRe)
    }
  })
})
