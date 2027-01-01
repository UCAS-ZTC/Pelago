// 3-engine parity tests (pelago-direct, antigravity, codex) covering Step 2 fixes:
// controlled browser, pelago:// reference resolver, webAccessPolicy enforcement, and model/org routing.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { Bot, BotAgent } from '../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoModelCatalogEntry } from '../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoEmployeeTool } from '../../shared/ztc-bots/pelago-employee-tool-contract'
import { resolveEffectiveModelPolicy } from '../../shared/ztc-bots/pelago-model-policy-resolution'
import { codexStructuredLaunchPart } from '../codex/structured/launch/codex-structured-launch-resolution'
import { SessionMcpTools } from '../mcp-servers/session-mcp-tools'
import { filterEligibleCatalogEntries } from '../bots/pelago-model-routing/pelago-model-candidate-ranking'
import { resolveFailedModelFabricTarget } from '../bots/pelago-model-routing/pelago-quota-failover-state'
import { buildPelagoBatchCompletePrompt } from '../bots/pelago-org/pelago-delegation-prompts'
import { buildIsolatedCodeChangesHint } from '../bots/ztc-shared/pelago-org-command-hints'
import {
  setHostControlledBrowserBridge,
  type ControlledBrowserActionRequest,
  type ControlledBrowserHostBridge,
  type ControlledBrowserTargetPeek
} from '../pelago-direct/pelago-direct-browser-port'
import { registerHostDirectReferenceResolver } from '../pelago-direct/pelago-direct-reference-tool'
import { createEngineBench, type EngineBench } from './employee-engines.test-fixture'
import { runEmployeeTool } from './employee-native-tool-run'

let bench: EngineBench
let browserCalls: ControlledBrowserActionRequest[] = []
let currentPeek: ControlledBrowserTargetPeek = {
  hasOpenPage: false,
  currentUrl: '',
  pageTitle: '',
  challengeDetected: false,
  element: null
}

vi.mock('./employee-tool-context', () => ({
  employeeOfSession: (_runtime: unknown, sessionId: string) =>
    sessionId === 'chat-1' ? { bot: bench.bot, isIsolatedStep: false } : null,
  employeeToolContext: async (_deps: unknown, _emp: unknown, input: { permission: string }) => ({
    ...bench.context(),
    permissionMode: input.permission
  })
}))

const mockBrowserBridge: ControlledBrowserHostBridge = {
  executeAction: async (req) => {
    browserCalls.push(req)
    if (req.kind === 'screenshot') {
      return {
        ok: true,
        currentUrl: 'https://docs.python.org/3/',
        pageTitle: 'Python Docs',
        text: 'Screenshot captured.',
        image: {
          mediaType: 'image/png',
          data: Buffer.from('FAKEPNG').toString('base64'),
          width: 100,
          height: 100
        }
      }
    }
    return {
      ok: true,
      currentUrl: req.kind === 'open' ? req.url : 'https://docs.python.org/3/',
      pageTitle: 'Python Docs',
      text: `Handled ${req.kind}${req.kind === 'scroll' ? ` (${req.direction})` : ''}`
    }
  },
  peekTarget: () => currentPeek,
  closeSession: async () => undefined,
  destroyAll: async () => undefined,
  getStatus: async () => ({
    available: true,
    partitionName: 'pelago-bot-browser',
    signedInDomainCount: 0,
    signedInDomains: [],
    activeBotPages: 1,
    loginWindowOpen: false
  }),
  openOwnerLoginWindow: async () => ({ ok: true, openedUrl: '', alreadyOpen: false }),
  clearSession: async () => ({ ok: true, clearedDomains: 0, closedBotPages: 0 })
}

const runFor = (
  agent: BotAgent,
  tool: PelagoEmployeeTool,
  args: Record<string, unknown>,
  permission: 'ask' | 'accept-edits' | 'full-access' = 'accept-edits'
) => {
  bench.bot.agent = agent
  return runEmployeeTool(
    { runtime: {}, collab: {}, folderOf: async () => bench.home, readSessionActsForOwner: () => true } as never,
    {
      bot: bench.bot,
      sessionId: 'chat-1',
      permission,
      tool,
      args,
      signal: new AbortController().signal
    }
  )
}

beforeEach(async () => {
  bench = await createEngineBench()
  browserCalls = []
  currentPeek = {
    hasOpenPage: true,
    currentUrl: 'https://docs.python.org/3/',
    pageTitle: 'Python Docs',
    challengeDetected: false,
    element: {
      ref: 'e2',
      tag: 'button',
      role: 'button',
      label: 'Next Page',
      isPassword: false,
      isCaptchaLike: false
    }
  }
  setHostControlledBrowserBridge(mockBrowserBridge)
})

afterEach(() => {
  setHostControlledBrowserBridge(null)
  registerHostDirectReferenceResolver(null)
  return bench.dispose()
})

describe('controlled browser & pelago:// reference parity across all three engines', () => {
  it.each(['pelago-direct', 'antigravity', 'codex'] as const)(
    'runs open, scroll, approval-gated click, and sandboxed screenshot --out on %s',
    async (agent) => {
      bench.setPolicy('balanced')
      bench.sheets.length = 0
      bench.audits.length = 0
      browserCalls = []

      const opened = await runFor(agent, 'browser_open', { url: 'https://docs.python.org/3/' })
      expect(opened).toMatchObject({ isError: false, text: expect.stringContaining('Handled open') })

      const scrolled = await runFor(agent, 'browser_scroll', { direction: 'down', pixels: 600 })
      expect(scrolled).toMatchObject({ isError: false, text: expect.stringContaining('Handled scroll (down)') })

      // Turning the page is looking; a button that acts on the site asks via owner approval sheet and records audit.
      expect((await runFor(agent, 'browser_click', { ref: 'e2' })).isError).toBe(false)
      expect(bench.sheets).toHaveLength(0)
      currentPeek = { ...currentPeek, element: { ...currentPeek.element!, label: 'Save' } }
      const clicked = await runFor(agent, 'browser_click', { ref: 'e2' })
      expect(clicked.isError).toBe(false)
      expect(bench.sheets).toHaveLength(1)
      expect(bench.sheets[0]?.action).toBe('exec.browser_action')

      // Ask mode in autonomous company policy also steps to an owner sheet (never dead-ends without a chat card).
      bench.setPolicy('autonomous')
      const askClicked = await runFor(agent, 'browser_click', { ref: 'e2' }, 'ask')
      expect(askClicked.isError).toBe(false)
      expect(bench.sheets).toHaveLength(2)

      // Screenshot saves inside workspace when --out is given, and blocks path traversal.
      const shot = await runFor(agent, 'browser_screenshot', { save_as: 'captures/page.png' })
      expect(shot.isError).toBe(false)
      expect(shot.text).toContain('Saved screenshot to: captures/page.png')
      expect(await readFile(join(bench.home, 'captures', 'page.png'), 'utf8')).toBe('FAKEPNG')

      // It never takes the place of a file that is there, and is always a picture file.
      const again = await runFor(agent, 'browser_screenshot', { save_as: 'captures/page.png' })
      expect(again).toMatchObject({ isError: true, text: expect.stringContaining('already') })
      const notes = await runFor(agent, 'browser_screenshot', { save_as: 'captures/notes.md' })
      expect(notes).toMatchObject({ isError: true, text: expect.stringContaining('.png') })

      const escaped = await runFor(agent, 'browser_screenshot', { save_as: '../../../escape.png' })
      expect(escaped.isError).toBe(true)

      // SSRF & password/CAPTCHA blocks hold identically.
      const ssrf = await runFor(agent, 'browser_open', { url: 'http://127.0.0.1:6768/' })
      expect(ssrf.isError).toBe(true)
    }
  )

  it.each(['pelago-direct', 'antigravity', 'codex'] as const)(
    'resolves pelago:// references via resolve_reference on %s',
    async (agent) => {
      registerHostDirectReferenceResolver(async (uri, options) => ({
        uri,
        kind: 'memory',
        id: 'ops',
        title: 'Ops notes',
        summary: 'Ops notes summary',
        exists: true,
        denied: false,
        pointerCard: `[ref ${uri}] Ops notes`,
        ...(options.full ? { body: 'Full scrubbed body.' } : {})
      }))
      const card = await runFor(agent, 'resolve_reference', { uri: 'pelago://memory/ops' })
      expect(card).toMatchObject({ isError: false, text: expect.stringContaining('[ref pelago://memory/ops]') })
      const full = await runFor(agent, 'resolve_reference', { uri: 'pelago://memory/ops', full: true })
      expect(full).toMatchObject({ isError: false, text: expect.stringContaining('Full scrubbed body.') })
    }
  )
})

describe('webAccessPolicy enforcement parity across pelago-direct, antigravity, and codex', () => {
  it('enforces disabled web access and domain allow/block lists on pelago-direct and antigravity ACP', async () => {
    bench.setPolicy('balanced')

    // 1. Disabled -> refused everywhere.
    bench.setWebAccessPolicy({ enabled: false, allowedDomains: [], blockedDomains: [] })
    expect(await bench.askDirect('web_fetch', { url: 'https://docs.python.org/3/' })).toBe('refused')
    expect(await bench.askDirect('web_search', { query: 'python' })).toBe('refused')
    expect(await bench.askAcp({ kind: 'fetch', rawInput: { url: 'https://docs.python.org/3/' } })).toBe('refused')
    expect(
      await bench.askAcp({
        kind: 'read',
        name: 'read_url_content',
        rawInput: { uri: 'https://docs.python.org/3/' }
      })
    ).toBe('refused')
    expect(await bench.askAcp({ kind: 'search', name: 'search_web', rawInput: { query: 'python' } })).toBe('refused')
    expect((await runFor('codex', 'browser_open', { url: 'https://docs.python.org/3/' })).isError).toBe(true)

    // 2. Allowed/blocked domains -> allowed site runs, disallowed/blocked refused on both engines.
    bench.setWebAccessPolicy({
      enabled: true,
      allowedDomains: ['docs.python.org'],
      blockedDomains: ['blocked.example']
    })
    expect(await bench.askDirect('web_fetch', { url: 'https://docs.python.org/3/' })).toBe('runs')
    expect(await bench.askDirect('web_fetch', { url: 'https://other.example/' })).toBe('refused')
    expect(await bench.askAcp({ kind: 'fetch', rawInput: { url: 'https://docs.python.org/3/' } })).toBe('runs')
    expect(await bench.askAcp({ kind: 'fetch', rawInput: { url: 'https://other.example/' } })).toBe('refused')
    expect(
      await bench.askAcp({
        kind: 'search',
        name: 'search_web',
        rawInput: { query: 'docs', domain: 'blocked.example' }
      })
    ).toBe('refused')
    expect(
      await bench.askAcp({
        kind: 'search',
        name: 'search_web',
        rawInput: { query: 'docs', domain: 'docs.python.org' }
      })
    ).toBe('runs')
  })

  it('disables Codex built-in web_search in threadConfig whenever web access is off or domain-scoped', async () => {
    const resolveWithPolicy = async (policy: {
      enabled: boolean
      allowedDomains: string[]
      blockedDomains: string[]
    }) => {
      const part = codexStructuredLaunchPart({
        resolveLaunchArgs: () => [],
        savedSession: { hasProviderTurn: async () => false },
        resolveCommand: () => ({ command: 'codex', prefixArgs: [] }),
        resolveSessionWebAccessPolicy: async () => policy
      })
      const record = {
        sessionId: 'chat-1',
        provider: 'codex',
        accountHome: { agent: 'codex', path: '/tmp/codex-home' },
        providerHandleChain: [],
        options: {}
      } as unknown as AgentSessionRecord
      const res = await part(
        {
          record,
          launchDirectory: async () => bench.home,
          baseEnvironment: async () => ({}),
          launchEnv: () => ({}),
          environment: async () => ({}),
          visuals: async () => null,
          instructions: async () => null,
          toolServers: async () => SessionMcpTools.none,
          linkedSkills: async () => ({ root: null, projects: [] }),
          linkedSkillsRefused: () => {},
          commandSettings: () => ({}),
          readOnly: null,
          toolFree: false
        },
        { sessionId: 'chat-1', agent: 'codex' } as never
      )
      return res.launch.threadConfig
    }

    expect(
      await resolveWithPolicy({ enabled: false, allowedDomains: [], blockedDomains: [] })
    ).toMatchObject({ web_search: 'disabled' })
    expect(
      await resolveWithPolicy({ enabled: true, allowedDomains: ['docs.python.org'], blockedDomains: [] })
    ).toMatchObject({ web_search: 'disabled' })
    expect(
      await resolveWithPolicy({ enabled: true, allowedDomains: [], blockedDomains: ['bad.example'] })
    ).toMatchObject({ web_search: 'disabled' })
    expect(
      await resolveWithPolicy({ enabled: true, allowedDomains: [], blockedDomains: [] })
    ).toBeUndefined()
  })
})

describe('model routing, failover, and delegation parity across engines', () => {
  it('binds compatible Model Routing Center entries to preferredAgent for codex and antigravity, not only pelago-direct', () => {
    const catalogEntry: PelagoModelCatalogEntry = {
      key: 'pelago-direct@ztc::gpt-5-mini',
      agent: 'pelago-direct',
      providerId: 'ztc',
      compatibleAgents: ['pelago-direct', 'codex', 'antigravity'],
      modelId: 'gpt-5-mini',
      displayName: 'gpt-5-mini',
      tier: 'economy',
      specialties: ['tool_use'],
      billingKind: 'api',
      quotaWeight: 1,
      pricingSource: 'estimated',
      source: 'default',
      isNewDiscovery: false,
      isCustomOnly: false,
      defaultTier: 'economy',
      defaultSpecialties: [],
      defaultBillingKind: 'api',
      defaultQuotaWeight: 1,
      botToolsOff: false,
      installed: true,
      health: 'healthy'
    }
    const policy = resolveEffectiveModelPolicy({ company: null, departmentChain: [] })
    for (const preferredAgent of ['pelago-direct', 'codex', 'antigravity'] as const) {
      const eligible = filterEligibleCatalogEntries({
        entries: [catalogEntry],
        policy,
        effectiveCeiling: 'frontier',
        requiresTools: true,
        allowHttpDirect: true,
        preferredAgent
      })
      expect(eligible[0]?.agent, preferredAgent).toBe(preferredAgent)
    }
  })

  it('retains bot modelFabric providerId during quota failover target resolution for codex as well as pelago-direct', () => {
    const codexBot = {
      id: 'b-codex',
      name: 'Codex',
      agent: 'codex',
      modelFabric: { providerId: 'ztc-fuse', modelId: 'gpt-5' }
    } as unknown as Bot
    expect(
      resolveFailedModelFabricTarget({ bot: codexBot, failedAgent: 'codex', failedModel: 'gpt-5' })
    ).toEqual({ providerId: 'ztc-fuse', bareModel: 'gpt-5' })
  })

  it('gives matching Home briefing card and own-agent code worker hints to CLI engines', () => {
    const submitted = [
      {
        delegationId: 'D-1',
        assigneeBotId: 'b-1',
        title: 'Audit',
        status: 'submitted',
        summary: 'Done',
        autoCaptured: false
      }
    ] as unknown as PelagoDelegationRecord[]
    const cliBatch = buildPelagoBatchCompletePrompt('batch-1', submitted, new Map([['b-1', 'Mei']]), {
      useNativeCollabTools: false
    })
    const directBatch = buildPelagoBatchCompletePrompt('batch-1', submitted, new Map([['b-1', 'Mei']]), {
      useNativeCollabTools: true
    })
    expect(cliBatch).toContain('bot card upsert')
    expect(directBatch).toContain('dashboard_card_upsert')
    expect(buildIsolatedCodeChangesHint(false, 'codex')).toContain('--agent codex')
    expect(buildIsolatedCodeChangesHint(false, 'antigravity')).toContain('--agent antigravity')
  })
})
