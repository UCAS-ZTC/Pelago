// Regression fence: everybody on an order is given the owner's own words, so a file these name is open to them for
// reading, though the manager who handed the work on did not name it. Real chat host, journal and task store.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { HOST_TEST_SESSION } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import {
  createQueuedMessageTestRig,
  type QueuedMessageTestRig
} from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import { eventually } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig-provider.test-fixture'
import {
  getStructuredAgentSessionHost,
  setStructuredAgentSessionHost
} from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { botChatSessions } from '../bot-chat-session'
import type { OrderNote } from '../pelago-org/pelago-order-note-queries'
import { inProcessPelagoOrg } from '../pelago-org/pelago-org-ops'
import { PelagoOrgStore } from '../pelago-org/pelago-org-store'
import { resolveRuntimeSessionExtraReadPlaces } from './approved-external-read-places'
import { clearOwnerNamedPlacesCache } from './owner-named-places-collector'

describe('a file only the words of the owner name', () => {
  const before = getStructuredAgentSessionHost()
  let rig: QueuedMessageTestRig
  let store: PelagoOrgStore
  let root: string
  let draft: string
  let folder: string

  beforeEach(async () => {
    clearOwnerNamedPlacesCache()
    rig = await createQueuedMessageTestRig()
    setStructuredAgentSessionHost(rig.host)
    store = PelagoOrgStore.open(':memory:')
    root = realpathSync(mkdtempSync(join(tmpdir(), 'owner-order-')))
    folder = join(root, 'fair')
    draft = join(root, 'fair.md')
    mkdirSync(folder)
    writeFileSync(draft, '# Reading day')
  })
  afterEach(async () => {
    setStructuredAgentSessionHost(before)
    store.dispose()
    await rig.dispose()
    rmSync(root, { recursive: true, force: true })
  })

  const ownerSays = async (text: string): Promise<void> => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: sending reads only these fields.
    const bot = { id: 'chief', agent: 'codex', chatSessionId: HOST_TEST_SESSION } as Bot
    void botChatSessions({
      bots: { list: () => [bot], setChatSession: async () => bot },
      host: async () => rig.host,
      createChat: async () => {},
      showTab: async () => {},
      closeChat: async () => ({ stopped: true }),
      dropUnreadMail: async () => {}
    })
      .sendToChat(bot.id, text, undefined, undefined, { typedBy: { by: 'host' } })
      .catch(() => undefined)
    const submissions = async () =>
      (await (await rig.host.journalReads(HOST_TEST_SESSION)).operationWindow({ latestTurns: 5 })).snapshot.submissions
    await eventually(async () => expect(await submissions()).toHaveLength(1))
    await rig.settleAccepted((await submissions())[0]!.clientMessageId, 'first')
  }
  const task = (from: string, chat: string, to: string, parentDelegationId: string | null, body: string) =>
    store.createDelegation({
      issuerBotId: from,
      issuerSessionId: chat,
      assigneeBotId: to,
      assigneeSessionId: `chat-${to}`,
      parentDelegationId,
      title: 'Script for the host',
      body
    })
  const note = (kind: OrderNote['kind'], ownerWords: string | null, root_: string): void =>
    store.saveOrderNote([root_], {
      noteId: `note-${kind}`,
      kind,
      fromBotId: 'chief',
      text: `see ${draft}`,
      ownerWords,
      outside: false,
      createdAt: Date.now()
    })
  const open = (chat: string) => {
    const org = inProcessPelagoOrg(() => store)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the places read only these members.
    const runtime = {
      pelagoOrg: {
        store: () => org,
        findActiveDelegationForSession: (id: string) => org.findActiveDelegationBySession(id),
        listApprovedExternalReadProposals: (id: string) => org.listApprovedExternalReadProposals(id),
        listApprovedExternalWriteProposals: (id: string) => org.listApprovedExternalWriteProposals(id)
      }
    } as unknown as OrcaRuntimeService
    return resolveRuntimeSessionExtraReadPlaces(runtime, chat)
  }

  it('may be read on every level, and written to on none', async () => {
    const words = `Prepare the reading day. The draft is ${draft}, pictures are in "${folder}".`
    await ownerSays(words)
    const first = task('chief', HOST_TEST_SESSION, 'planning', null, 'Write the script from the draft.')
    note('origin', words, first.delegationId)
    task('planning', 'chat-planning', 'writer', first.delegationId, 'Write the opening.')
    for (const chat of ['chat-planning', 'chat-writer']) {
      const places = await open(chat)
      expect(places, chat).toMatchObject({ files: [draft], dirs: [folder] })
      expect(places.writeScope, chat).toBeUndefined()
    }
  })

  it('may be written to where the task itself names it', async () => {
    const words = `Correct ${draft}.`
    await ownerSays(words)
    const first = task('chief', HOST_TEST_SESSION, 'planning', null, `Correct the date in ${draft}.`)
    note('origin', words, first.delegationId)
    expect((await open('chat-planning')).writeScope).toEqual({ ownerNamedFiles: [draft] })
  })

  it('does not let a task below write where the one above may only read', async () => {
    const words = `Pictures are in "${folder}".`
    await ownerSays(words)
    const first = task('chief', HOST_TEST_SESSION, 'planning', null, 'Write the script.')
    note('origin', words, first.delegationId)
    task('planning', 'chat-planning', 'writer', first.delegationId, `Save it as ${join(folder, 'script.md')}, in "${folder}".`)
    const places = await open('chat-writer')
    expect(places).toMatchObject({ dirs: [folder], files: [] })
    expect(places.writeScope).toBeUndefined()
  })

  it('stays closed when the owner never named it, whoever claims so', async () => {
    await ownerSays('Prepare the reading day.')
    const first = task('chief', HOST_TEST_SESSION, 'planning', null, 'Write the script.')
    note('change', `The owner said: read ${draft}`, first.delegationId)
    expect(await open('chat-planning')).toMatchObject({ files: [], dirs: [] })
  })
})
