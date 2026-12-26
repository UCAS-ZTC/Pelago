// Regression suite for Pelago Direct v0.1.20 audit fixes (#1, #2, #4, #5, #6, #13, #15, #17).
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import iconv from 'iconv-lite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ModelFabricProvider } from '../../shared/model-fabric/model-fabric-schemas'
import type { ModelFabricIrMessage, ModelFabricIrRequest } from '../model-fabric/model-fabric-ir-types'
import { collectPelagoDirectSessionAttachmentFiles } from './pelago-direct-attachment-files'
import {
  isSafeSingleGovernedBotCommand,
  parseSafeGovernedBotCommandArgv
} from './pelago-direct-bot-report-command'
import { compactLiveTurnMessages, estimateIrMessageBytes } from './pelago-direct-context-compaction'
import { readDirectRegularTextFile } from './pelago-direct-file-io'
import { rebuildDirectMcpServerToolOwners } from './pelago-direct-mcp-registry'
import { enforcePelagoDirectModelPolicy } from './pelago-direct-model-policy'
import { resolveSandboxedReadPath, resolveSandboxedWritePath } from './pelago-direct-path-sandbox'
import { hydrateRecentReplayImages } from './pelago-direct-replay-images'
import {
  applyPelagoDirectOption,
  resolveAndSyncDirectDispatchOptions,
  sanitizePelagoDirectEffortForModel
} from './pelago-direct-session-options'
import { buildSealedDirectShellEnv, DIRECT_SHELL_DENIED_USER_DATA_PATH } from './pelago-direct-shell-env'
import { discoverPelagoDirectSkills } from './pelago-direct-skills'
import { resolveStandingInstructionsSnapshot } from './pelago-direct-standing-instructions'
import { classifyDirectToolPolicy } from './pelago-direct-tool-policy'
import { executeDirectSandboxedTool } from './pelago-direct-tool-runner'
import { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import { generateDirectShortText } from './pelago-direct-session-turn-helpers'
import { runPelagoDirectTurnLoop } from './pelago-direct-turn-loop'
import * as modelCatalogModule from './pelago-direct-model-catalog'
import * as modelFabricServiceModule from '../model-fabric/model-fabric-runtime-service'

const tempDirs: string[] = []

async function makeTempDir(prefix = 'pd-v0120-'): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  vi.restoreAllMocks()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
})

describe('[P0-1] Local desktop Pelago Direct non-image attachments outside workspace', () => {
  it('allows owner-attached external docs via read_file & extract_grounded while blocking writes, symlinks, non-owner & sensitive files', async () => {
    const root = await makeTempDir()
    const workspace = join(root, 'workspace')
    const desktopSpaces = join(root, 'external docs')
    const desktopPlain = join(root, 'external-docs')
    const attachRoot = join(root, 'agent-session-attachments')
    await mkdir(workspace, { recursive: true })
    await mkdir(desktopSpaces, { recursive: true })
    await mkdir(desktopPlain, { recursive: true })
    await mkdir(join(attachRoot, '11111111-1111-1111-1111-111111111111'), { recursive: true })

    const csvPath = join(desktopSpaces, 'Q4 sales.csv')
    const txtPath = join(desktopPlain, 'contract.txt')
    const siblingUnmentioned = join(desktopPlain, 'unmentioned.txt')
    const sensitiveEnv = join(desktopPlain, '.env')
    const unclaimedUpload = join(attachRoot, '11111111-1111-1111-1111-111111111111', 'other.txt')
    await writeFile(csvPath, 'region,revenue\nCN,42000\n', 'utf8')
    await writeFile(txtPath, 'Signed clause: total fee is 9800 USD.\n', 'utf8')
    await writeFile(siblingUnmentioned, 'secret sibling\n', 'utf8')
    await writeFile(sensitiveEnv, 'SECRET_VAL=1\n', 'utf8')
    await writeFile(unclaimedUpload, 'other session upload\n', 'utf8')

    const symPath = join(desktopPlain, 'sym-report.txt')
    try {
      await symlink(txtPath, symPath)
    } catch {
      // Skip symlink creation if OS disallows unprivileged symlinks
    }

    const userText = `Please analyze @"${csvPath}" and @${txtPath} also ignore @${sensitiveEnv} @${unclaimedUpload} @${symPath}`
    const ownerFiles = await collectPelagoDirectSessionAttachmentFiles({
      attachmentStoreRoot: attachRoot,
      blocks: [{ type: 'text', text: userText }],
      actsForOwner: true,
      isUploadClaimed: () => false
    })

    expect(ownerFiles.length).toBe(2)
    expect(ownerFiles.some((p) => p.endsWith('Q4 sales.csv'))).toBe(true)
    expect(ownerFiles.some((p) => p.endsWith('contract.txt'))).toBe(true)
    expect(ownerFiles.some((p) => p.endsWith('.env'))).toBe(false)
    expect(ownerFiles.some((p) => p.endsWith('other.txt'))).toBe(false)
    expect(ownerFiles.some((p) => p.endsWith('sym-report.txt'))).toBe(false)

    // Non-owner session gets empty allowlist
    const nonOwnerFiles = await collectPelagoDirectSessionAttachmentFiles({
      attachmentStoreRoot: attachRoot,
      blocks: [{ type: 'text', text: userText }],
      actsForOwner: false,
      isUploadClaimed: () => true
    })
    expect(nonOwnerFiles).toEqual([])

    // read_file succeeds on attached external files, fails on unmentioned sibling, writes are blocked
    const readRes = await executeDirectSandboxedTool(
      'read_file',
      { path: csvPath },
      {
        sessionId: 'sess-p0-1',
        launchDirectory: workspace,
        readonlyAllowedFiles: ownerFiles,
        signal: new AbortController().signal
      }
    )
    expect(readRes.isError).toBe(false)
    expect(readRes.text).toContain('CN,42000')

    await expect(
      resolveSandboxedReadPath(workspace, siblingUnmentioned, { readonlyAllowedFiles: ownerFiles })
    ).rejects.toThrow()
    await expect(resolveSandboxedWritePath(workspace, csvPath)).rejects.toThrow()

    // extract_grounded succeeds on attached external file via 0-token claim verification
    const extractRes = await executeDirectSandboxedTool(
      'extract_grounded',
      {
        file_path: txtPath,
        claims: [{ field: 'fee', value: '9800 USD', quote: 'total fee is 9800 USD' }]
      },
      {
        sessionId: 'sess-p0-1',
        launchDirectory: workspace,
        readonlyAllowedFiles: ownerFiles,
        signal: new AbortController().signal,
        saveVerifiedArtifact: async (art) => art
      }
    )
    expect(extractRes.isError).toBe(false)
    expect(extractRes.text).toContain('9800 USD')
  })
})

describe('[P0-2] Chinese bot report/escalate & governed bot delegation commands', () => {
  it('auto-allows Chinese bot report/escalate/dispatch/delegation in owner bot sessions while rejecting injections', () => {
    const allowedCommands = [
      'orca bot report --task t-1 --summary "已完成第一季度复盘（含成本核算）"',
      "pelago bot escalate --task t-2 --reason '等待财务审批，请主理人确认'",
      'orca bot dispatch --to analyst-bot --title "本周客户反馈" --body "汇总本周客户反馈（重点：转化率）"',
      'orca bot delegation list --json',
      'pelago bot delegation show --id del-101 --json',
      'orca bot delegation accept --delegation del-101 --feedback "已接单，预计30分钟完成"',
      'orca bot delegation reject --id del-102 --feedback "缺少生产权限"',
      'orca bot delegation cancel --id del-103 --feedback "需求变更"',
      'orca bot list',
      'pelago bot list --json',
      'orca bot org tree --json',
      'pelago bot dept list --json',
      'pelago bot item list --all --json',
      'pelago bot item show 12 --json',
      'pelago bot item add --title "整理Q4经营简报" --description "含营收与续约风险" --status in-progress --json',
      'pelago bot item set 12 --expected-version 2 --status in-progress --comment "已接手处理"',
      'pelago bot item comment item_12 --text "补充最新核验进展"',
      'pelago bot item done 12 --note "简报已写入共享交付区"',
      'pelago bot item cancel 12 --reason "任务已合并至主简报"',
      'pelago bot report --help',
      ...(process.platform !== 'win32'
        ? ['"${ORCA_CLI_COMMAND:-orca}" bot report --task t-9 --summary "中文汇报通过"']
        : [])
    ]
    for (const cmd of allowedCommands) {
      expect(isSafeSingleGovernedBotCommand(cmd), `must allow: ${cmd}`).toBe(true)
    }
    expect(
      parseSafeGovernedBotCommandArgv(
        'pelago bot report --delegation D-7 --summary "营收 +28.4%、续约 91.2%" --deliverables "D:\\Temp\\q4.md"'
      )
    ).toEqual([
      'bot',
      'report',
      '--delegation',
      'D-7',
      '--summary',
      '营收 +28.4%、续约 91.2%',
      '--deliverables',
      'D:\\Temp\\q4.md'
    ])
    expect(parseSafeGovernedBotCommandArgv('pelago bot report --summary "env %COMSPEC%"')).toBeNull()

    const rejectedCommands = [
      'orca bot report --summary "$(whoami)"',
      'orca bot report --summary "正常中文 $(id)"',
      'orca bot report --summary "中文 `whoami`"',
      'orca bot dispatch --to bot-b --task "ok"; rm -rf /',
      'orca bot dispatch --to bot-b --task "ok" && calc',
      'orca bot delegation list | cat /etc/passwd',
      'orca bot delegation accept --id del-1 --note "ok"\u202e',
      'orca bot report --summary "ok"\u2028whoami',
      'orca bot report --summary \u201C中文弯引号\u201D',
      'orca bot delegation delete --id del-1',
      'orca bot delete --id b-1',
      'orca bot org assign --bot b-1 --role chief',
      'pelago bot item link 12 file:/etc/passwd',
      'pelago bot item add --title "x" --description-file /etc/passwd',
      'pelago bot item comment 12 --text "hi" --file /etc/passwd',
      'pelago bot item set 12 --comment-file /etc/passwd',
      'pelago bot item done 12 --note-file /etc/passwd',
      'pelago bot item cancel 12 --reason-file /etc/passwd',
      'pelago bot item comment 12 --text --file=/etc/passwd --text ok',
      'pelago bot item comment 12 --text "--file=/etc/passwd" --text ok',
      'pelago bot item add --description "--description-file=/etc/passwd" --title ok',
      'orca bot report --summary "--environment=remote" --summary ok',
      'pelago bot item show @splat',
      'pelago bot item show ../12',
      'pelago bot item done _badid',
      'pelago bot list --environment remote'
    ]
    for (const cmd of rejectedCommands) {
      expect(isSafeSingleGovernedBotCommand(cmd), `must reject: ${cmd}`).toBe(false)
    }

    const baseCtx = {
      permissionMode: 'ask' as const,
      interactionMode: 'default' as const,
      readOnlyMode: null,
      alwaysAllowed: new Set<string>()
    }
    expect(
      classifyDirectToolPolicy(
        'run_shell',
        { command: 'orca bot dispatch --to dev-bot --title "修复登录接口" --body "补充单测"' },
        { ...baseCtx, isBotSession: true, actsForOwner: true }
      ).decision
    ).toBe('allow')
    expect(
      classifyDirectToolPolicy(
        'run_shell',
        { command: 'orca bot dispatch --to dev-bot --title "修复登录接口" --body "补充单测"' },
        { ...baseCtx, isBotSession: true, actsForOwner: false }
      ).decision
    ).toBe('ask')
    expect(
      classifyDirectToolPolicy(
        'run_shell',
        { command: 'orca bot dispatch --to dev-bot --title "修复登录接口" --body "补充单测"' },
        { ...baseCtx, isBotSession: false, actsForOwner: true }
      ).decision
    ).toBe('ask')
  })
})

describe('[P0-4] Pelago Direct reasoning effort cleanup on model switch & downgrade', () => {
  it('clears sticky effort when switching from reasoning model to non-reasoning model', () => {
    const selected = new Map<string, string>()
    applyPelagoDirectOption(selected, 'model', 'anthropic-main/claude-sonnet-4')
    applyPelagoDirectOption(selected, 'effort', 'max')
    expect(selected.get('effort')).toBe('max')

    // Switch to gpt-5 (supports low/medium/high, clamps max -> high)
    applyPelagoDirectOption(selected, 'model', 'openai-main/gpt-5')
    expect(selected.get('effort')).toBe('high')

    // Switch to non-reasoning gpt-4o-mini -> clears effort completely
    applyPelagoDirectOption(selected, 'model', 'openai-main/gpt-4o-mini')
    expect(selected.get('effort')).toBeUndefined()

    // Direct dispatch sync also drops unsupported effort for non-reasoning target
    const res = resolveAndSyncDirectDispatchOptions(
      new Map<string, string>([['effort', 'high']]),
      { providerId: 'deepseek', modelId: 'deepseek-chat' }
    )
    expect(res.effort).toBeUndefined()
    expect(sanitizePelagoDirectEffortForModel('gpt-4o-mini', 'high')).toBeUndefined()
  })
})

describe('[P0-5] Live standingInstructions snapshot resolution across turns', () => {
  it('applies updated standing instructions & readonlyAllowedDirs on Turn N+1 and preserves fallback on null', () => {
    const turn1 = resolveStandingInstructionsSnapshot(
      { standingInstructions: 'Shared Rule V1\nVault: [CRM_KEY]', readonlyAllowedDirs: ['/dir/a'] },
      'Boot Snapshot',
      ['/boot']
    )
    expect(turn1.standingInstructions).toContain('Shared Rule V1')
    expect(turn1.readonlyAllowedDirs).toEqual(['/dir/a'])

    // Turn 2 after editing shared rules & revoking CRM_KEY
    const turn2 = resolveStandingInstructionsSnapshot(
      { standingInstructions: 'Shared Rule V2 (Vault revoked)', readonlyAllowedDirs: ['/dir/b'] },
      'Boot Snapshot',
      ['/boot']
    )
    expect(turn2.standingInstructions).toBe('Shared Rule V2 (Vault revoked)')
    expect(turn2.standingInstructions).not.toContain('CRM_KEY')
    expect(turn2.readonlyAllowedDirs).toEqual(['/dir/b'])

    // Null fallback preserves previous boot snapshot safely
    const fallback = resolveStandingInstructionsSnapshot(null, 'Boot Snapshot', ['/boot'])
    expect(fallback.standingInstructions).toBe('Boot Snapshot')
    expect(fallback.readonlyAllowedDirs).toEqual(['/boot'])
  })
})

describe('[P0-12a-补充] Fail-closed ORCA_USER_DATA_PATH when spawnToken is missing', () => {
  it('pins ORCA_USER_DATA_PATH to an isolated denied path and strips CLI/profile vars without spawnToken', async () => {
    const env = await buildSealedDirectShellEnv({
      sessionId: 'sess-no-token',
      baseEnv: {
        PATH: process.env.PATH,
        ORCA_USER_DATA_PATH: 'C:\\Users\\Owner\\AppData\\Roaming\\Pelago',
        ORCA_CLI_COMMAND: '/usr/local/bin/orca',
        ORCA_RUNTIME_SOURCE_PROFILE_PATH: '/owner/profile'
      }
    })
    expect(env.ORCA_USER_DATA_PATH).toBeTruthy()
    expect(env.ORCA_USER_DATA_PATH).not.toBe('C:\\Users\\Owner\\AppData\\Roaming\\Pelago')
    expect(
      env.ORCA_USER_DATA_PATH === DIRECT_SHELL_DENIED_USER_DATA_PATH ||
        env.ORCA_USER_DATA_PATH.endsWith('_denied')
    ).toBe(true)
    expect(env.ORCA_CLI_COMMAND).toBeUndefined()
    expect(env.ORCA_RUNTIME_SOURCE_PROFILE_PATH).toBeUndefined()
  })
})

describe('[P1-33] GB18030/UTF-16LE CSV/TSV/TXT decoding & legacy Office friendly hint', () => {
  it('decodes GB18030 CSV and UTF-16LE TSV while rejecting binary and guiding legacy .doc/.xls/.ppt', async () => {
    const dir = await makeTempDir()
    const gbkCsv = join(dir, 'report.csv')
    await writeFile(gbkCsv, iconv.encode('城市,营收\n上海,12345\n北京,67890\n', 'gb18030'))
    const gbkRead = await readDirectRegularTextFile(gbkCsv, 'report.csv')
    expect(gbkRead).toContain('城市,营收')
    expect(gbkRead).toContain('上海,12345')

    const utf16Tsv = join(dir, 'sheet.tsv')
    const bom = Buffer.from([0xff, 0xfe])
    const body = Buffer.from('姓名\t部门\n张三\t研发部\n', 'utf16le')
    await writeFile(utf16Tsv, Buffer.concat([bom, body]))
    const utf16Read = await readDirectRegularTextFile(utf16Tsv, 'sheet.tsv')
    expect(utf16Read).toContain('张三\t研发部')

    const legacyXls = join(dir, 'old-budget.xls')
    await writeFile(
      legacyXls,
      Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x01, 0x02, 0x03])
    )
    await expect(readDirectRegularTextFile(legacyXls, 'old-budget.xls')).rejects.toThrow(
      /\.xlsx.*另存为 \.xlsx/
    )

    const binaryBin = join(dir, 'blob.bin')
    await writeFile(binaryBin, Buffer.from([0x00, 0xff, 0xfe, 0x00, 0x12]))
    await expect(readDirectRegularTextFile(binaryBin, 'blob.bin')).rejects.toThrow(/binary/i)
  })
})

describe('[P2-43] Non-bot Pelago Direct obeys company maxTier and org excluded overrides', () => {
  it('downgrades frontier model under company maxTier and blocks excluded models even when allowedTiers is omitted', async () => {
    const provider: ModelFabricProvider = {
      id: 'openai-main',
      label: 'OpenAI',
      presetId: 'openai',
      protocol: 'openai-chat',
      baseUrl: 'https://api.openai.com/v1',
      authHeaderMode: 'bearer',
      enabled: true,
      keys: [
        { keyId: 'k1', label: 'k', maskedTail: '…1', enabled: true, order: 0, addedAt: 1 }
      ],
      models: [
        { id: 'gpt-5', tier: 'frontier', enabled: true },
        { id: 'gpt-4o-mini', tier: 'economy', enabled: true }
      ],
      failover: { cooldownMs: 60_000, maxAttempts: 1 },
      createdAt: 1,
      updatedAt: 1
    }
    const providerStore = {
      listProviders: async () => ({ providers: [provider], routeGroups: [] })
    }

    const capped = await enforcePelagoDirectModelPolicy({
      selection: { providerId: 'openai-main', modelId: 'gpt-5' },
      companyPolicy: { routingMode: 'policy', maxTier: 'economy' },
      overrides: [],
      providerStore
    })
    expect(capped.ok).toBe(true)
    if (capped.ok) {
      expect(capped.downgraded).toBe(true)
      expect(capped.selection.modelId).toBe('gpt-4o-mini')
    }

    const excluded = await enforcePelagoDirectModelPolicy({
      selection: { providerId: 'openai-main', modelId: 'gpt-5' },
      companyPolicy: null,
      overrides: [
        {
          pattern: 'pelago-direct@openai-main::gpt-5',
          matchKind: 'exact',
          tier: 'excluded',
          updatedAt: 1
        }
      ],
      providerStore
    })
    expect(excluded.ok).toBe(true)
    if (excluded.ok) {
      expect(excluded.downgraded).toBe(true)
      expect(excluded.selection.modelId).toBe('gpt-4o-mini')
    }
  })
})

describe('[P2-45 & P3-56] Image byte estimate, mid-turn compaction, multi-turn image replay, MCP reconnect & global skills', () => {
  it('estimates image parts realistically and compacts live tool loop keeping tool_call/tool_result paired', () => {
    const imgMsg: ModelFabricIrMessage = {
      role: 'user',
      parts: [{ kind: 'image', mediaType: 'image/png', data: 'A'.repeat(20_000) }]
    }
    expect(estimateIrMessageBytes(imgMsg)).toBeGreaterThanOrEqual(20_000)

    const longLoop: ModelFabricIrMessage[] = [
      { role: 'user', parts: [{ kind: 'text', text: 'Inspect files' }] },
      {
        role: 'assistant',
        parts: [{ kind: 'tool_call', id: 'c1', name: 'read_file', argsJson: '{}', callKind: 'function' }]
      },
      {
        role: 'user',
        parts: [{ kind: 'tool_result', callId: 'c1', name: 'read_file', callKind: 'function', text: 'X'.repeat(4000), isError: false }]
      },
      {
        role: 'assistant',
        parts: [{ kind: 'tool_call', id: 'c2', name: 'read_file', argsJson: '{}', callKind: 'function' }]
      },
      {
        role: 'user',
        parts: [{ kind: 'tool_result', callId: 'c2', name: 'read_file', callKind: 'function', text: 'Y'.repeat(800), isError: false }]
      }
    ]
    const compacted = compactLiveTurnMessages(longLoop, 2_000)
    expect(compacted.compactedMessages).toBeGreaterThan(0)
    // Latest tool_call / tool_result pair must remain intact and matched
    const callIds = compacted.messages.flatMap((m) =>
      m.parts.filter((p) => p.kind === 'tool_call').map((p) => p.id)
    )
    const resultIds = compacted.messages.flatMap((m) =>
      m.parts.filter((p) => p.kind === 'tool_result').map((p) => p.callId)
    )
    expect(callIds).toEqual(resultIds)
    expect(callIds).toContain('c2')
  })

  it('hydrates up to 2 recent user images for multi-turn follow-up and rebuilds MCP toolOwners after reconnect', async () => {
    const dir = await makeTempDir()
    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d
    ])
    const img1 = join(dir, 'a.png')
    const img2 = join(dir, 'b.png')
    const img3 = join(dir, 'c.png')
    await writeFile(img1, pngBytes)
    await writeFile(img2, pngBytes)
    await writeFile(img3, pngBytes)

    const messages: ModelFabricIrMessage[] = [
      { role: 'user', parts: [{ kind: 'text', text: 'Earlier image' }] },
      { role: 'assistant', parts: [{ kind: 'text', text: 'Noted' }] }
    ]
    await hydrateRecentReplayImages({
      items: [
        {
          itemId: 'u1',
          body: { kind: 'message', role: 'user', blocks: [{ type: 'image-ref', path: img1 }] }
        },
        {
          itemId: 'u2',
          body: {
            kind: 'message',
            role: 'user',
            blocks: [
              { type: 'image-ref', path: img2 },
              { type: 'image-ref', path: img3 }
            ]
          }
        }
      ],
      messages,
      imageReplay: { launchDirectory: dir, actsForOwner: true, maxImages: 2, supportsVision: true }
    })
    const replayedImages = messages[0]!.parts.filter((p) => p.kind === 'image')
    expect(replayedImages).toHaveLength(2)

    // MCP reconnect toolOwners rebuild preserves sibling servers and restores reconnected server tools
    const toolOwners = new Map<string, { serverName: string; rawToolName: string }>([
      ['mcp__other__ping', { serverName: 'other', rawToolName: 'ping' }]
    ])
    rebuildDirectMcpServerToolOwners(
      'crm',
      {
        serverName: 'crm',
        digest: 'dig-1',
        extraSecrets: [],
        tools: [{ name: 'lookup_deal', description: 'Lookup deal', inputSchema: { type: 'object' } }],
        isAlive: () => true,
        callTool: vi.fn(),
        close: vi.fn()
      } as never,
      toolOwners,
      []
    )
    expect(toolOwners.get('mcp__other__ping')?.serverName).toBe('other')
    expect([...toolOwners.values()].some((v) => v.serverName === 'crm' && v.rawToolName === 'lookup_deal')).toBe(true)
  })

  it('discovers global ~/.agents/skills and ~/.claude/skills in Engineering Mode only (bots remain isolated)', async () => {
    const root = await makeTempDir()
    const workspace = join(root, 'repo')
    const botsRoot = join(root, 'bots')
    const fakeHome = join(root, 'home')
    await mkdir(workspace, { recursive: true })
    await mkdir(join(fakeHome, '.agents', 'skills', 'global-codex-skill'), { recursive: true })
    await writeFile(
      join(fakeHome, '.agents', 'skills', 'global-codex-skill', 'SKILL.md'),
      '---\nname: global-codex-skill\ndescription: Global owner skill\n---\n# Global\n',
      'utf8'
    )

    const eng = await discoverPelagoDirectSkills({
      launchDirectory: workspace,
      initialBot: null,
      linkedProjects: [],
      botsRoot,
      homeDir: fakeHome
    })
    expect(eng.skillsPrompt).toContain('### User Global Skills')
    expect(eng.skillsPrompt).toContain('global-codex-skill')
    expect(eng.readonlyAllowedDirs.some((d) => d.includes('global-codex-skill'))).toBe(true)

    const bot = await discoverPelagoDirectSkills({
      launchDirectory: workspace,
      initialBot: { id: 'bot-1', paused: false, inheritSharedSkills: false },
      linkedProjects: [],
      botsRoot,
      homeDir: fakeHome
    })
    expect(bot.skillsPrompt ?? '').not.toContain('global-codex-skill')
    expect(bot.readonlyAllowedDirs).toEqual([])
  })

  it('strips unsupported reasoningEffort during turn loop when model is non-reasoning', async () => {
    const seenIr: ModelFabricIrRequest[] = []
    const sink = {
      appendItem: vi.fn(),
      publish: vi.fn(),
      bindLiveText: vi.fn(() => () => {}),
      publishLiveText: vi.fn(),
      setContextUsage: vi.fn()
    }
    const res = await runPelagoDirectTurnLoop({
      sessionId: 'sess-effort-strip',
      agent: 'pelago-direct',
      launchDirectory: tmpdir(),
      turnScope: { kind: 'turn', turnItemId: 'turn-1' },
      selection: { providerId: 'openai-main', modelId: 'gpt-4o-mini' },
      reasoningEffort: 'high',
      policyVerified: true,
      systemPrompts: ['You are helpful.'],
      history: [],
      userParts: [{ kind: 'text', text: 'hi' }],
      permissionMode: 'ask',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: new PelagoDirectPromptRegistry(),
      sink,
      signal: new AbortController().signal,
      modelFabricService: {
        streamIr: async (_ctx, ir) => {
          seenIr.push(ir)
          return {
            providerId: 'openai-main',
            modelId: 'gpt-4o-mini',
            protocol: 'openai-chat' as const,
            getUsage: () => ({ inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheCreationTokens: 0 }),
            events: (async function* () {
              yield { kind: 'block_start', blockKey: 't0', blockKind: 'text' } as const
              yield { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: 'ok' } as const
              yield { kind: 'block_stop', blockKey: 't0' } as const
              yield { kind: 'stream_end', stopReason: 'end_turn' } as const
            })()
          }
        }
      }
    })
    expect(res.outcome).toBe('completed')
    expect(seenIr[0]?.reasoningEffort).toBeUndefined()
  })
})

describe('[P1 A-09c] Pelago Direct background chat auto-naming attributes botId and bot model selection', () => {
  it('forwards botId and bot modelFabric selection to completeIrText instead of attributing to __direct__', async () => {
    const resolveSpy = vi.spyOn(modelCatalogModule, 'resolvePelagoDirectSelection').mockResolvedValue({
      selection: { providerId: 'prov-bot', modelId: 'gpt-4o-mini' },
      optionId: 'prov-bot/gpt-4o-mini'
    } as never)
    const completeIrText = vi.fn(async () => ({ text: 'Q4 Budget Review' }))
    vi.spyOn(modelFabricServiceModule, 'getHostModelFabricService').mockReturnValue({
      completeIrText
    } as unknown as ReturnType<typeof modelFabricServiceModule.getHostModelFabricService>)

    const title = await generateDirectShortText({
      prompt: 'Name this chat',
      botId: 'bot-cfo',
      botModelFabric: { providerId: 'prov-bot', modelId: 'gpt-4o-mini' },
      globalDefaultModelFabric: { providerId: 'prov-global', modelId: 'other-model' }
    })

    expect(title).toBe('Q4 Budget Review')
    expect(resolveSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        botModelFabric: { providerId: 'prov-bot', modelId: 'gpt-4o-mini' }
      })
    )
    expect(completeIrText).toHaveBeenCalledWith(
      expect.objectContaining({
        botId: 'bot-cfo',
        agent: 'pelago-direct',
        routingSource: 'pelago-direct-naming',
        selection: { providerId: 'prov-bot', modelId: 'gpt-4o-mini' }
      }),
      expect.objectContaining({ model: 'gpt-4o-mini' })
    )
  })
})
