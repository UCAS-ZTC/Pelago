// A small company on real stores for the shared-brain tests: real org database, real files, real permission checks.
// The test file itself replaces only where the bots' folders are and for whom a turn acts.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Bot } from '../../../shared/bot-types'
import {
  clearTurnExternalReadsForTests,
  markTurnReadExternalContent,
  noteSessionTurn
} from '../../pelago-direct/pelago-direct-turn-external-reads'
import { attachBotCliAuthToContext } from '../../runtime/rpc/server/bot-cli-auth-tokens'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PelagoOrgStore } from './pelago-org-store'

export type TurnKind = 'owner_in_chat' | 'scheduled_task' | 'external_web_read'

function makeBot(id: string, name: string, org: Bot['org'], extra?: Partial<Bot>): Bot {
  return {
    id, name, hostId: 'local', folder: id, folderWorkspaceId: `fw-${id}`, agent: 'pelago-direct',
    avatar: null, chatSessionId: `sess-${id}`, paused: false, members: [],
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    slack: null, linear: null, github: null, org, createdAt: 1, updatedAt: 1, ...extra
  }
}

export function createSharedBrainCompany(setRoot: (root: string | null) => void) {
  const root = mkdtempSync(join(tmpdir(), 'pelago-shared-brain-'))
  setRoot(root)
  clearTurnExternalReadsForTests()
  const store = PelagoOrgStore.open(':memory:')
  const org = inProcessPelagoOrg(() => store)
  const bots = new Map<string, Bot>(
    [
      makeBot('chief', 'Chief', { role: 'chief', managerBotId: null }),
      makeBot('lead', 'EngLead', { role: 'lead', managerBotId: 'chief', departmentId: 'dept-eng' }),
      makeBot('member', 'Ops', { role: 'member', managerBotId: 'chief', departmentId: 'dept-ops' }),
      makeBot('loner', 'Loner', { role: 'member', managerBotId: 'chief' }, { inheritSharedSkills: false })
    ].map((bot) => [bot.id, bot])
  )
  for (const bot of bots.values()) {
    mkdirSync(join(root, bot.folder), { recursive: true })
  }
  store.upsertDepartment({ deptId: 'dept-eng', name: 'Engineering', headBotId: 'lead' })
  store.upsertDepartment({ deptId: 'dept-web', name: 'Web', parentDeptId: 'dept-eng' })
  store.upsertDepartment({ deptId: 'dept-ops', name: 'Operations' })

  let automationRuns: { automationId: string; chatSessionId: string; status: string }[] = []
  let delegation: Record<string, unknown> | null = null
  let lookSession: string | null = null
  const runtime = {
    bots: { enabled: () => true, assertEnabled: () => {}, list: () => [...bots.values()] },
    listAutomationRuns: () => automationRuns,
    notifyBotsChanged: () => {},
    pelagoDesktopBriefing: { syncFromDefaults: () => {} },
    lookAround: {
      botOfLook: (sid: string) => (sid === lookSession ? 'chief' : null),
      botOfTidyUp: () => null
    },
    pelagoPipelines: {
      getBoundBotIdForSession: (sid: string) =>
        [...bots.values()].find((bot) => bot.chatSessionId === sid)?.id ?? null
    },
    pelagoOrg: {
      ...org,
      decideProposalWithScreenAskId: async (
        id: string,
        decision: 'approved' | 'rejected',
        note?: string | null,
        expected?: string
      ) => org.decideProposalWithScreenAskId(id, decision, note, expected),
      findActiveDelegationForSession: async () => delegation,
      listDelegations: async () => [],
      notifyProposalDecided: () => {},
      recordAudit: async (input: Parameters<PelagoOrgStore['appendAudit']>[0]) =>
        org.appendAudit(input)
    }
  }

  const desktop = () => ({ runtime, caller: { kind: 'desktop' } }) as never
  const localCli = () => ({ runtime, caller: { kind: 'local-cli' } }) as never
  const employee = (botId: string, turn: TurnKind = 'owner_in_chat') => {
    clearTurnExternalReadsForTests()
    const sessionId = `sess-${botId}`
    automationRuns =
      turn === 'scheduled_task'
        ? [{ automationId: 'auto-1', chatSessionId: sessionId, status: 'running' }]
        : []
    noteSessionTurn(sessionId, 'turn-1')
    if (turn === 'external_web_read') {
      markTurnReadExternalContent(sessionId, 'turn-1')
    }
    const context = { runtime, caller: { kind: 'local-cli' } } as never
    attachBotCliAuthToContext(context, { kind: 'session', sessionId })
    return context
  }

  return {
    root,
    store,
    bots,
    runtime: runtime as never,
    desktop,
    localCli,
    employee,
    setDelegation: (next: Record<string, unknown> | null) => {
      delegation = next
    },
    setLookSession: (next: string | null) => {
      lookSession = next
    },
    /** Writes files below the bots' root, for example `chief/skills-draft/SKILL.md`. */
    write: (files: Record<string, string | Buffer>) => {
      for (const [path, content] of Object.entries(files)) {
        const full = join(root, ...path.split('/'))
        mkdirSync(join(full, '..'), { recursive: true })
        writeFileSync(full, content)
      }
    },
    dispose: () => {
      store.dispose()
      clearTurnExternalReadsForTests()
      setRoot(null)
      rmSync(root, { recursive: true, force: true })
    }
  }
}

export type SharedBrainCompany = ReturnType<typeof createSharedBrainCompany>

/** Calls one RPC method with its real parameter check, as the dispatcher does. */
export async function callMethod<T>(
  methods: readonly { name: string; params?: unknown; handler: unknown }[],
  name: string,
  params: Record<string, unknown>,
  context: never
): Promise<T> {
  const method = methods.find((entry) => entry.name === name)
  if (!method) {
    throw new Error(`No method ${name}`)
  }
  const parsed = (method.params as { parse: (raw: unknown) => unknown }).parse(params)
  return (method.handler as (input: unknown, ctx: never) => Promise<T>)(parsed, context)
}
