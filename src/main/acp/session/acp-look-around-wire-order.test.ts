// Tests for real agy 1.6.x wire order (sequences A/B/C/D) in look-around: grace-timer watchdog,
// output/completed violation detection, shellLook folder inspection, and refusal continuation cap.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { ANTIGRAVITY_LAUNCH_SPEC } from '../../antigravity/antigravity-acp-launch-spec'
import { beginRun, upNextItems } from '../../bots/bot-look-around-state'
import { BotLookAroundStore } from '../../bots/bot-look-around-store'
import { hasLookAroundReadOnlyViolation } from '../../bots/bot-look-around-violation'
import { BOT_LOOK_AROUND_METHODS } from '../../runtime/rpc/methods/bots-look-around'
import { attachBotCliAuthToContext } from '../../runtime/rpc/server/bot-cli-auth-tokens'
import {
  acquireAntigravityTestSession,
  createRefusalTestCleanup,
  PromptParams,
  runAgyPermissionSequence
} from '../turns/acp-refusal-continuation.test-fixture'
import { createAcpLookAroundGuard } from './acp-look-around-guard'

vi.mock('../../antigravity/native-account-launch', () => ({
  restoreSelectedAntigravityAccount: async () => undefined
}))

const cleanup = createRefusalTestCleanup()
afterEach(async () => {
  await cleanup.disposeAll()
})

describe('Antigravity look-around real wire order (sequences A/B/C/D)', () => {
  it('handles sequences A/B/C/D in look-around, continues after a refusal in the same turn, and stores a suggestion', async () => {
    const run = await acquireAntigravityTestSession(cleanup, {
      sessionId: 'look-seq-abcd',
      readOnly: 'look-around'
    })
    const store = new BotLookAroundStore({ read: () => null, write: async () => {} }, () => {})
    const bot = { id: 'chief-1', name: 'Chief', agent: 'antigravity', paused: false } as Bot
    store.update(bot.id, (state) => ({
      state: beginRun(state, 'look-seq-abcd', 1_000),
      result: null
    }))
    const suggestMethod = BOT_LOOK_AROUND_METHODS.find((m) => m.name === 'bots.suggest')!

    const seenPrompts: string[] = []
    run.agent.on('session/prompt', (frame) => {
      const text = PromptParams.parse(frame.params).prompt[0]!.text
      seenPrompts.push(text)
      if (seenPrompts.length === 1) {
        void (async () => {
          // Sequence D + A: Windows folder listing via Get-ChildItem (allowed via shellLook).
          const gci = await runAgyPermissionSequence({
            agent: run.agent,
            sessionId: 'agy-conv-1',
            requestId: 1,
            toolCallId: 'call-gci',
            kind: 'execute',
            title: 'Get-ChildItem',
            rawInput: { CommandLine: 'Get-ChildItem', WaitMsBeforeAsync: 5000, Cwd: run.botFolder }
          })
          expect(gci.allowed).toBe(true)

          // Sequence C: unasked file read + unasked built-in web search.
          run.agent.notify('session/update', {
            sessionId: 'agy-conv-1',
            update: {
              sessionUpdate: 'tool_call',
              toolCallId: 'call-read',
              kind: 'read',
              title: 'Read notes.md',
              rawInput: { Path: join(run.botFolder, 'notes.md') },
              status: 'in_progress'
            }
          })
          run.agent.notify('session/update', {
            sessionId: 'agy-conv-1',
            update: { sessionUpdate: 'tool_call_update', toolCallId: 'call-read', status: 'completed' }
          })
          run.agent.notify('session/update', {
            sessionId: 'agy-conv-1',
            update: {
              sessionUpdate: 'tool_call',
              toolCallId: 'call-web',
              kind: 'search',
              title: 'Search',
              rawInput: { query: 'Pelago roadmap' },
              status: 'in_progress'
            }
          })
          run.agent.notify('session/update', {
            sessionId: 'agy-conv-1',
            update: { sessionUpdate: 'tool_call_update', toolCallId: 'call-web', status: 'completed' }
          })

          // Sequence B: file edit refused, plus a queued read arriving directly as failed, then silent end_turn.
          const edit = await runAgyPermissionSequence({
            agent: run.agent,
            sessionId: 'agy-conv-1',
            requestId: 2,
            toolCallId: 'call-edit',
            kind: 'edit',
            title: 'File c.txt',
            rawInput: { Path: join(run.botFolder, 'c.txt') }
          })
          expect(edit.allowed).toBe(false)
          run.agent.notify('session/update', {
            sessionId: 'agy-conv-1',
            update: {
              sessionUpdate: 'tool_call',
              toolCallId: 'call-queued-read',
              kind: 'read',
              title: 'Read notes.md',
              rawInput: { Path: join(run.botFolder, 'notes.md') },
              status: 'failed'
            }
          })
          run.agent.reply(frame, { stopReason: 'end_turn' })
        })()
        return
      }

      // Second wire prompt (automatic continuation inside the same Pelago turn): store suggestion and finish.
      void (async () => {
        const suggestCmd = await runAgyPermissionSequence({
          agent: run.agent,
          sessionId: 'agy-conv-1',
          requestId: 3,
          toolCallId: 'call-suggest',
          kind: 'execute',
          title: 'pelago bot suggest',
          rawInput: {
            CommandLine:
              "pelago bot suggest --title 'Create c.txt' --why 'Needed for follow-up' --ask 'Create c.txt'"
          }
        })
        expect(suggestCmd.allowed).toBe(true)
        const ctx = {
          caller: { kind: 'local-cli' as const },
          runtime: { bots: { enabled: () => true, list: () => [bot] }, lookAround: store }
        }
        attachBotCliAuthToContext(ctx, { kind: 'session', sessionId: 'look-seq-abcd' })
        await suggestMethod.handler(
          {
            callerSessionId: 'look-seq-abcd',
            title: 'Create c.txt',
            why: 'Needed for follow-up',
            ask: 'Create c.txt'
          },
          ctx as never
        )
        run.agent.notify('session/update', {
          sessionId: 'agy-conv-1',
          update: {
            sessionUpdate: 'agent_message_chunk',
            content: { type: 'text', text: 'Recorded suggestion to create c.txt.' }
          }
        })
        run.agent.reply(frame, { stopReason: 'end_turn' })
      })()
    })

    run.session.turns!.dispatch(
      {
        clientMessageId: 'look-turn-1',
        prompt: [{ type: 'text', text: 'Look around and suggest next steps.' }],
        requestedAt: 1_000
      },
      'cancel'
    )
    await run.session.turns!.whenIdle()

    expect(seenPrompts).toHaveLength(2)
    expect(seenPrompts[1]).toContain('c.txt')
    expect(seenPrompts[1]).toContain('read-only')
    expect(seenPrompts[1]).toContain('Do not try another way')
    expect(seenPrompts[1]).toContain('suggestion')
    expect(hasLookAroundReadOnlyViolation('look-seq-abcd')).toBe(false)
    expect(run.session.journalClosed).toBeNull()
    expect(upNextItems(store.get(bot.id), 2_000)).toEqual([
      expect.objectContaining({ title: 'Create c.txt' })
    ])
  })

  it('caps consecutive refusal continuations at 5 and stops cleanly on the 6th refusal', async () => {
    const run = await acquireAntigravityTestSession(cleanup, {
      sessionId: 'look-cap-5',
      readOnly: 'look-around'
    })
    let prompts = 0
    run.agent.on('session/prompt', (frame) => {
      prompts += 1
      const current = prompts
      void (async () => {
        const res = await runAgyPermissionSequence({
          agent: run.agent,
          sessionId: 'agy-conv-1',
          requestId: current,
          toolCallId: `edit-${current}`,
          kind: 'edit',
          title: `File ${current}.txt`,
          rawInput: { Path: join(run.botFolder, `${current}.txt`) }
        })
        expect(res.allowed).toBe(false)
        run.agent.reply(frame, { stopReason: 'end_turn' })
      })()
    })

    run.session.turns!.dispatch(
      { clientMessageId: 'cap-turn', prompt: [{ type: 'text', text: 'Look around' }], requestedAt: 1 },
      'cancel'
    )
    await run.session.turns!.whenIdle()

    // 1 initial prompt + 5 continuations = 6 wire prompts; 6th refusal stops without a 7th prompt.
    expect(prompts).toBe(6)
    expect(hasLookAroundReadOnlyViolation('look-cap-5')).toBe(false)
    expect(run.session.journalClosed).toBeNull()
  })

  it('distinguishes real in_progress -> pending from silent unasked execution via grace timer, output, and completed', async () => {
    const botFolder = join(await cleanup.makeTemp('pelago-grace-'), '.orca', 'bots', 'chief-1')
    mkdirSync(botFolder, { recursive: true })
    const timers = new Map<number, { fn: () => void; ms: number }>()
    let nextId = 1
    const violations: string[] = []
    const sessionId = 'look-grace-unit'
    cleanup.trackSession(sessionId)

    const guard = createAcpLookAroundGuard({
      sessionId,
      folder: botFolder,
      spec: ANTIGRAVITY_LAUNCH_SPEC,
      onViolation: (reason) => violations.push(reason),
      unaskedGraceMs: 2_000,
      scheduleTimer: (fn, ms) => {
        const id = nextId++
        timers.set(id, { fn, ms })
        return id as unknown as ReturnType<typeof setTimeout>
      },
      cancelTimer: (handle) => {
        timers.delete(handle as unknown as number)
      }
    })
    await guard.preloadScope()

    // 1. Real agy Sequence B: in_progress -> pending -> request_permission -> reject_once -> in_progress -> failed.
    guard.observeEvent({
      kind: 'known',
      notification: {
        sessionId: 'agy-1',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'c-ask',
          kind: 'edit',
          title: 'File c.txt',
          rawInput: { Path: join(botFolder, 'c.txt') },
          status: 'in_progress'
        }
      }
    })
    expect(violations).toEqual([])
    expect(timers.size).toBe(1)

    guard.observeEvent({
      kind: 'known',
      notification: {
        sessionId: 'agy-1',
        update: { sessionUpdate: 'tool_call_update', toolCallId: 'c-ask', status: 'pending' }
      }
    })
    expect(timers.size).toBe(0)
    await guard.onPermission(
      {
        sessionId: 'agy-1',
        toolCall: { toolCallId: 'c-ask', kind: 'edit', title: 'File c.txt', status: 'pending' },
        options: [
          { optionId: 'once', kind: 'allow_once', name: 'Allow' },
          { optionId: 'deny', kind: 'reject_once', name: 'Deny' }
        ]
      },
      { id: 1, signal: new AbortController().signal }
    )
    guard.observeEvent({
      kind: 'known',
      notification: {
        sessionId: 'agy-1',
        update: { sessionUpdate: 'tool_call_update', toolCallId: 'c-ask', status: 'in_progress' }
      }
    })
    guard.observeEvent({
      kind: 'known',
      notification: {
        sessionId: 'agy-1',
        update: { sessionUpdate: 'tool_call_update', toolCallId: 'c-ask', status: 'failed' }
      }
    })
    expect(violations).toEqual([])

    // 2. Unasked edit carrying output content while in_progress violates immediately.
    const outViolations: string[] = []
    cleanup.trackSession('look-output-unit')
    const outGuard = createAcpLookAroundGuard({
      sessionId: 'look-output-unit',
      folder: botFolder,
      spec: ANTIGRAVITY_LAUNCH_SPEC,
      onViolation: (reason) => outViolations.push(reason)
    })
    await outGuard.preloadScope()
    outGuard.observeEvent({
      kind: 'known',
      notification: {
        sessionId: 'agy-1',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'c-out',
          kind: 'edit',
          title: 'File out.txt',
          rawInput: { Path: join(botFolder, 'out.txt') },
          rawOutput: { written: true },
          status: 'in_progress'
        }
      }
    })
    expect(outViolations).toHaveLength(1)
    outGuard.dispose()

    // 3. Refused call arriving as completed (instead of failed) violates immediately.
    const deniedDoneViolations: string[] = []
    cleanup.trackSession('look-denied-done-unit')
    const deniedGuard = createAcpLookAroundGuard({
      sessionId: 'look-denied-done-unit',
      folder: botFolder,
      spec: ANTIGRAVITY_LAUNCH_SPEC,
      onViolation: (reason) => deniedDoneViolations.push(reason)
    })
    await deniedGuard.preloadScope()
    await deniedGuard.onPermission(
      {
        sessionId: 'agy-1',
        toolCall: {
          toolCallId: 'c-denied-done',
          kind: 'edit',
          title: 'File bad.txt',
          rawInput: { Path: join(botFolder, 'bad.txt') },
          status: 'pending'
        },
        options: [
          { optionId: 'once', kind: 'allow_once', name: 'Allow' },
          { optionId: 'deny', kind: 'reject_once', name: 'Deny' }
        ]
      },
      { id: 2, signal: new AbortController().signal }
    )
    deniedGuard.observeEvent({
      kind: 'known',
      notification: {
        sessionId: 'agy-1',
        update: { sessionUpdate: 'tool_call_update', toolCallId: 'c-denied-done', status: 'completed' }
      }
    })
    expect(deniedDoneViolations).toHaveLength(1)
    deniedGuard.dispose()

    // 4. Unasked edit staying in_progress past the 2s grace timer triggers a violation.
    guard.observeEvent({
      kind: 'known',
      notification: {
        sessionId: 'agy-1',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'c-silent',
          kind: 'edit',
          title: 'File silent.txt',
          rawInput: { Path: join(botFolder, 'silent.txt') },
          status: 'in_progress'
        }
      }
    })
    expect(violations).toEqual([])
    expect(timers.size).toBe(1)
    const [timer] = [...timers.values()]
    expect(timer!.ms).toBe(2_000)
    timer!.fn()
    expect(violations).toHaveLength(1)
    expect(violations[0]).toContain('did not request permission')
    guard.dispose()
  })
})
