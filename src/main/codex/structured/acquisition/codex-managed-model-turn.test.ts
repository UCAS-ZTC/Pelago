// From the launch to the turn: the model of the Model Routing Center must arrive in what Codex is asked.
import { describe, expect, it } from 'vitest'
import {
  PELAGO_MODEL_FABRIC_MANAGED_ENV,
  PELAGO_MODEL_FABRIC_MODEL_ENV
} from '../../../model-fabric/model-fabric-harness-env'
import { withManagedCodexProvider } from '../launch/codex-managed-provider'
import { CodexStructuredSessionAdapter } from '../session-lifecycle/codex-structured-session-adapter'
import type { CodexStructuredLaunch } from '../session-lifecycle/codex-structured-session-state'

type Sent = { method: string; params: Record<string, unknown> }

/** As codex-cli 0.180 does for a thread that is open already: the resume names a model, the answer keeps the old one. */
async function openAndSay(input: { managed: boolean; resume: boolean; options?: Record<string, string> }): Promise<Sent[]> {
  const sent: Sent[] = []
  const request = async (method: string, params: Record<string, unknown> = {}): Promise<unknown> => {
    sent.push({ method, params })
    switch (method) {
      case 'thread/start':
        return { thread: { id: 't1', turns: [] }, model: params.model ?? 'codex-newest', modelProvider: 'pelago' }
      case 'thread/resume':
        return { thread: { id: 't1', turns: [] }, model: 'codex-newest', modelProvider: 'pelago' }
      case 'turn/start':
        return { turn: { id: 'turn-1', status: 'inProgress' } }
      default:
        return {}
    }
  }
  const launch = {
    command: 'codex',
    args: ['app-server'],
    cwd: '/w',
    codexHome: null,
    resumeThreadId: input.resume ? 't1' : null,
    envToDelete: [],
    env: input.managed
      ? {
          OPENAI_BASE_URL: 'http://127.0.0.1:1/v1',
          [PELAGO_MODEL_FABRIC_MANAGED_ENV]: '1',
          [PELAGO_MODEL_FABRIC_MODEL_ENV]: 'group/gm'
        }
      : ({} as Record<string, string>)
  }
  const connection = {
    pid: 1,
    closed: false,
    request,
    notify: () => {},
    respond: () => {},
    respondWithError: () => {},
    close: async () => true
  }
  const adapter = new CodexStructuredSessionAdapter({
    resolveLaunch: withManagedCodexProvider<CodexStructuredLaunch>(async () => launch),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: stands in for the child process.
    openConnection: (async () => connection) as never,
    readProcessStartTime: async () => 1
  })
  const acquired = await adapter.acquire({
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the ids are read.
    identity: { sessionId: 's1' } as never,
    fence: 1,
    spawnToken: 'spawn-1',
    options: input.options ?? {}
  })
  await adapter.open({
    sessionId: 's1',
    fence: 1,
    acquisitionGeneration: acquired.acquisitionGeneration,
    signal: new AbortController().signal
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: what the host hands over.
  } as never)
  await adapter.dispatch({
    sessionId: 's1',
    clientMessageId: 'm1',
    fence: 1,
    body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'hello' }] }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: what the host hands over.
  } as never)
  return sent
}

const modelOfTurn = (sent: readonly Sent[]): unknown => {
  const params = sent.find(({ method }) => method === 'turn/start')?.params
  return (params?.collaborationMode as { settings?: { model?: string } } | undefined)?.settings?.model
}

describe('a Codex chat on a model of the Model Routing Center', () => {
  it('starts under the name of that model', async () => {
    const sent = await openAndSay({ managed: true, resume: false })
    expect(sent.find(({ method }) => method === 'thread/start')?.params).toMatchObject({ model: 'group/gm' })
    expect(modelOfTurn(sent)).toBe('group/gm')
  })
  it('goes on under it, also when Codex still reports the old one', async () => {
    const sent = await openAndSay({ managed: true, resume: true })
    expect(sent.find(({ method }) => method === 'thread/resume')?.params).toMatchObject({ model: 'group/gm' })
    expect(modelOfTurn(sent)).toBe('group/gm')
  })
  it("leaves a chat on Codex's own login to Codex and to its own options", async () => {
    expect(modelOfTurn(await openAndSay({ managed: false, resume: true }))).toBe('codex-newest')
    const chosen = await openAndSay({ managed: false, resume: false, options: { model: 'gpt-x' } })
    expect(chosen.find(({ method }) => method === 'thread/start')?.params).toMatchObject({ model: 'gpt-x' })
  })
})
