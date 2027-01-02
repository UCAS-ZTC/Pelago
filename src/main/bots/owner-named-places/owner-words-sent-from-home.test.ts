// Regression fence: what the owner types on the home page reaches the chat as their own words, through the real chat
// host and journal, so a file they name there is open to the employee without a sheet.
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AgentJournalTypedBy } from '../../../shared/agent-session/journal/agent-journal-typed-by'
import type { Bot } from '../../../shared/bot-types'
import { HOST_TEST_SESSION } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import {
  createQueuedMessageTestRig,
  type QueuedMessageTestRig
} from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import { eventually } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig-provider.test-fixture'
import { botChatSessions } from '../bot-chat-session'
import { clearOwnerNamedPlacesCache, collectDirectOwnerNamedPlaces } from './owner-named-places-collector'

describe('a file the owner names in a message from the home page', () => {
  let rig: QueuedMessageTestRig
  let folder: string
  let draft: string

  beforeEach(async () => {
    clearOwnerNamedPlacesCache()
    rig = await createQueuedMessageTestRig()
    folder = realpathSync(mkdtempSync(join(tmpdir(), 'owner-home-')))
    draft = join(folder, 'fair.md')
    writeFileSync(draft, '# Reading day')
  })
  afterEach(async () => {
    await rig.dispose()
    rmSync(folder, { recursive: true, force: true })
  })

  const say = (text: string, typedBy?: AgentJournalTypedBy) => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: sending reads only these fields.
    const bot = { id: 'chief', agent: 'codex', chatSessionId: HOST_TEST_SESSION } as Bot
    return botChatSessions({
      bots: { list: () => [bot], setChatSession: async () => bot },
      host: async () => rig.host,
      createChat: async () => {},
      showTab: async () => {},
      closeChat: async () => ({ stopped: true }),
      dropUnreadMail: async () => {}
    }).sendToChat(bot.id, text, undefined, undefined, { typedBy })
  }
  const order = () =>
    `\u5e2e\u6211\u51c6\u5907\u4e00\u4e0b\u8bfb\u4e66\u65e5\u6d3b\u52a8\uff0c\u5e95\u7a3f\u5728 ${draft}\u3002\u8ba9\u89c4\u5212\u5904\u5199\u4e32\u8bcd\u3002`
  /** To an employee at rest, who starts and takes it. */
  const sayAtRest = async (typedBy?: AgentJournalTypedBy) => {
    const sent = say(order(), typedBy)
    const taken = async () => (await rig.host.journalReads(HOST_TEST_SESSION)).operationWindow({ latestTurns: 5 })
    await eventually(async () => expect((await taken()).snapshot.submissions).toHaveLength(1))
    await rig.settleAccepted((await taken()).snapshot.submissions[0]!.clientMessageId, 'first')
    return sent
  }
  const open = async () =>
    (
      await collectDirectOwnerNamedPlaces(HOST_TEST_SESSION, {
        readJournal: async (sessionId) => rig.host.journalReads(sessionId)
      })
    ).map(({ kind, path }) => ({ kind, path }))

  it('is open to the employee at once', async () => {
    expect((await sayAtRest({ by: 'host' })).outcome.kind).toBe('sent')
    expect(await open()).toEqual([{ kind: 'file', path: draft }])
  })

  it('is open as well when the message had to wait for a running turn', async () => {
    const working = await rig.workingSend()
    const { outcome } = await say(order(), { by: 'host' })
    expect(outcome.kind).toBe('queued')
    expect(await open()).toEqual([])
    await rig.settleRejected(working, 'The earlier turn ended.')
    await eventually(async () => expect(await open()).toEqual([{ kind: 'file', path: draft }]))
  })

  it('stays closed when something else than the owner wrote part of the message', async () => {
    expect((await sayAtRest()).outcome.kind).toBe('sent')
    expect(await open()).toEqual([])
  })
})
