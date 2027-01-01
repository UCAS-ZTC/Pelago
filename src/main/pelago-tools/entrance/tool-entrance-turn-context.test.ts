// What a turn adds about Pelago's own tools, with the real turn context of an employee's chat and the real database.
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentJournalMessageItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { BOT_ORCA_CLI } from '../../bots/bot-cli-command'
import { localBotHomeFilesystem } from '../../bots/bot-home'
import { botRulesBlock } from '../../bots/bot-preamble'
import { createBotTurnContext } from '../../bots/bot-turn-context'
import { PelagoOrgStore } from '../../bots/pelago-org/pelago-org-store'
import { buildIssuerCheckInPrompt } from '../../bots/pelago-org/pelago-delegation-question-prompts'
import { appendOutcomeInstructionToPrompt } from '../../automations/bot-automation-outcome-flow'
import { resetToolEntranceEnabledCache } from '../../bots/ztc-shared/pelago-calls-tools'
import { withZtcSharedTurnContext } from '../../bots/ztc-shared/ztc-shared-turn-context'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { forgetChatToolEntrances, noteChatToolEntrance } from './tool-entrance-chats'
import { installToolEntrance, toolNewsForChat } from './tool-entrance-runtime'
import { withToolEntranceTurnContext } from './tool-entrance-turn-context'

// The switch stands as the test sets it; the file of whoever runs the test is not read.
vi.mock('../../bots/ztc-shared/ztc-shared-defaults-and-skills', async (original) => ({
  ...(await original<object>()),
  readZtcSharedDefaults: async () => ({ toolEntranceEnabled: true })
}))

const CHAT = 'chat-1'
let store: PelagoOrgStore
let folder: string
let context: ReturnType<typeof withToolEntranceTurnContext>

const message = (text: string): AgentJournalMessageItem => ({
  kind: 'message',
  role: 'user',
  blocks: [{ type: 'text', text }]
})

/** The engine starts: with the tools or without, in a new chat or an old one. */
async function start(hasTools: boolean, isNew: boolean): Promise<void> {
  noteChatToolEntrance(CHAT, hasTools ? 'pelago' : null)
  store.saveToolEntranceKey({ sessionId: CHAT, botId: 'ada', keyHash: 'hash' })
  context.launched(CHAT, 'ada', folder, { soul: 'Soul', memory: 'Memory' }, isNew, {
    block: botRulesBlock('antigravity'),
    name: 'Ada',
    delivered: isNew,
    recorded: null,
    rebuilt: false
  })
  await new Promise((resolve) => setImmediate(resolve))
}

/** One turn the agent took; what went ahead of the message. */
async function turn(text: string): Promise<string> {
  const plan = await context.plan(CHAT, message(text), undefined, 'm-1')
  plan?.given({ instructionsRecorded: true })
  await new Promise((resolve) => setImmediate(resolve))
  return plan?.text ?? ''
}

beforeEach(async () => {
  store = PelagoOrgStore.open(':memory:')
  folder = await mkdtemp(join(tmpdir(), 'pelago-turn-tools-'))
  await writeFile(join(folder, 'SOUL.md'), 'Soul')
  await writeFile(join(folder, 'MEMORY.md'), 'Memory')
  installToolEntrance({
    pelagoOrg: {
      store: () => ({
        readToolEntranceTold: async (id: string) => store.readToolEntranceTold(id),
        saveToolEntranceTold: async (id: string, told: string) => store.saveToolEntranceTold(id, told)
      })
    }
  } as unknown as OrcaRuntimeService)
  resetToolEntranceEnabledCache(true)
  context = withToolEntranceTurnContext(
    withZtcSharedTurnContext(createBotTurnContext(localBotHomeFilesystem), localBotHomeFilesystem, () => null, folder),
    { news: toolNewsForChat, toolsBesideList: async () => new Set(['delegation_answer', 'approval_decide']) }
  )
})
afterEach(async () => {
  forgetChatToolEntrances()
  resetToolEntranceEnabledCache(false)
  store.dispose()
  await rm(folder, { recursive: true, force: true })
})

describe('an old chat', () => {
  it('is told once that it has the tools now, and not again after a restart', async () => {
    await start(true, false)
    expect(await turn('Hello')).toContain("You now call Pelago's own tools")
    expect(await turn('And now?')).not.toContain('instructions updated')
    await start(true, false)
    expect(await turn('Once more')).not.toContain('instructions updated')
  })

  it('is told again when the agent did not take the turn that carried it', async () => {
    await start(true, false)
    expect((await context.plan(CHAT, message('Hello')))?.text).toContain('instructions updated')
    expect(await turn('Hello')).toContain('instructions updated')
  })

  it('hears of it also with a turn that only carries updates', async () => {
    await start(true, false)
    expect((await context.launchUpdate?.(CHAT, message('A file')))?.text).toContain('instructions updated')
  })

  it('goes back to the commands when it starts again without them, and is told so once', async () => {
    await start(true, false)
    await turn('Hello')
    await start(false, false)
    expect(await turn('Hello')).toContain('is not in this chat any more')
    expect(await turn('Hello')).not.toContain('any more')
  })

  it('that never had them hears nothing', async () => {
    await start(false, false)
    expect(await turn('Hello')).not.toContain('instructions updated')
  })
})

it('a new chat knows from its instructions', async () => {
  await start(true, true)
  expect(await turn('Hello')).toBe('')
})

describe('a message of the host that names a tool', () => {
  const question = () => buildIssuerCheckInPrompt({
    question: { questionId: 'Q-1', delegationId: 'D-1', taskTitle: 'T', questionText: 'How far?', options: [] } as never,
    issuerLabel: 'Owner',
    assigneeAgent: 'codex'
  })
  const run = () => appendOutcomeInstructionToPrompt('Count the orders.', 'codex')

  it('comes with the commands for a chat that started without the tools', async () => {
    await start(false, true)
    expect(await turn(question())).toContain(`\`delegation_answer\` is \`${BOT_ORCA_CLI} bot delegation answer\``)
    expect(await turn(run())).toContain(`\`run_result\` is \`${BOT_ORCA_CLI} bot run-result\``)
  })

  it('says how to call what is not in the list, and nothing where it is', async () => {
    await start(true, true)
    expect(await turn(question())).toBe(
      '[Pelago: `delegation_answer` is not in your tool list: call it by name with `use_tool`.]'
    )
    expect(await turn(run())).toBe('')
  })

  it('names both where nobody knows, and the commands once the tools are switched off', async () => {
    await start(true, true)
    forgetChatToolEntrances()
    expect(await turn(question())).toContain('if you have no such tools, use the commands')
    await start(true, true)
    resetToolEntranceEnabledCache(false)
    expect(await turn('Call `delegation_answer`.')).toContain('use the commands')
  })

  it('is left alone in every other chat', async () => {
    const other = withToolEntranceTurnContext(
      withZtcSharedTurnContext(createBotTurnContext(localBotHomeFilesystem), localBotHomeFilesystem, () => null, folder),
      { news: toolNewsForChat, toolsBesideList: async () => null }
    )
    expect(await other.plan('plain-chat', message(question()))).toBeNull()
  })
})
