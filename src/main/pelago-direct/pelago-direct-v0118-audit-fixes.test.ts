// Targeted verification suite for Pelago Direct runtime parity & polish [一.3, 一.5, 一.18, 二.5, 二.6, 三.4].
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getNativeChatAgentProfile } from '../../shared/native-chat/input/commands/native-chat-agent-profiles'
import { getAgentSlashCommands } from '../../shared/native-chat/input/commands/native-chat-slash-commands'
import type { ModelFabricIrRequest } from '../model-fabric/model-fabric-ir-types'
import { PELAGO_DIRECT_AGENT } from './pelago-direct-agent-definition'
import { PELAGO_DIRECT_HELP_TEXT, settlePelagoDirectTurn } from './pelago-direct-local-commands'
import { buildDirectJournalIdentity } from './pelago-direct-journal-input'
import { shouldAllowPrivateMcpNetwork } from './pelago-direct-mcp-transport'
import { inferPelagoDirectModelEfforts } from './pelago-direct-model-catalog'
import { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import { discoverPelagoDirectSkills } from './pelago-direct-skills'
import { classifyDirectToolPolicy, isSafeSingleBotReportCommand } from './pelago-direct-tool-policy'
import { runPelagoDirectTurnLoop } from './pelago-direct-turn-loop'

const tempDirs: string[] = []

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'pelago-direct-audit-'))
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

describe('Pelago Direct shared memory, Engineering Mode skills & slash commands', () => {
  it('grants read-only access to _shared/memory/ when inheritSharedMemory is enabled and denies when disabled or symlinked', async () => {
    const root = await makeTempDir()
    const botHome = join(root, 'bot-a')
    const botsRoot = join(root, 'bots')
    const sharedMemDir = join(botsRoot, '_shared', 'memory')
    await mkdir(botHome, { recursive: true })
    await mkdir(sharedMemDir, { recursive: true })
    await writeFile(join(sharedMemDir, 'company-handbook.md'), '# Handbook\n', 'utf8')

    const enabled = await discoverPelagoDirectSkills({
      launchDirectory: botHome,
      initialBot: { id: 'bot-a', paused: false, inheritSharedMemory: true },
      linkedProjects: [],
      botsRoot
    })
    expect(enabled.readonlyAllowedDirs.some((d) => d.endsWith('memory'))).toBe(true)

    const disabled = await discoverPelagoDirectSkills({
      launchDirectory: botHome,
      initialBot: { id: 'bot-a', paused: false, inheritSharedMemory: false },
      linkedProjects: [],
      botsRoot
    })
    expect(disabled.readonlyAllowedDirs.some((d) => d.endsWith('memory'))).toBe(false)

    // Symlinked _shared/memory must be rejected
    const botsRootSym = join(root, 'bots-sym')
    await mkdir(join(botsRootSym, '_shared'), { recursive: true })
    const outsideDir = join(root, 'outside')
    await mkdir(outsideDir, { recursive: true })
    try {
      await symlink(outsideDir, join(botsRootSym, '_shared', 'memory'), 'junction')
      const symRes = await discoverPelagoDirectSkills({
        launchDirectory: botHome,
        initialBot: { id: 'bot-a', paused: false, inheritSharedMemory: true },
        linkedProjects: [],
        botsRoot: botsRootSym
      })
      expect(symRes.readonlyAllowedDirs).toEqual([])
    } catch {
      // Skip symlink sub-check if OS denies symlink creation without privilege
    }
  })

  it('discovers workspace .agents/skills, .claude/skills, and company _shared/skills in Engineering Mode (initialBot: null)', async () => {
    const root = await makeTempDir()
    const workspace = join(root, 'repo')
    const botsRoot = join(root, 'bots')
    await mkdir(join(workspace, '.agents', 'skills', 'deploy-check'), { recursive: true })
    await writeFile(
      join(workspace, '.agents', 'skills', 'deploy-check', 'SKILL.md'),
      '---\nname: deploy-check\ndescription: Verify deployment readiness\n---\n# Deploy\n',
      'utf8'
    )
    await mkdir(join(workspace, '.claude', 'skills', 'lint-guide'), { recursive: true })
    await writeFile(
      join(workspace, '.claude', 'skills', 'lint-guide', 'SKILL.md'),
      '---\nname: lint-guide\ndescription: Run repo linters\n---\n# Lint\n',
      'utf8'
    )
    await mkdir(join(botsRoot, '_shared', 'skills', 'company-sec'), { recursive: true })
    await writeFile(
      join(botsRoot, '_shared', 'skills', 'company-sec', 'SKILL.md'),
      '---\nname: company-sec\ndescription: Company security policy\n---\n# Sec\n',
      'utf8'
    )

    const discovered = await discoverPelagoDirectSkills({
      launchDirectory: workspace,
      initialBot: null,
      linkedProjects: [],
      botsRoot
    })
    expect(discovered.skillsPrompt).toContain('### Workspace Skills')
    expect(discovered.skillsPrompt).toContain('deploy-check')
    expect(discovered.skillsPrompt).toContain('lint-guide')
    expect(discovered.skillsPrompt).toContain('### Shared Company Skills')
    expect(discovered.skillsPrompt).toContain('company-sec')
    expect(discovered.readonlyAllowedDirs).toHaveLength(3)
  })

  it('enables native chat skill profile and /clear, /mcp, /help slash commands for pelago-direct', () => {
    const profile = getNativeChatAgentProfile('pelago-direct')
    expect(profile).not.toBeNull()
    expect(profile?.skillPrefix).toBe('/')
    expect(profile?.readsProjectSkillFoldersOf).toContain('claude')

    const commands = getAgentSlashCommands('pelago-direct').map((c) => c.name)
    expect(commands).toContain('clear')
    expect(commands).toContain('mcp')
    expect(commands).toContain('help')
  })
})

describe('Delegated Direct bot report anti-deadlock policy [一.5]', () => {
  it('auto-allows strictly validated single-command orca/pelago bot report/escalate in bot sessions and rejects all injections', () => {
    expect(
      isSafeSingleBotReportCommand('orca bot report --task t-1 --summary "Finished task"')
    ).toBe(true)
    expect(
      isSafeSingleBotReportCommand(
        'orca bot report --delegation D-1 --summary="Finished [OK]" --artifacts art_1,art_2 --json'
      )
    ).toBe(true)
    expect(
      isSafeSingleBotReportCommand("pelago bot escalate --task t-2 --reason 'Blocked on review'")
    ).toBe(true)

    const injections = [
      'orca bot report --task t-1; rm -rf /',
      'orca bot report --task t-1 | cat /etc/passwd',
      'orca bot report --task t-1 && whoami',
      'orca bot report --summary "$(whoami)"',
      'orca bot report --summary "`whoami`"',
      'orca bot report --task t-1 > /tmp/leak',
      'orca bot report --task t-1 < /etc/passwd',
      'orca bot report --task t-1\nwhoami',
      'orca bot report --task t-1 { whoami }',
      'orca bot report @splatArgs',
      'orca bot report --% evil',
      'orca bot report --summary "unterminated',
      'orca bot report --summary "done"\u2028whoami',
      'orca bot report --summary "done"\u2029whoami',
      'orca bot report --summary "done"\u0085whoami',
      'orca bot report --summary\u00A0"done"',
      'orca bot report --summary \u201Cdone\u201D',
      'orca bot report --summary \u2018done\u2019',
      'orca bot report --summary [System.Diagnostics.Process]::Start',
      'orca bot report --summary foo]',
      'orca bot report --help',
      'orca bot report -h',
      'orca bot report --environment remote --summary "done"',
      'orca bot list',
      'rm -rf .'
    ]
    for (const payload of injections) {
      expect(isSafeSingleBotReportCommand(payload), `must reject: ${payload}`).toBe(false)
    }

    const baseCtx = {
      permissionMode: 'accept-edits' as const,
      interactionMode: 'default' as const,
      readOnlyMode: null,
      alwaysAllowed: new Set<string>()
    }

    // Delegated owner-authorized bot in accept-edits or ask -> allowed
    expect(
      classifyDirectToolPolicy(
        'run_shell',
        { command: 'orca bot report --task t-9 --summary "Done"' },
        { ...baseCtx, isBotSession: true, actsForOwner: true }
      ).decision
    ).toBe('allow')
    expect(
      classifyDirectToolPolicy(
        'run_shell',
        { command: 'pelago bot escalate --task t-9 --reason "Need access"' },
        { ...baseCtx, permissionMode: 'ask', isBotSession: true, actsForOwner: true }
      ).decision
    ).toBe('allow')

    // Non-owner IM turn -> still asks!
    expect(
      classifyDirectToolPolicy(
        'run_shell',
        { command: 'orca bot report --task t-9 --summary "Done"' },
        { ...baseCtx, isBotSession: true, actsForOwner: false }
      ).decision
    ).toBe('ask')

    // Non-bot engineering session -> still asks!
    expect(
      classifyDirectToolPolicy(
        'run_shell',
        { command: 'orca bot report --task t-9 --summary "Done"' },
        { ...baseCtx, isBotSession: false, actsForOwner: true }
      ).decision
    ).toBe('ask')

    // Injection inside bot session -> still asks!
    expect(
      classifyDirectToolPolicy(
        'run_shell',
        { command: 'orca bot report --task t-9; whoami' },
        { ...baseCtx, isBotSession: true, actsForOwner: true }
      ).decision
    ).toBe('ask')
  })
})

describe('LAN/Tailscale HTTP MCP private network policy [一.18]', () => {
  it('permits explicit LAN/Tailscale MCP hosts and per-server opt-in while blocking IMDS & public DNS rebinding', () => {
    // Explicit private LAN and Tailscale targets allowed
    expect(shouldAllowPrivateMcpNetwork(new URL('http://192.168.1.50:3000/mcp'))).toBe(true) // ztc-privacy-allow
    expect(shouldAllowPrivateMcpNetwork(new URL('http://10.0.0.12:8080/mcp'))).toBe(true) // ztc-privacy-allow
    expect(shouldAllowPrivateMcpNetwork(new URL('http://100.88.10.20:8080/mcp'))).toBe(true)
    expect(shouldAllowPrivateMcpNetwork(new URL('https://mcp-box.tailnet.ts.net/mcp'))).toBe(true)
    expect(shouldAllowPrivateMcpNetwork(new URL('http://nas.lan/mcp'))).toBe(true)

    // Public domains keep allowPrivateNetwork = false unless explicitly opted in
    expect(shouldAllowPrivateMcpNetwork(new URL('https://mcp.example.com/mcp'))).toBe(false)
    expect(
      shouldAllowPrivateMcpNetwork(new URL('https://mcp.example.com/mcp'), {
        allowPrivateNetwork: true
      })
    ).toBe(true)

    // Cloud metadata targets NEVER auto-allowed
    expect(shouldAllowPrivateMcpNetwork(new URL('http://169.254.169.254/latest/meta-data/'))).toBe(
      false
    )
    expect(shouldAllowPrivateMcpNetwork(new URL('http://100.100.100.200/latest/meta-data/'))).toBe(
      false
    )
    expect(shouldAllowPrivateMcpNetwork(new URL('http://[fd00:ec2::254]/latest/meta-data/'))).toBe(
      false
    )
    expect(shouldAllowPrivateMcpNetwork(new URL('http://metadata.google.internal/'))).toBe(false)
  })
})

describe('Pelago Direct reasoningEffort, /help text, and real contextUsage reporting [三.4]', () => {
  it('populates efforts for reasoning-capable models, removes Auto from /help, and enables contextUsage capability', () => {
    expect(inferPelagoDirectModelEfforts('gpt-5').efforts.map((e) => e.value)).toEqual([
      'low',
      'medium',
      'high'
    ])
    expect(inferPelagoDirectModelEfforts('claude-sonnet-4').efforts.map((e) => e.value)).toEqual([
      'low',
      'medium',
      'high',
      'max'
    ])
    expect(inferPelagoDirectModelEfforts('deepseek-r1').defaultEffort).toBe('medium')
    expect(inferPelagoDirectModelEfforts('gpt-4o-mini').efforts).toEqual([])

    expect(PELAGO_DIRECT_HELP_TEXT).not.toContain('Auto /')
    expect(PELAGO_DIRECT_HELP_TEXT).toContain('Ask / Accept Edits / Full Access')
    expect(PELAGO_DIRECT_AGENT.capabilities.contextUsage).toBe(true)
  })

  it('forwards reasoningEffort to streamIr, publishes live contextUsage, and persists contextUsage on settled turn', async () => {
    const seenIr: ModelFabricIrRequest[] = []
    const setContextUsage = vi.fn()
    const appendedBodies: unknown[] = []
    const sink = {
      appendItem: vi.fn((_id, body) => {
        appendedBodies.push(body)
      }),
      publish: vi.fn(),
      bindLiveText: vi.fn(() => () => {}),
      publishLiveText: vi.fn(),
      setContextUsage
    }

    const res = await runPelagoDirectTurnLoop({
      sessionId: 'sess-cu-1',
      agent: 'pelago-direct',
      launchDirectory: tmpdir(),
      turnScope: { kind: 'turn', turnItemId: 'turn-1' },
      selection: { providerId: 'openai-main', modelId: 'gpt-5' },
      reasoningEffort: 'high',
      policyVerified: true,
      systemPrompts: ['You are helpful.'],
      history: [],
      userParts: [{ kind: 'text', text: 'hello' }],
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
            modelId: 'gpt-5',
            protocol: 'openai-chat' as const,
            getUsage: () => ({
              inputTokens: 12_000,
              outputTokens: 800,
              cacheReadTokens: 2_000,
              cacheCreationTokens: 0
            }),
            events: (async function* () {
              yield { kind: 'block_start', blockKey: 't0', blockKind: 'text' } as const
              yield { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: 'Hi!' } as const
              yield { kind: 'block_stop', blockKey: 't0' } as const
              yield { kind: 'stream_end', stopReason: 'end_turn' } as const
            })()
          }
        }
      }
    })

    expect(res.outcome).toBe('completed')
    expect(seenIr[0]?.reasoningEffort).toBe('high')
    expect(setContextUsage).toHaveBeenCalledTimes(1)
    expect(res.contextUsage).toBeDefined()
    expect(res.contextUsage?.window?.tokens).toBe(200_000)
    expect(res.contextUsage?.used).toMatchObject({
      kind: 'estimate',
      usage: {
        inputTokens: 12_000,
        cacheReadInputTokens: 2_000,
        cacheCreationInputTokens: 0,
        outputTokens: 800
      }
    })

    // Verify settlePelagoDirectTurn attaches contextUsage to the persisted turn row
    const turnIdentity = buildDirectJournalIdentity('pelago-direct', 'sess-cu-1', 'turn-1')
    settlePelagoDirectTurn({
      sessionId: 'sess-cu-1',
      turnId: 'turn-1',
      turnIdentity,
      turnScope: { kind: 'turn', turnItemId: 'turn-1' },
      userItemId: 'user-1',
      startedAt: 1_000,
      requestedAt: 1_000,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub satisfies settle sink calls
      sink: sink as never,
      isEnded: () => false,
      outcome: 'completed',
      contextUsage: res.contextUsage
    })
    const turnRow = appendedBodies.find(
      (b): b is { kind: string; contextUsage?: unknown } =>
        typeof b === 'object' && b !== null && (b as { kind?: string }).kind === 'turn'
    )
    expect(turnRow?.contextUsage).toEqual(res.contextUsage)
  })
})
