// Shared fake `agy 1.6.x` ACP test harnesses for look-around wire order and refusal continuation.
import { mkdirSync } from 'node:fs'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { ANTIGRAVITY_LAUNCH_SPEC } from '../../antigravity/antigravity-acp-launch-spec'
import { clearLookAroundReadOnlyViolation } from '../../bots/bot-look-around-violation'
import type { EmployeeActionDesk } from '../../employee-actions/employee-action'
import { GENERIC_ACP_DIALECT } from '../acp-dialects/acp-dialect'
import { ACP_PROTOCOL_VERSION, type ToolCallUpdate } from '../generated/acp-protocol.generated'
import type { AcpScriptedAgent } from '../process/testing/acp-scripted-agent.test-support'
import { FakeAcpChild } from '../process/testing/acp-scripted-connection.test-fixture'
import { acquireAcpStructuredSession } from '../session/acp-structured-acquire'
import { AcpStructuredChildren } from '../session/children/acp-structured-child-lifecycle'

export const ConfigOption = z.object({ configId: z.string(), value: z.string() })
export const PromptParams = z.object({
  sessionId: z.string(),
  prompt: z.array(z.object({ type: z.literal('text'), text: z.string() }))
})

export type RefusalTestCleanup = {
  makeTemp: (prefix: string) => Promise<string>
  trackSession: (sessionId: string) => void
  onDispose: (fn: () => Promise<void>) => void
  disposeAll: () => Promise<void>
}

export function createRefusalTestCleanup(): RefusalTestCleanup {
  const folders: string[] = []
  const violationSessions: string[] = []
  const disposals: (() => Promise<void>)[] = []
  return {
    makeTemp: async (prefix) => {
      const dir = await realpath(await mkdtemp(join(tmpdir(), prefix)))
      folders.push(dir)
      return dir
    },
    trackSession: (sessionId) => {
      violationSessions.push(sessionId)
    },
    onDispose: (fn) => {
      disposals.push(fn)
    },
    disposeAll: async () => {
      for (const dispose of disposals.splice(0)) {
        await dispose()
      }
      for (const id of violationSessions.splice(0)) {
        clearLookAroundReadOnlyViolation(id)
      }
      await Promise.all(folders.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
    }
  }
}

/** Sends real agy 1.6.x sequence A/B: in_progress -> pending -> request_permission -> in_progress -> completed/failed. */
export async function runAgyPermissionSequence(input: {
  agent: AcpScriptedAgent
  sessionId: string
  requestId: number
  toolCallId: string
  kind: ToolCallUpdate['kind']
  title: string
  rawInput: Record<string, unknown>
}) {
  const { agent, sessionId, requestId, toolCallId, kind, title, rawInput } = input
  agent.notify('session/update', {
    sessionId,
    update: { sessionUpdate: 'tool_call', toolCallId, kind, title, rawInput, status: 'in_progress' }
  })
  agent.notify('session/update', {
    sessionId,
    update: { sessionUpdate: 'tool_call_update', toolCallId, status: 'pending' }
  })
  const permission = await agent.request(requestId, 'session/request_permission', {
    sessionId,
    toolCall: { toolCallId, kind, title, rawInput, status: 'pending' },
    options: [
      { optionId: 'once', kind: 'allow_once', name: 'Allow once' },
      { optionId: 'deny', kind: 'reject_once', name: 'Reject once' }
    ]
  })
  const outcome = (permission.result as { outcome?: { outcome?: string; optionId?: string } })?.outcome
  const allowed = outcome?.outcome === 'selected' && outcome.optionId === 'once'
  agent.notify('session/update', {
    sessionId,
    update: { sessionUpdate: 'tool_call_update', toolCallId, status: 'in_progress' }
  })
  agent.notify('session/update', {
    sessionId,
    update: { sessionUpdate: 'tool_call_update', toolCallId, status: allowed ? 'completed' : 'failed' }
  })
  return { allowed, permission }
}

export async function acquireAntigravityTestSession(
  cleanup: RefusalTestCleanup,
  input: {
    sessionId: string
    readOnly?: 'look-around' | 'reply-only'
    toolFree?: true
    withSharedServerPool?: boolean
    employeeActions?: EmployeeActionDesk
    nonAntigravityDialect?: boolean
  }
) {
  cleanup.trackSession(input.sessionId)
  const dataDirectory = await cleanup.makeTemp('pelago-refusal-data-')
  const fakeUserHome = await cleanup.makeTemp('pelago-refusal-home-')
  const botFolder = join(await cleanup.makeTemp('pelago-refusal-bot-'), '.orca', 'bots', 'chief-1')
  mkdirSync(botFolder, { recursive: true })
  await writeFile(join(botFolder, 'notes.md'), 'owner notes')
  await writeFile(join(botFolder, '.env'), 'SECRET=placeholder')
  const spec = input.nonAntigravityDialect
    ? { ...ANTIGRAVITY_LAUNCH_SPEC, dialect: GENERIC_ACP_DIALECT }
    : ANTIGRAVITY_LAUNCH_SPEC

  let child: FakeAcpChild | undefined
  const sharedServerOpens: unknown[] = []
  const deps = {
    spec,
    resolveLaunch: async () => ({
      spec,
      command: 'agy',
      prefixArgs: [],
      args: ['acp'],
      cwd: botFolder,
      env: {
        HOME: fakeUserHome,
        USERPROFILE: fakeUserHome,
        ORCA_AGENT_SESSION_ID: input.sessionId,
        ORCA_STRUCTURED_SESSION: '1'
      },
      envToDelete: [],
      fullAccess: false,
      ...(input.readOnly ? { readOnly: input.readOnly } : {}),
      ...(input.toolFree ? { toolFree: { cwd: await cleanup.makeTemp('pelago-tidy-empty-') } } : {}),
      resume: null
    }),
    dataDirectory,
    connect: (spawn: never, options: never) => (child = new FakeAcpChild(spawn, options)),
    readProcessStartTime: async () => 1,
    ...(input.employeeActions ? { employeeActions: input.employeeActions } : {})
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: scripted test supplies the deps acquire reads.
  const children = new AcpStructuredChildren(deps as never)
  const sharedServers = input.withSharedServerPool
    ? {
        open: async (openInput: { launch: never; options: never }) => {
          sharedServerOpens.push(openInput)
          child = new FakeAcpChild(openInput.launch, openInput.options)
          return child
        }
      }
    : undefined

  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: scripted test supplies the acquire fields read.
  const { session } = await acquireAcpStructuredSession({
    acquire: {
      identity: { sessionId: input.sessionId },
      fence: 1,
      spawnToken: 'token',
      permissionMode: 'ask',
      events: { tryAppendTransition: () => ({ accepted: true }) }
    },
    deps,
    ...(sharedServers ? { sharedServers } : {}),
    generation: 'g1',
    abandoned: () => false,
    track: () => {},
    onExit: () => {},
    onConnectionLost: () => {},
    onSettled: () => {},
    forceClose: (id: string, reason: string) => children.stopAfterFailure(id, reason),
    interrupt: (id: string, reason: string) => children.interrupt(id, reason),
    recycleAfterCancelTimeout: () => {}
  } as never)
  children.sessions.set(input.sessionId, session)
  const agent = child!.agent
  agent.on('initialize', (frame) =>
    agent.reply(frame, { protocolVersion: ACP_PROTOCOL_VERSION, agentCapabilities: {} })
  )
  agent.on('session/new', (frame) => agent.reply(frame, { sessionId: 'agy-conv-1' }))
  agent.on('session/set_config_option', (frame) => {
    const { configId, value } = ConfigOption.parse(frame.params)
    agent.reply(frame, {
      configOptions: [
        { id: configId, name: 'Mode', type: 'select', category: 'mode', currentValue: value, options: [] }
      ]
    })
  })
  await session.open(new AbortController().signal)
  cleanup.onDispose(async () => {
    session.dispose()
    agent.close()
  })
  return { session, child: child!, agent, botFolder, sharedServerOpens }
}
