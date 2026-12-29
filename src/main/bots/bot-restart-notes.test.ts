// The first turn after Pelago restarted says nothing about files that did not change, and still says what did.
import { basename, dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { botSessionInstructions } from './bot-session-instructions'
import { createBotTurnContext } from './bot-turn-context'
import { mergeSharedTurnPlans } from './ztc-shared/ztc-shared-topics-preamble'

const FOLDER = '/home/me/.orca/bots/scout'
const HELLO: AgentJournalMessageItem = {
  kind: 'message',
  role: 'user',
  blocks: [{ type: 'text', text: 'hi' }]
}

/** A chat whose record outlives the app, as in `structured-agent-session-ride-along`. */
function chatWith(soul: string, memory = '') {
  const files = new Map([
    [join(FOLDER, 'SOUL.md'), soul],
    [join(FOLDER, 'MEMORY.md'), memory]
  ])
  const fs = {
    readText: async (path: string) => files.get(path) ?? null,
    listNames: async (folder: string) =>
      [...files.keys()].filter((path) => dirname(path) === folder).map((path) => basename(path)),
    replaceText: async () => false,
    writeText: async () => false
  }
  let context = createBotTurnContext(fs)
  let instructionsKey: string | undefined
  const launch = async (chain: unknown[]) => {
    await botSessionInstructions(
      context,
      [{ id: 'b1', name: 'Scout', agent: 'claude', folderWorkspaceId: 'home' }],
      {
        sessionId: 's1',
        provider: 'claude',
        location: { workspaceId: folderWorkspaceKey('home') },
        providerHandleChain: chain,
        instructionsEachStart: false,
        ...(instructionsKey ? { instructionsKey } : {})
      },
      FOLDER,
      null,
      fs
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return {
    write: (name: string, text: string) => files.set(join(FOLDER, name), text),
    start: async () => {
      await launch([])
      instructionsKey = context.launchedInstructions?.('s1')?.key
    },
    /** A new app process: only the record is left. */
    restart: () => {
      context = createBotTurnContext(fs)
      return launch([{ nativeId: 'c1' }])
    },
    rewind: () => {
      instructionsKey = undefined
    },
    keepOnlyRulesKey: () => {
      instructionsKey = instructionsKey?.split(':')[0]
    },
    key: () => instructionsKey,
    turn: async () => {
      const plan = await context.plan('s1', HELLO, instructionsKey ?? null)
      instructionsKey = plan?.instructionsKey ?? instructionsKey
      plan?.given({ instructionsRecorded: plan.instructionsKey !== undefined })
      return plan?.text ?? ''
    }
  }
}

describe('the first turn after a restart', () => {
  it('says nothing when nothing changed', async () => {
    const chat = chatWith('Be brief.', '- 2026-11-01 ships on Fridays')
    await chat.start()
    expect(await chat.turn()).toBe('')
    await chat.restart()
    expect(await chat.turn()).toBe('')
    // The record keeps 256 characters; the shared notes need up to 128 of them.
    expect(chat.key()!.length).toBeLessThanOrEqual(128)
  })

  it('says nothing of an empty SOUL.md, even when an older version left no word of it', async () => {
    const chat = chatWith('\n')
    await chat.start()
    chat.keepOnlyRulesKey()
    await chat.restart()
    expect(await chat.turn()).toBe('')
  })

  it('still sends a SOUL.md or a MEMORY.md changed while Pelago was closed, once', async () => {
    const chat = chatWith('Be brief.', '- 2026-11-01 ships on Fridays')
    await chat.start()
    chat.write('SOUL.md', 'Be kind.')
    await chat.restart()
    const told = await chat.turn()
    expect(told).toContain('Your SOUL.md was updated')
    expect(told).toContain('Be kind.')
    expect(told).not.toContain('MEMORY.md')
    await chat.restart()
    expect(await chat.turn()).toBe('')

    chat.write('MEMORY.md', '- 2026-11-02 likes tea')
    await chat.restart()
    const memory = await chat.turn()
    expect(memory).toContain('likes tea')
    expect(memory).not.toContain('SOUL.md')
  })

  it('does not call a SOUL.md updated when an older version left no word of it', async () => {
    const chat = chatWith('Be brief.')
    await chat.start()
    chat.keepOnlyRulesKey()
    await chat.restart()
    const told = await chat.turn()
    expect(told).toContain('may be unchanged')
    expect(told).toContain('Be brief.')
    expect(told).not.toContain('was updated')
    await chat.restart()
    expect(await chat.turn()).toBe('')
  })

  it('says that a SOUL.md was emptied while Pelago was closed', async () => {
    const chat = chatWith('Be brief.')
    await chat.start()
    chat.write('SOUL.md', '')
    await chat.restart()
    expect(await chat.turn()).toContain('(empty)')
    await chat.restart()
    expect(await chat.turn()).toBe('')
  })

  it('sends the files again after a rewind, which may have taken them out of the chat', async () => {
    const chat = chatWith('Be brief.')
    await chat.start()
    chat.write('SOUL.md', 'Be kind.')
    await chat.turn()
    chat.rewind()
    expect(await chat.turn()).toContain('Tools and Rules')
    await chat.restart()
    expect(await chat.turn()).toContain('Be kind.')
  })
})

it('a plan that only owes a receipt adds no blank lines to a shared update', () => {
  const merged = mergeSharedTurnPlans(
    { text: '', given: () => {} },
    { text: 'Shared.', commit: () => {} }
  )
  expect(merged?.text).toBe('Shared.')
})
