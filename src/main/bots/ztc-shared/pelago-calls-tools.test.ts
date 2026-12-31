// Unit tests for synchronous `callsPelagoTools` predicate, defaults cache syncing, and dynamic recipient formatting.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { TOOL_ENTRANCE_TOOLS } from '../../../shared/ztc-bots/pelago-tool-entrance'
import { registerPelagoDirectRuntimeRecipientPredicate } from '../../pelago-direct/pelago-direct-collab-teammate-ops'
import {
  toolEntranceSection,
  updatedToolInstructions
} from '../../pelago-tools/entrance/tool-entrance-instructions'
import { reconcileToolEntranceOnStartup } from '../../pelago-tools/entrance/tool-entrance-runtime'
import type { MessageRow } from '../../runtime/orchestration/db/orchestration-records'
import {
  formatMessageBanner,
  isPelagoDirectRecipient,
  registerRecipientAgentResolver
} from '../../runtime/orchestration/mailbox/formatting/message-formatting'
import { supportedLegacyHints } from '../../runtime/rpc/orchestration/compatibility/orchestration-legacy-operation'
import { BOT_ORCA_CLI } from '../bot-cli-command'
import { botsRootFolder, localBotHomeFilesystem } from '../bot-home'
import { botRulesSections } from '../bot-preamble'
import { botRequestView, type BotRequestRecord } from '../bot-request-view'
import {
  callsPelagoTools,
  isToolEntranceEnabledCached,
  resetToolEntranceEnabledCache,
  usesToolEntrancePromptFallback
} from './pelago-calls-tools'
import {
  readZtcSharedDefaults,
  writeZtcSharedDefaults
} from './ztc-shared-defaults-and-skills'

const tempDirs: string[] = []
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-calls-tools-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  resetToolEntranceEnabledCache(false)
  registerRecipientAgentResolver(null)
  vi.restoreAllMocks()
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('callsPelagoTools synchronous predicate & defaults cache', () => {
  it('returns true for pelago-direct always, gates TOOL_ENTRANCE_ENGINES on cached switch, and false for others', () => {
    resetToolEntranceEnabledCache(false)
    expect(isToolEntranceEnabledCached()).toBe(false)
    expect(callsPelagoTools('pelago-direct')).toBe(true)
    expect(callsPelagoTools('antigravity')).toBe(false)
    expect(callsPelagoTools('codex')).toBe(false)
    expect(callsPelagoTools('claude')).toBe(false)
    expect(callsPelagoTools('opencode')).toBe(false)
    expect(callsPelagoTools(null)).toBe(false)
    expect(callsPelagoTools(undefined)).toBe(false)
    expect(usesToolEntrancePromptFallback('pelago-direct')).toBe(false)
    expect(usesToolEntrancePromptFallback('antigravity')).toBe(false)

    resetToolEntranceEnabledCache(true)
    expect(isToolEntranceEnabledCached()).toBe(true)
    expect(callsPelagoTools('pelago-direct')).toBe(true)
    expect(callsPelagoTools('antigravity')).toBe(true)
    expect(callsPelagoTools('codex')).toBe(true)
    expect(callsPelagoTools('claude')).toBe(false)
    expect(callsPelagoTools('opencode')).toBe(false)
    expect(usesToolEntrancePromptFallback('pelago-direct')).toBe(false)
    expect(usesToolEntrancePromptFallback('antigravity')).toBe(true)
    expect(usesToolEntrancePromptFallback('codex')).toBe(true)
    expect(usesToolEntrancePromptFallback('claude')).toBe(false)
  })

  it('updates cached state when reading or writing the default bots root, without clobbering on custom roots', async () => {
    const defaultRoot = botsRootFolder()
    const customRoot = makeTempDir()
    const fakeDefaultFs = {
      readText: async () => JSON.stringify({ toolEntranceEnabled: true }),
      makeDirectory: async () => undefined,
      writeText: async () => true
    }

    await readZtcSharedDefaults(fakeDefaultFs, defaultRoot)
    expect(callsPelagoTools('antigravity')).toBe(true)
    expect(callsPelagoTools('codex')).toBe(true)

    // Reading or writing a non-default root must not clobber the default root's cached flag.
    await writeZtcSharedDefaults({ toolEntranceEnabled: false }, localBotHomeFilesystem, customRoot)
    await readZtcSharedDefaults(localBotHomeFilesystem, customRoot)
    expect(callsPelagoTools('antigravity')).toBe(true)

    // Writing to the default root immediately flips the cached flag.
    await writeZtcSharedDefaults({ toolEntranceEnabled: false }, fakeDefaultFs, defaultRoot)
    expect(callsPelagoTools('antigravity')).toBe(false)

    await writeZtcSharedDefaults({ toolEntranceEnabled: true }, fakeDefaultFs, defaultRoot)
    expect(callsPelagoTools('codex')).toBe(true)

    // Unreadable default defaults.json resets cached flag to false.
    const failingFs = {
      readText: async () => {
        throw new Error('EACCES')
      }
    }
    await expect(readZtcSharedDefaults(failingFs, defaultRoot)).rejects.toThrow('EACCES')
    expect(callsPelagoTools('codex')).toBe(false)
  })

  it('invalidates botRulesSections cache key immediately when toolEntranceEnabled flips', () => {
    resetToolEntranceEnabledCache(false)
    const offRules = botRulesSections('antigravity', false, 'chief')
    expect(offRules.rules).toContain(`${BOT_ORCA_CLI} bot dispatch`)

    resetToolEntranceEnabledCache(true)
    const onRules = botRulesSections('antigravity', false, 'chief')
    expect(onRules.rules).toContain('`delegation_dispatch`')
    expect(onRules.block).not.toBe(offRules.block)
  })

  it('dynamically formats teammate_reply without run_shell for Antigravity/Codex when enabled', () => {
    const bots: Bot[] = [
      {
        id: 'bot-agy',
        name: 'Agy',
        hostId: LOCAL_EXECUTION_HOST_ID,
        folder: 'bot-agy',
        folderWorkspaceId: 'fw-agy',
        agent: 'antigravity',
        avatar: null,
        paused: false,
        notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
        members: [],
        slack: null,
        linear: null,
        github: null,
        chatSessionId: 'sess-agy',
        createdAt: 1,
        updatedAt: 1
      },
      {
        id: 'bot-direct',
        name: 'Direct',
        hostId: LOCAL_EXECUTION_HOST_ID,
        folder: 'bot-direct',
        folderWorkspaceId: 'fw-direct',
        agent: 'pelago-direct',
        avatar: null,
        paused: false,
        notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
        members: [],
        slack: null,
        linear: null,
        github: null,
        chatSessionId: 'sess-direct',
        createdAt: 1,
        updatedAt: 1
      }
    ]
    registerPelagoDirectRuntimeRecipientPredicate({
      bots: { list: () => bots }
    } as never)

    const msg: MessageRow = {
      id: 'msg_dyn_1',
      run_id: 'run_1',
      from_handle: 'orca_session_id:22222222-2222-4222-8222-222222222222',
      to_handle: 'bot:Agy',
      subject: 'Sync',
      body: 'Hello',
      type: 'question',
      priority: 'normal',
      thread_id: null,
      payload: null,
      read: 0,
      sequence: 1,
      created_at: '2026-12-31T00:00:00.000Z',
      delivered_at: null,
      sender_pane_key: null,
      whole_offer_operation_id: null
    }
    const req: BotRequestRecord = {
      fromBotId: 'bot-direct',
      fromBotName: 'Direct',
      toBotId: 'bot-agy',
      toBotName: 'Agy',
      purpose: 'question',
      depth: 1,
      askers: [{ kind: 'owner' }],
      request: 'Check',
      conversation: null
    }

    resetToolEntranceEnabledCache(false)
    expect(isPelagoDirectRecipient({ toHandle: 'bot:Agy' })).toBe(false)
    expect(formatMessageBanner(msg, { cliCommand: 'orca' })).toContain('orca orchestration reply')
    expect(botRequestView(req, 'msg_dyn_1', 'Direct').answer).toContain('orca orchestration reply')

    resetToolEntranceEnabledCache(true)
    expect(isPelagoDirectRecipient({ toHandle: 'bot:Agy' })).toBe(true)
    const banner = formatMessageBanner(msg, { cliCommand: 'orca' })
    expect(banner).toContain('`teammate_reply`')
    expect(banner).not.toContain('run_shell')
    const view = botRequestView(req, 'msg_dyn_1', 'Direct')
    expect(view.answer).toContain('`teammate_reply`')
    expect(view.answer).not.toContain('run_shell')
    const hints = supportedLegacyHints(
      msg,
      { role: 'coordinator', terminal_handle: 'bot:Agy' } as never,
      'pelago'
    )
    expect(hints[0]).toContain('`teammate_reply`')
    expect(hints[0]).not.toContain('run_shell')

    const directBanner = formatMessageBanner({ ...msg, to_handle: 'bot:Direct' })
    expect(directBanner).toContain('NEVER invoke run_shell')
  })

  it('primes cached toolEntranceEnabled once when mounting tool entrance on startup', async () => {
    vi.spyOn(localBotHomeFilesystem, 'readText').mockResolvedValue(
      JSON.stringify({ toolEntranceEnabled: true })
    )
    const fakeRuntime = {
      pelagoOrg: {
        store: () => ({
          saveToolEntranceKey: async () => {},
          findToolEntranceKey: async () => null,
          saveToolTicket: async () => {},
          markToolTicketDelivered: async () => {}
        }),
        listUndeliveredToolTickets: async () => []
      }
    } as never
    resetToolEntranceEnabledCache(false)
    await reconcileToolEntranceOnStartup(fakeRuntime)
    expect(callsPelagoTools('antigravity')).toBe(true)
    expect(callsPelagoTools('codex')).toBe(true)
  })

  it('keeps tool-entrance instructions concise with all TOOL_ENTRANCE_TOOLS and waiting/fallback rules', async () => {
    vi.spyOn(localBotHomeFilesystem, 'readText').mockResolvedValue(
      JSON.stringify({ toolEntranceEnabled: true })
    )
    expect(await toolEntranceSection('pelago-direct')).toBeNull()
    expect(await toolEntranceSection('claude')).toBeNull()
    const section = await toolEntranceSection('antigravity')
    expect(section).not.toBeNull()
    for (const tool of TOOL_ENTRANCE_TOOLS) {
      expect(section!).toContain(`\`${tool}\``)
      expect(updatedToolInstructions()).toContain(`\`${tool}\``)
    }
    expect(section!).toContain('Call them directly')
    expect(section!).toContain('if missing from your tool list')
    expect(section!).toContain('do not resend it')
    expect(updatedToolInstructions()).toContain('instructions updated')
    expect(updatedToolInstructions()).toContain('do not resend it')
  })
})
