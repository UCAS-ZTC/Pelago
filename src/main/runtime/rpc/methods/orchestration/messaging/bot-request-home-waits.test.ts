// Docs waits in its Home Chat for the owner's yes. What a colleague hands over in the meantime starts at once.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import type { AgentStatusIpcPayload } from '../../../../../../shared/agent-status/contracts/agent-status-ipc-payload'
import { chatPaneKey } from '../../../../../../shared/agent-session/view/structured-agent-session-projection'
import type { PelagoGovernanceProposalRecord } from '../../../../../../shared/ztc-bots/pelago-governance-contract'
import type { OrcaRuntimeService } from '../../../../orca-runtime'
import { createOrchestrationRpcHarness } from '../rpc-test-harness'
import type * as RecipientRouting from './recipient-routing'
import {
  DOCS_CHAT,
  DOCS_REQUEST,
  RANGER_CHAT,
  setupBotMail,
  startBotSession
} from './bot-recipient.test-fixture'

vi.mock(
  '../../../../../bots/bot-session-tabs',
  async () => (await import('./bot-recipient.test-fixture')).botSessionTabsMock
)
vi.mock(
  '../../../../../bots/bot-chat-session',
  async () => (await import('./bot-recipient.test-fixture')).botChatSessionMock
)
vi.mock(
  '../../../../../bots/bot-chat-mail-hold',
  async () => (await import('./bot-recipient.test-fixture')).botChatMailHoldMock
)
vi.mock(
  '../../../../../bots/bot-chat-status-line',
  async () => (await import('./bot-recipient.test-fixture')).botChatStatusLineMock
)
vi.mock('./recipient-routing', async (original) =>
  (await import('./bot-recipient.test-fixture')).recipientRoutingMock(
    await original<typeof RecipientRouting>()
  )
)

const address = (sessionId: string): string => `orca_session_id:${sessionId}`

describe('mail to a colleague whose Home Chat waits for a person', () => {
  const harness = createOrchestrationRpcHarness()
  let mail: ReturnType<typeof setupBotMail>
  let approvals: MockInstance<OrcaRuntimeService['pelagoOrg']['listProposals']>

  const docsIs = (state: AgentStatusIpcPayload['state']) => {
    Object.defineProperty(mail.runtime, 'getAgentStatusSnapshotFn', {
      configurable: true,
      value: () => [{ paneKey: chatPaneKey(DOCS_CHAT), state }]
    })
  }
  const pending = (action: string, sessionId: string) =>
    approvals.mockResolvedValue([
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the rule reads only these two fields.
      { action, payloadJson: JSON.stringify({ sessionId, command: 'x' }) } as PelagoGovernanceProposalRecord
    ])
  const landed = (receipt: { message: { to_handle: string } }) => receipt.message.to_handle

  beforeEach(() => {
    mail = setupBotMail(harness)
    mail.bots[1]!.chatSessionId = DOCS_CHAT
    approvals = vi.spyOn(mail.runtime.pelagoOrg, 'listProposals').mockResolvedValue([])
  })
  afterEach(() => {
    vi.restoreAllMocks()
    harness.cleanup()
  })

  it.each(['handoff', 'question'])('a %s opens a chat of its own and the sender is told', async (type) => {
    docsIs('working')
    pending('exec.shell', DOCS_CHAT)
    const receipt = await mail.sent(RANGER_CHAT, { to: 'bot:Docs', type, body: 'Write the summary' })
    expect(landed(receipt)).toBe(address(DOCS_REQUEST))
    expect(receipt.next).toContain("Docs's Home chat waits for a person's answer")
  })

  it('so does one while a question to the owner is open', async () => {
    docsIs('waiting')
    const receipt = await mail.sent(RANGER_CHAT, { to: 'bot:Docs', type: 'handoff', body: 'Write it' })
    expect(landed(receipt)).toBe(address(DOCS_REQUEST))
    expect(approvals).not.toHaveBeenCalled()
  })

  it.each<[string, () => void]>([
    ['is only busy', () => docsIs('working')],
    ['is free, with an old approval left open', () => { docsIs('done'); pending('exec.shell', DOCS_CHAT) }],
    ['is busy while another chat waits', () => { docsIs('working'); pending('exec.shell', RANGER_CHAT) }],
    ['is busy while a change to a memory waits', () => { docsIs('working'); pending('shared_memory.edit', DOCS_CHAT) }],
    ['cannot be read', () => { docsIs('working'); approvals.mockRejectedValue(new Error('closed')) }]
  ])('goes to the Home Chat when that %s', async (_name, given) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    given()
    const receipt = await mail.sent(RANGER_CHAT, { to: 'bot:Docs', type: 'handoff', body: 'Write it' })
    expect(landed(receipt)).toBe(address(DOCS_CHAT))
    expect(receipt.next).not.toContain('waits for a person')
    expect(startBotSession).not.toHaveBeenCalled()
  })

  it('a named chat stays the one it names', async () => {
    docsIs('waiting')
    const receipt = await mail.sent(RANGER_CHAT, { to: address(DOCS_CHAT), type: 'question', body: 'Ready?' })
    expect(landed(receipt)).toBe(address(DOCS_CHAT))
  })
})
