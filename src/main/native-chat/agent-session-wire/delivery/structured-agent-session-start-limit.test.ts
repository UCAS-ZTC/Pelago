// A message whose agent is started again and again, because what it was started with is never what is wanted, is
// given up with a failure that shows in the chat, instead of a new process every few seconds for ever.
import { afterEach, expect, it, vi } from 'vitest'
import type { AgentJournalSubmission } from '../../../../shared/agent-session/journal/agent-session-journal-types'

type Continue = (signal: undefined, rebind: () => Promise<void>, reason: 'permission') => Promise<{ kind: string }>

const captured: { continueInput?: Continue } = {}
vi.mock('./structured-agent-session-handover', () => ({
  beginSubmissionHandover: (ctx: { continueInput: Continue }) => {
    captured.continueInput = ctx.continueInput
    return Promise.resolve(null)
  }
}))
vi.mock('./structured-agent-session-input-readiness', () => ({
  assertStructuredAgentSessionInputReady: () => Promise.resolve()
}))
vi.mock('./structured-agent-session-handing-over', () => ({
  continuingStructuredAgentSessionInput: () => true
}))
const failed = vi.hoisted(() => vi.fn(() => Promise.resolve({ kind: 'failed' })))
vi.mock('../startup/structured-agent-session-start-failure-row', () => ({
  failedStructuredAgentSessionInputContinuation: failed,
  refusedStructuredAgentSessionStart: vi.fn(),
  startThatFailedWhileQueued: vi.fn()
}))

afterEach(() => vi.restoreAllMocks())

it('gives a message up after its agent was started again six times', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const { beginStructuredAgentSessionInputHandover } = await import(
    './structured-agent-session-input-handover'
  )
  const child = { fence: 1, permissionMode: 'ask' }
  const session = { journal: {}, child }
  const deps = {
    sessions: new Map([['chat-1', session]]),
    adapter: { permissionModeRequiresAcquisition: () => false },
    serialize: (_id: string, work: () => unknown) => Promise.resolve(work()),
    immediatePermission: () => 'accept-edits',
    failureTextContext: () => Promise.resolve({}),
    readWork: () => undefined,
    childWorkOpen: () => false
  }
  await beginStructuredAgentSessionInputHandover(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these members are read on this path.
    deps as never,
    'chat-1',
    session as never,
    child as never,
    { clientMessageId: 'send-1' } as AgentJournalSubmission,
    () => false
  )
  const kinds: string[] = []
  for (let i = 0; i < 8; i += 1) {
    kinds.push((await captured.continueInput!(undefined, () => Promise.resolve(), 'permission')).kind)
  }
  expect(kinds).toEqual([...Array(6).fill('ready'), 'failed', 'failed'])
  expect(failed).toHaveBeenCalledTimes(2)
  expect(warn).toHaveBeenCalled()
})
