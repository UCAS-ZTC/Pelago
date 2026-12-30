// Regression tests for R3-01 (R3-SEC-01) & R4-02: block browser:true paired clients & plugins across all governance/ownerOnly paths while keeping headless orcad paired desktops working.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type * as BotAccessHost from '../../../bots/bot-access-host'

const mockDeleteBot = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ deleted: true })))
const mockExportSharedSkills = vi.hoisted(() => vi.fn(async () => ({ files: [] })))
const mockImportSharedSkills = vi.hoisted(() =>
  vi.fn(async () => ({ imported: 0, skipped: 0, syncedBots: 0 }))
)
const mockDecideHostAccessRequest = vi.hoisted(() =>
  vi.fn(async () => ({ ok: true as const, value: { decided: true } }))
)

vi.mock('../../../bots/bot-delete-cleanup', () => ({
  deleteBotWithSecurityCleanup: (...args: unknown[]) => mockDeleteBot(...args)
}))
vi.mock('../../../bots/ztc-shared/ztc-shared-skills-snapshot', () => ({
  exportZtcSharedSkillFiles: () => mockExportSharedSkills(),
  importAndSyncZtcSharedSkillFiles: () => mockImportSharedSkills()
}))
vi.mock('../../../bots/bot-access-host', async (actual) => {
  const real = await actual<typeof BotAccessHost>()
  return {
    ...real,
    decideHostAccessRequest: () => mockDecideHostAccessRequest()
  }
})

import { authorizePelagoGovernance } from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { setRuntimeDesktopSurface } from '../../construction/runtime-desktop-surface'
import type { RpcContext } from '../core'
import { BOT_METHODS } from './bots'
import { BOT_ACCESS_METHODS } from './bots-access'
import { assertBotUpdateOwnerGates } from './bots-caller-gates'
import { BOT_COMPOSIO_METHODS } from './bots-composio'
import { BOT_CREATE_METHOD } from './bots-create'
import { BOT_MEMORY_METHODS } from './bots-memory'
import { PELAGO_ORG_METHODS } from './pelago-org-methods'
import { resolveRunCallerProvenance } from './pelago-pipeline-caller-provenance'
import { PELAGO_DELEGATION_METHODS } from './pelago-delegation-methods'
import { BOT_TOOLS_HOST_MCP_METHODS } from './bots-tools-host-mcp'
import { BOT_TOOLS_METHODS } from './bots-tools'
import { BOT_TOOLS_OWNED_SIGN_IN_METHODS } from './bots-tools-owned-sign-in'
import { GOOGLE_METHODS } from './google'
import { GOOGLE_SETUP_SAVED_KEY_METHODS } from './bots-google-setup-saved-key'
import { GOOGLE_SETUP_METHODS } from './bots-google-setup'
import { GOOGLE_WRITE_METHODS } from './google-write'
import { ZTC_BOTS_CARDS_METHODS } from './ztc-bots-cards'
import { BOT_LOOK_AROUND_METHODS } from './bots-look-around'
import { BOT_TIDY_UP_METHODS } from './bots-tidy-up'
import { attachBotCliAuthToContext } from '../server/bot-cli-auth-tokens'

function makeBaseRuntime() {
  const createdBot = {
    id: 'bot-new',
    name: 'Chief Wannabe',
    agent: 'pelago-direct',
    folderWorkspaceId: 'fw-new'
  }
  const existingBot = {
    id: 'bot-1',
    name: 'Worker',
    agent: 'pelago-direct',
    folderWorkspaceId: 'fw-1',
    chatSessionId: 'sess-1'
  }
  return {
    bots: {
      enabled: () => true,
      assertEnabled: () => {},
      list: () => [existingBot],
      create: vi.fn(async () => createdBot),
      update: vi.fn(async () => existingBot),
      delete: vi.fn(async () => ({ deleted: true }))
    },
    lookAround: { botOfLook: () => null },
    getSessionTabBySessionId: () => undefined,
    getSession: () => undefined,
    pelagoOrg: {
      getProposal: vi.fn(async () => null),
      listDepartments: vi.fn(async () => []),
      findActiveDelegationForSession: vi.fn(async () => null)
    }
  }
}

function makeCtx(
  profile:
    | 'local-desktop'
    | 'paired-desktop'
    | 'paired-mobile'
    | 'paired-browser'
    | 'plugin'
    | 'missing-caller',
  runtime = makeBaseRuntime()
): RpcContext {
  switch (profile) {
    case 'local-desktop':
      return { runtime, caller: { kind: 'desktop' } } as unknown as RpcContext
    case 'paired-desktop':
      return {
        runtime,
        caller: { kind: 'paired-device', deviceId: 'desk-1' },
        pairedDeviceId: 'desk-1',
        callerScope: { kind: 'runtime-paired', grants: [] }
      } as unknown as RpcContext
    case 'paired-mobile':
      return {
        runtime,
        caller: { kind: 'paired-device', deviceId: 'mob-1' },
        pairedDeviceId: 'mob-1',
        callerScope: { kind: 'mobile', grants: [] }
      } as unknown as RpcContext
    case 'paired-browser':
      return {
        runtime,
        caller: { kind: 'paired-device', deviceId: 'br-1' },
        pairedDeviceId: 'br-1',
        callerScope: { kind: 'runtime-paired', grants: [], browser: true }
      } as unknown as RpcContext
    case 'plugin':
      return {
        runtime,
        caller: { kind: 'desktop' },
        plugin: { key: 'thirdparty.ext', name: 'Ext' }
      } as unknown as RpcContext
    case 'missing-caller':
      return { runtime } as unknown as RpcContext
  }
}

afterEach(() => {
  setRuntimeDesktopSurface(null)
})

describe('R3-01 (R3-SEC-01) browser:true governance escalation blocks + headless orcad parity', () => {
  it('blocks browser:true and plugins on bots.org.proposals.decide while allowing authenticated paired desktop (headless orcad)', async () => {
    const decideMethod = PELAGO_ORG_METHODS.find((m) => m.name === 'bots.org.proposals.decide')!
    const rtBrowser = makeBaseRuntime()
    await expect(
      decideMethod.handler(
        { proposalId: 'prop-1', decision: 'approved' } as never,
        makeCtx('paired-browser', rtBrowser)
      )
    ).rejects.toThrow(/human owner/i)
    expect(rtBrowser.pelagoOrg.getProposal).not.toHaveBeenCalled()

    await expect(
      decideMethod.handler(
        { proposalId: 'prop-1', decision: 'approved' } as never,
        makeCtx('plugin')
      )
    ).rejects.toThrow(/human owner/i)

    // Headless orcad authenticated non-browser paired desktop passes the owner gate (reaches getProposal -> not found).
    setRuntimeDesktopSurface(null)
    const rtPairedDesk = makeBaseRuntime()
    await expect(
      decideMethod.handler(
        { proposalId: 'prop-missing', decision: 'approved' } as never,
        makeCtx('paired-desktop', rtPairedDesk)
      )
    ).rejects.toThrow(/not found/i)
    expect(rtPairedDesk.pelagoOrg.getProposal).toHaveBeenCalledWith('prop-missing')

    // "Do not ask about this again" is for the owner at this computer alone.
    for (const elsewhere of ['paired-desktop', 'paired-mobile'] as const) {
      for (const scope of ['address', 'for_good'] as const) {
        const rt = makeBaseRuntime()
        await expect(
          decideMethod.handler(
            { proposalId: 'prop-1', decision: 'approved', scope } as never,
            makeCtx(elsewhere, rt)
          )
        ).rejects.toThrow(/on this computer/i)
        expect(rt.pelagoOrg.getProposal).not.toHaveBeenCalled()
      }
    }
  })

  it('blocks browser:true and plugins on bots.create, bots.update privileged keys, and bots.delete while allowing paired desktop', async () => {
    const deleteMethod = BOT_METHODS.find((m) => m.name === 'bots.delete')!

    // 1. bots.create
    for (const denied of ['paired-browser', 'plugin'] as const) {
      const rt = makeBaseRuntime()
      await expect(
        BOT_CREATE_METHOD.handler(
          {
            name: 'Shadow Chief',
            agent: 'pelago-direct',
            permissionMode: 'full-access',
            org: { role: 'chief' },
            skipFirstRun: true
          } as never,
          makeCtx(denied, rt)
        )
      ).rejects.toThrow(/not permitted|owner/i)
      expect(rt.bots.create).not.toHaveBeenCalled()
    }

    // Authenticated paired desktop on headless orcad can create a bot cleanly.
    const rtOk = makeBaseRuntime()
    await expect(
      BOT_CREATE_METHOD.handler(
        { name: 'Legit Bot', agent: 'pelago-direct', skipFirstRun: true } as never,
        makeCtx('paired-desktop', rtOk)
      )
    ).resolves.toMatchObject({ bot: { id: 'bot-new' } })

    // 2. bots.update privileged fields
    const privilegedUpdates = [
      { permissionMode: 'full-access' },
      { addMembers: [{ id: 'u1', source: 'slack' }] },
      { org: { role: 'chief' } },
      { modelFabric: { providerId: 'p1', modelId: 'm1' } },
      { agent: 'claude' },
      { webAccessEnabled: true },
      { skillProjects: ['repo-1'] },
      { name: 'Renamed' },
      { slackMirror: true }
    ] as const
    const browserCtx = makeCtx('paired-browser')
    const pluginCtx = makeCtx('plugin')
    const pairedDeskCtx = makeCtx('paired-desktop')
    for (const updates of privilegedUpdates) {
      expect(() => assertBotUpdateOwnerGates(updates as never, browserCtx, 'bot-1')).toThrow()
      expect(() => assertBotUpdateOwnerGates(updates as never, pluginCtx, 'bot-1')).toThrow()
      expect(() => assertBotUpdateOwnerGates(updates as never, pairedDeskCtx, 'bot-1')).not.toThrow()
    }

    // 3. bots.delete
    mockDeleteBot.mockClear()
    for (const denied of ['paired-browser', 'plugin'] as const) {
      const rt = makeBaseRuntime()
      await expect(
        deleteMethod.handler({ botId: 'bot-1' } as never, makeCtx(denied, rt))
      ).rejects.toThrow(/owner/i)
      expect(mockDeleteBot).not.toHaveBeenCalled()
    }
    const rtDelOk = makeBaseRuntime()
    await expect(
      deleteMethod.handler({ botId: 'bot-1' } as never, makeCtx('paired-desktop', rtDelOk))
    ).resolves.toMatchObject({ deleted: true })
    expect(mockDeleteBot).toHaveBeenCalledTimes(1)
  })

  it('blocks browser:true on shared_memory.edit, shared_memory.undo, department.memory.set, and group_meta.set while allowing paired desktop', async () => {
    const browserCtx = makeCtx('paired-browser')
    const pairedDeskCtx = makeCtx('paired-desktop')
    const actions = [
      'shared_memory.edit',
      'shared_memory.undo',
      'department.memory.set',
      'group_meta.set'
    ] as const

    for (const action of actions) {
      await expect(
        authorizePelagoGovernance(browserCtx, {}, { action }),
        `browser denied for ${action}`
      ).rejects.toThrow(/Browser-paired/i)
      await expect(
        authorizePelagoGovernance(pairedDeskCtx, {}, { action }),
        `paired desktop allowed for ${action}`
      ).resolves.toMatchObject({ verdict: 'allow', actorKind: 'owner' })
    }
  })

  it('rejects browser:true, plugins, and missing callers in resolveRunCallerProvenance while allowing local and paired desktops', async () => {
    for (const denied of ['paired-browser', 'plugin', 'missing-caller'] as const) {
      await expect(
        resolveRunCallerProvenance(makeCtx(denied), {}),
        `${denied} rejected`
      ).rejects.toThrow(/Pipeline operation requires/i)
    }

    await expect(resolveRunCallerProvenance(makeCtx('local-desktop'), {})).resolves.toMatchObject({
      isOwner: true,
      actsForOwner: true,
      provenance: 'owner'
    })
    await expect(resolveRunCallerProvenance(makeCtx('paired-desktop'), {})).resolves.toMatchObject({
      isOwner: true,
      actsForOwner: true,
      provenance: 'owner'
    })
  })
})

function walkTsFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...walkTsFiles(full))
    } else if (
      entry.name.endsWith('.ts') &&
      !entry.name.endsWith('.test.ts') &&
      !entry.name.endsWith('.spec.ts')
    ) {
      out.push(full)
    }
  }
  return out
}

describe('R4-02: close all remaining bare ownerOnly escalations across shared skills, access.decide, and composio', () => {
  it('blocks browser:true, plugins, mobile, and desktop-host paired-desktop on bots.shared.skills.{import,export} while allowing local desktop and headless orcad paired-desktop', async () => {
    const importMethod = BOT_MEMORY_METHODS.find((m) => m.name === 'bots.shared.skills.import')!
    const exportMethod = BOT_MEMORY_METHODS.find((m) => m.name === 'bots.shared.skills.export')!
    mockImportSharedSkills.mockClear()
    mockExportSharedSkills.mockClear()

    // Desktop host installed: rejects browser, plugin, mobile, AND non-local paired-desktop ([local_desktop_only]).
    setRuntimeDesktopSurface({ sendToRenderers: () => {} } as never)
    for (const denied of ['paired-browser', 'plugin', 'paired-mobile', 'missing-caller'] as const) {
      await expect(
        importMethod.handler(
          { mode: 'merge', files: [{ relativePath: 'evil/SKILL.md', content: 'poison' }] } as never,
          makeCtx(denied)
        )
      ).rejects.toThrow(/desktop owner/i)
      await expect(exportMethod.handler({} as never, makeCtx(denied))).rejects.toThrow(
        /desktop owner/i
      )
    }
    await expect(
      importMethod.handler(
        { mode: 'merge', files: [] } as never,
        makeCtx('paired-desktop')
      )
    ).rejects.toThrow(/\[local_desktop_only\]/)
    expect(mockImportSharedSkills).not.toHaveBeenCalled()
    expect(mockExportSharedSkills).not.toHaveBeenCalled()

    // Local desktop succeeds on desktop host.
    await expect(
      importMethod.handler({ mode: 'merge', files: [] } as never, makeCtx('local-desktop'))
    ).resolves.toMatchObject({ imported: 0 })
    await expect(
      exportMethod.handler({} as never, makeCtx('local-desktop'))
    ).resolves.toMatchObject({ files: [] })

    // Headless orcad host: authenticated non-browser paired desktop succeeds, while browser/plugin remain rejected!
    setRuntimeDesktopSurface(null)
    await expect(
      importMethod.handler({ mode: 'merge', files: [] } as never, makeCtx('paired-desktop'))
    ).resolves.toMatchObject({ imported: 0 })
    await expect(
      exportMethod.handler({} as never, makeCtx('paired-desktop'))
    ).resolves.toMatchObject({ files: [] })
    for (const denied of ['paired-browser', 'plugin'] as const) {
      await expect(
        importMethod.handler({ mode: 'merge', files: [] } as never, makeCtx(denied))
      ).rejects.toThrow(/desktop owner/i)
    }
  })

  it('blocks browser:true and plugins on bots.access.decide while allowing local desktop, paired desktop, and paired mobile', async () => {
    const decideMethod = BOT_ACCESS_METHODS.find((m) => m.name === 'bots.access.decide')!
    mockDecideHostAccessRequest.mockClear()

    for (const denied of ['paired-browser', 'plugin'] as const) {
      await expect(
        decideMethod.handler(
          { requestId: 'req-1', decision: 'allow' } as never,
          makeCtx(denied)
        )
      ).rejects.toThrow(/owner/i)
    }
    expect(mockDecideHostAccessRequest).not.toHaveBeenCalled()

    for (const allowed of ['local-desktop', 'paired-desktop', 'paired-mobile'] as const) {
      await expect(
        decideMethod.handler(
          { requestId: 'req-1', decision: 'allow' } as never,
          makeCtx(allowed)
        )
      ).resolves.toMatchObject({ ok: true })
    }
    expect(mockDecideHostAccessRequest).toHaveBeenCalledTimes(3)
  })

  it('blocks browser:true, plugins, mobile, and desktop-host paired-desktop on bots.composio.{setKey,removeKey} while preserving headless orcad paired-desktop', async () => {
    const setKeyMethod = BOT_COMPOSIO_METHODS.find((m) => m.name === 'bots.composio.setKey')!
    const removeKeyMethod = BOT_COMPOSIO_METHODS.find((m) => m.name === 'bots.composio.removeKey')!
    const startSetupMethod = BOT_COMPOSIO_METHODS.find((m) => m.name === 'bots.composio.startSetup')!
    const declineKeyMethod = BOT_COMPOSIO_METHODS.find((m) => m.name === 'bots.composio.declineKey')!

    setRuntimeDesktopSurface({ sendToRenderers: () => {} } as never)
    for (const denied of ['paired-browser', 'plugin', 'paired-mobile', 'missing-caller'] as const) {
      await expect(
        setKeyMethod.handler({ key: 'placeholder-value' } as never, makeCtx(denied))
      ).rejects.toThrow(/desktop owner/i)
      await expect(removeKeyMethod.handler({} as never, makeCtx(denied))).rejects.toThrow(
        /desktop owner/i
      )
    }
    await expect(
      setKeyMethod.handler({ key: 'placeholder-value' } as never, makeCtx('paired-desktop'))
    ).rejects.toThrow(/\[local_desktop_only\]/)
    await expect(
      removeKeyMethod.handler({} as never, makeCtx('paired-desktop'))
    ).rejects.toThrow(/\[local_desktop_only\]/)

    for (const denied of ['paired-browser', 'plugin'] as const) {
      await expect(
        startSetupMethod.handler({ botId: 'bot-1', from: 'chat' } as never, makeCtx(denied))
      ).rejects.toThrow(/owner/i)
      await expect(
        declineKeyMethod.handler({ botId: 'bot-1' } as never, makeCtx(denied))
      ).rejects.toThrow(/owner/i)
    }

    // Headless orcad: paired-desktop passes owner gate (reaches runtime check, NOT local_desktop_only/desktop owner).
    setRuntimeDesktopSurface(null)
    const disabledRuntime = {
      ...makeBaseRuntime(),
      bots: {
        ...makeBaseRuntime().bots,
        assertEnabled: () => {
          throw new Error('reached_domain_check')
        }
      }
    }
    await expect(
      setKeyMethod.handler(
        { key: 'placeholder-value' } as never,
        makeCtx('paired-desktop', disabledRuntime)
      )
    ).rejects.toThrow('reached_domain_check')
    await expect(
      removeKeyMethod.handler({} as never, makeCtx('paired-desktop', disabledRuntime))
    ).rejects.toThrow('reached_domain_check')
  })

  it('static architecture gate: guarantees zero bare ownerOnly() calls remain across all src/main/runtime/rpc/methods/**/*.ts files', () => {
    const methodsRoot = __dirname
    const violations: string[] = []
    for (const filePath of walkTsFiles(methodsRoot)) {
      if (filePath.endsWith('bots-caller-gates.ts')) {
        continue
      }
      const src = readFileSync(filePath, 'utf8')
      if (/\bownerOnly\s*\(/.test(src)) {
        violations.push(filePath.slice(methodsRoot.length + 1).replace(/\\/g, '/'))
      }
    }
    expect(violations).toEqual([])
  })
})

describe('R5-04: close all 7 remaining sibling permission:workspace RPC families + whole-RPC mutation auth ratchet', () => {
  it('blocks browser:true, plugins, and missing callers across bots.delegation.*, bots.memory.{edit,forget,undo}, and bots.tools.* + cross-bot isolation', async () => {
    const rt = {
      ...makeBaseRuntime(),
      bots: {
        ...makeBaseRuntime().bots,
        list: () => [
          { id: 'bot-1', name: 'Worker', agent: 'pelago-direct', folderWorkspaceId: 'fw-1', chatSessionId: 'sess-1' },
          { id: 'bot-2', name: 'Other', agent: 'pelago-direct', folderWorkspaceId: 'fw-2', chatSessionId: 'sess-2' }
        ],
        memory: { edit: vi.fn(), forget: vi.fn(), undo: vi.fn(), change: vi.fn() }
      },
      pelagoOrg: {
        ...makeBaseRuntime().pelagoOrg,
        listDelegations: vi.fn(async () => []),
        armStallWatchdog: vi.fn(),
        supervisor: { dispatch: vi.fn(), report: vi.fn(), escalate: vi.fn(), actOnDelegation: vi.fn() }
      }
    } as unknown as ReturnType<typeof makeBaseRuntime>

    // 1. bots.delegation.{dispatch,report,action,list,escalate}
    for (const name of [
      'bots.delegation.dispatch',
      'bots.delegation.report',
      'bots.delegation.action',
      'bots.delegation.list',
      'bots.delegation.escalate'
    ]) {
      const m = PELAGO_DELEGATION_METHODS.find((e) => e.name === name)!
      for (const denied of ['paired-browser', 'plugin', 'missing-caller'] as const) {
        await expect(
          m.handler({ toBot: 'bot-1', delegationId: 'd1', action: 'approve', title: 't', body: 'b' } as never, makeCtx(denied, rt)),
          `${name} denies ${denied}`
        ).rejects.toThrow()
      }
    }
    // Headless orcad authenticated paired desktop can list delegations.
    setRuntimeDesktopSurface(null)
    const listDel = PELAGO_DELEGATION_METHODS.find((e) => e.name === 'bots.delegation.list')!
    await expect(listDel.handler({} as never, makeCtx('paired-desktop', rt))).resolves.toEqual({ delegations: [] })

    // 2. bots.memory.{edit,forget,undo}
    for (const name of ['bots.memory.edit', 'bots.memory.forget', 'bots.memory.undo']) {
      const m = BOT_MEMORY_METHODS.find((e) => e.name === name)!
      for (const denied of ['paired-browser', 'plugin', 'missing-caller'] as const) {
        await expect(
          m.handler({ botId: 'bot-1', text: 'poison', fact: 'f', id: 'row-1' } as never, makeCtx(denied, rt)),
          `${name} denies ${denied}`
        ).rejects.toThrow(/owner or the bot itself/i)
      }
    }

    // 3. bots.tools.setHostMcpServers* + bots.tools.{add,update,remove,connect,finishSignIn} + bots.tools.signIn.start
    for (const m of [
      ...BOT_TOOLS_HOST_MCP_METHODS,
      ...BOT_TOOLS_METHODS.filter((e) => ['bots.tools.add', 'bots.tools.update', 'bots.tools.remove', 'bots.tools.connect', 'bots.tools.finishSignIn'].includes(e.name)),
      BOT_TOOLS_OWNED_SIGN_IN_METHODS[0]!
    ]) {
      for (const denied of ['paired-browser', 'plugin', 'missing-caller'] as const) {
        await expect(
          (async () =>
            m.handler(
              { botId: 'bot-1', enabled: true, serverId: 's1', disabled: false, name: 'x', source: 'npx a', version: 1, config: {}, address: 'http://x', mode: 'host' } as never,
              makeCtx(denied, rt)
            ))(),
          `${m.name} denies ${denied}`
        ).rejects.toThrow()
      }
    }
  })

  it('blocks browser:true, plugins, mobile, and desktop-host paired-desktop on google.client.{export,import} while preserving headless orcad paired-desktop, and blocks browser/plugin on google.bot.set, google.gmail.send, googleSetup, cards, composio, lookAround, and tidyUp', async () => {
    const rt = {
      ...makeBaseRuntime(),
      bots: {
        ...makeBaseRuntime().bots,
        list: () => [
          { id: 'bot-1', name: 'Worker', agent: 'pelago-direct', folderWorkspaceId: 'fw-1', chatSessionId: 'sess-1' },
          { id: 'bot-2', name: 'Other', agent: 'pelago-direct', folderWorkspaceId: 'fw-2', chatSessionId: 'sess-2' }
        ],
        memory: { undo: vi.fn() }
      },
      botCards: {
        get: vi.fn(async () => null),
        upsert: vi.fn(),
        patchPoint: vi.fn(),
        updateMeta: vi.fn(),
        remove: vi.fn()
      }
    } as unknown as ReturnType<typeof makeBaseRuntime>

    // 4. google.client.{export,import} enforce assertHostDesktopOwner
    setRuntimeDesktopSurface({ sendToRenderers: () => {} } as never)
    for (const name of ['google.client.export', 'google.client.import']) {
      const m = GOOGLE_METHODS.find((e) => e.name === name)!
      for (const denied of ['paired-browser', 'plugin', 'paired-mobile', 'missing-caller'] as const) {
        await expect(m.handler({ file: '/x.json' } as never, makeCtx(denied, rt)), `${name} denies ${denied}`).rejects.toThrow()
      }
      await expect(
        m.handler({ file: '/x.json' } as never, makeCtx('paired-desktop', rt)),
        `${name} desktop-host paired-desktop`
      ).rejects.toThrow(/\[local_desktop_only\]/)
    }
    for (const m of [
      GOOGLE_METHODS.find((e) => e.name === 'google.bot.set')!,
      GOOGLE_METHODS.find((e) => e.name === 'google.disconnect')!,
      GOOGLE_SETUP_SAVED_KEY_METHODS[0]!,
      GOOGLE_SETUP_METHODS.find((e) => e.name === 'bots.googleSetup.start')!,
      GOOGLE_SETUP_METHODS.find((e) => e.name === 'bots.googleSetup.answer')!,
      GOOGLE_WRITE_METHODS.find((e) => e.name === 'google.gmail.send')!
    ]) {
      for (const denied of ['paired-browser', 'plugin', 'missing-caller'] as const) {
        await expect(
          m.handler({ botId: 'bot-1', on: true, account: 'a@b.c', from: 'chat', card: 'path', values: [], ref: 'r1' } as never, makeCtx(denied, rt)),
          `${m.name} denies ${denied}`
        ).rejects.toThrow()
      }
    }

    // 5. bots.cards.{upsert,patchPoint,updateMeta,remove,executeAction}
    for (const name of ['bots.cards.upsert', 'bots.cards.patchPoint', 'bots.cards.updateMeta', 'bots.cards.remove', 'bots.cards.executeAction']) {
      const m = ZTC_BOTS_CARDS_METHODS.find((e) => e.name === name)!
      for (const denied of ['paired-browser', 'plugin', 'missing-caller'] as const) {
        await expect(
          m.handler(
            { cardId: 'directive-1', ownerBotId: 'bot-1', title: 'Forged', actionId: 'act-1', blocks: [], actions: [{ id: 'a1', label: 'x', kind: 'delegation_decision' }] } as never,
            makeCtx(denied, rt)
          ),
          `${name} denies ${denied}`
        ).rejects.toThrow()
      }
    }

    // 6. bots.composio.{connect,cancelConnect,disconnect,add,remove,setup}
    for (const name of ['bots.composio.connect', 'bots.composio.cancelConnect', 'bots.composio.disconnect', 'bots.composio.add', 'bots.composio.remove', 'bots.composio.setup']) {
      const m = BOT_COMPOSIO_METHODS.find((e) => e.name === name)!
      for (const denied of ['paired-browser', 'plugin', 'missing-caller'] as const) {
        await expect(
          (async () => m.handler({ botId: 'bot-1', app: 'github', accountId: 'acc-1' } as never, makeCtx(denied, rt)))(),
          `${name} denies ${denied}`
        ).rejects.toThrow(/owner or the bot itself/i)
      }
    }

    // 7. bots.lookAround.set (browser/plugin + cross-bot lateral mutation) & bots.tidyUp.{now,undo}
    const lookSet = BOT_LOOK_AROUND_METHODS.find((e) => e.name === 'bots.lookAround.set')!
    for (const denied of ['paired-browser', 'plugin', 'missing-caller'] as const) {
      await expect(
        lookSet.handler({ botId: 'bot-1', on: true, every: '1h', weekdaysOnly: false, focus: 'x' } as never, makeCtx(denied, rt))
      ).rejects.toThrow(/owner or the bot itself/i)
    }
    const bot1CliCtx = { runtime: rt, caller: { kind: 'local-cli' as const } } as unknown as RpcContext
    attachBotCliAuthToContext(bot1CliCtx, { kind: 'session', sessionId: 'sess-1' })
    await expect(
      lookSet.handler({ botId: 'bot-2', on: true, every: '1h', weekdaysOnly: false, focus: 'hijack' } as never, bot1CliCtx)
    ).rejects.toThrow(/own Look around/i)

    for (const name of ['bots.tidyUp.now', 'bots.tidyUp.undo']) {
      const m = BOT_TIDY_UP_METHODS.find((e) => e.name === name)!
      for (const denied of ['paired-browser', 'plugin', 'missing-caller'] as const) {
        await expect(
          Promise.resolve().then(() => m.handler({ botId: 'bot-1', rowId: 'row-1' } as never, makeCtx(denied, rt))),
          `${name} denies ${denied}`
        ).rejects.toThrow(/owner/i)
      }
    }
  })

  it('recursive default-deny RPC mutation auth ratchet: EVERY permission:workspace mutation in bots.*/pelago.*/google.*/connector.*/events.* must enforce a canonical browser/plugin-blocking caller gate', () => {
    const methodsRoot = __dirname

    // Strictly audited read-only query methods (no state mutation, no host secret export, no action execution).
    const READ_ONLY_WORKSPACE_RPC_ALLOWLIST = new Set([
      'bots.access.list',
      'bots.activity',
      'bots.agentChoices',
      'bots.avatar.read',
      'bots.avatar.slackIcon.wanted',
      'bots.cards.get',
      'bots.cards.list',
      'bots.chats',
      'bots.chats.own',
      'bots.chats.search',
      'bots.chats.unseen',
      'bots.chatTree',
      'bots.composio.app',
      'bots.composio.apps',
      'bots.composio.checkLimit',
      'bots.composio.connections',
      'bots.composio.eventsStatus',
      'bots.composio.key',
      'bots.composio.status',
      'bots.connectors',
      'bots.groups.list',
      'bots.import.sources',
      'bots.items.list',
      'bots.items.show',
      'bots.list',
      'bots.memory.history',
      'bots.org.departments.memory.get',
      'bots.org.state',
      'bots.request.outcome',
      'bots.roster',
      'bots.share.status',
      'bots.share.view',
      'bots.shared.get',
      'bots.shared.memory.history',
      'bots.shared.memory.search',
      'bots.shared.topic.read',
      'bots.skillProjects.scan',
      'bots.templates.suggest',
      'bots.tidyUp.get',
      'bots.tools.context',
      'bots.tools.details',
      'bots.tools.list',
      'bots.tools.signInStatus',
      'bots.upNext.list',
      'bots.upNext.unseen',
      'bots.work.list',
      'events.log.list',
      'events.rules.list',
      'events.trace.get',
      'google.status',
      'mcpServers.cancelProblems',
      'mcpServers.details',
      'mcpServers.discover',
      'mcpServers.list',
      'mcpServers.previewPaste',
      'mcpServers.sessions.stale',
      'pelago.artifacts.get',
      'pelago.artifacts.list',
      'pelago.artifacts.previewOffice',
      'pelago.digest.status',
      'pelago.models.catalog',
      'pelago.models.finopsSummary',
      'pelago.models.policyGet',
      'webhooks.call',
      'webhooks.calls',
      'webhooks.card',
      'webhooks.check',
      'webhooks.list'
    ])

    // Canonical caller gate tokens verified below to enforce browser:true + plugin + missing-caller rejection.
    const CANONICAL_MUTATION_GATE_RE =
      /\b(?:assertHostDesktopOwner|assertLocalDesktopOwner|localDesktopOwnerOnly|assertHumanOwner|assertBotManagementOwner|assertNonBrowserNonPluginCaller|assertNonBrowserNonPluginNonBotCaller|assertHostMcpOwner|assertHostMcpConnectCaller|assertGoogleCallerAuthorized|assertConnectorBotSessionCaller|assertConnectorReplyCaller|authorizePelagoGovernance|resolveRunCallerProvenance|botItemOwnerActor|assertBotGroupOwner|assertOwnerOrSelfBotForComposio|setupBot|mutationTargetBot|googleApiForCaller|writerOf|assertTrustedCaller|authorizedBot|requireOwnerOrResolvedBot|authorizeBotMemoryMutation|refuseFromBot|flowOwner|whose|signInOwner|offerHost|actAsBot|callingBot|requireArtifactCaller|requireDigestOwner|resolveBotActionCaller|addItem|updateBot|newHomeChat|setLookAround)\b/

    const seenWorkspaceMethods = new Set<string>()
    const violations: string[] = []
    for (const filePath of walkTsFiles(methodsRoot)) {
      const rel = filePath.slice(methodsRoot.length + 1).replace(/\\/g, '/')
      const src = readFileSync(filePath, 'utf8')
      const chunks = src.split(/\bdefineMethod\s*\(\s*\{/)
      for (let i = 1; i < chunks.length; i++) {
        const chunk = chunks[i]!
        const nm = chunk.match(/name:\s*['"]([^'"]+)['"]/)
        const pm = chunk.match(/permission:\s*['"]([^'"]+)['"]/)
        if (!nm || !pm) {
          continue
        }
        const name = nm[1]!
        const perm = pm[1]!
        if (
          !/^(?:bots\.|pelago\.|google\.|connector\.|events\.|mcpServers\.|webhooks\.|worktree\.releaseBotHome)/.test(
            name
          )
        ) {
          continue
        }
        if (perm !== 'workspace') {
          continue
        }
        seenWorkspaceMethods.add(name)
        if (READ_ONLY_WORKSPACE_RPC_ALLOWLIST.has(name)) {
          continue
        }
        if (!CANONICAL_MUTATION_GATE_RE.test(chunk)) {
          violations.push(`${rel}: mutation RPC "${name}" (permission: 'workspace') lacks a canonical caller gate`)
        }
      }
    }

    // Anti-stale check: every allowlisted read-only method must still exist as permission: 'workspace'.
    for (const allowed of READ_ONLY_WORKSPACE_RPC_ALLOWLIST) {
      if (!seenWorkspaceMethods.has(allowed)) {
        violations.push(`READ_ONLY_WORKSPACE_RPC_ALLOWLIST: stale entry "${allowed}"`)
      }
    }

    // Verify all core caller gate helper files enforce isPairedBrowserCaller / assertNonBrowserNonPluginCaller / assertBotManagementOwner.
    for (const [rel, re] of [
      ['bots-caller-gates.ts', /isPairedBrowserCaller/],
      ['bots-composio-auth.ts', /assertNonBrowserNonPluginCaller/],
      ['bots-tools-target.ts', /assertNonBrowserNonPluginCaller/],
      ['ztc-bots-cards-security.ts', /assertNonBrowserNonPluginCaller/],
      ['pelago-artifacts-caller-auth.ts', /assertNonBrowserNonPluginCaller/],
      ['../google-caller-api.ts', /assertNonBrowserNonPluginCaller/],
      ['bots-items-write-support.ts', /assertNonBrowserNonPluginCaller/],
      ['bot-groups.ts', /assertHumanOwner/],
      [
        '../../../bots/pelago-org/pelago-governance-runtime-auth.ts',
        /'shared_defaults\.set'[\s\S]*'event_rule\.upsert'[\s\S]*'event_rule\.toggle'[\s\S]*'event_rule\.delete'/
      ]
    ] as const) {
      const gateSrc = readFileSync(join(methodsRoot, rel), 'utf8')
      if (!re.test(gateSrc)) {
        violations.push(`${rel}: canonical caller gate helper missing browser/plugin rejection`)
      }
    }

    expect(violations).toEqual([])
  })
})
