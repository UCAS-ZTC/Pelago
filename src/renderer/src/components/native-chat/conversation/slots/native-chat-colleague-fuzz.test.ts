// Randomized property-based invariant test (2000+ fixed seeds) for colleague-reply thread merging.
// Ironclad rule: enabling colleague replies may only move and merge; it must NEVER drop, duplicate,
// or misattribute any owner message, employee prose segment, image, or tool step.
import { describe, expect, it } from 'vitest'
import type {
  NativeChatBlock,
  NativeChatMessage
} from '../../../../../../shared/native-chat/native-chat-types'
import { nativeChatMessageSenderFields } from '../../../../../../shared/native-chat-message-sender-fields'
import { EVENT_ONLY_SCHEDULE } from '../../../../../../shared/automation-event-triggers'
import type { AutomationRunMessage } from '../../../../../../shared/automations/automation-run-message'
import type { BotAutomationFacts } from '../../../../../../shared/bots/bot-automation-rows'
import {
  COLLEAGUE_ASK_FRAME_KIND,
  COLLEAGUE_ASK_FRAME_PROVIDER,
  COLLEAGUE_ASK_FRAME_TEXT,
  type PelagoColleagueAskNotice
} from '../../../../../../shared/ztc-bots/pelago-colleague-ask-row'
import { parseColleagueRepliesFromMessage } from '../../../../../../shared/ztc-bots/pelago-colleague-mail-parse'
import { DELEGATION_UPDATE_SOURCE } from '../../../../../../shared/ztc-bots/pelago-work-notice'
import { buildNativeChatTranscript } from './native-chat-transcript-slots'
import { createNativeChatColleagueThreadIndex } from './native-chat-colleague-threads'
import type { NativeChatTranscriptSlotsInput } from './native-chat-transcript-input'
import {
  FUZZ_T0,
  inspectFuzzDrawnTranscript,
  makeFuzzMailNotice
} from './native-chat-colleague-fuzz-helpers'

type FuzzRng = {
  next: () => number
  int: (maxExclusive: number) => number
  chance: (prob: number) => boolean
  pick: <T>(items: readonly T[]) => T
}

function createFuzzRng(seed: number): FuzzRng {
  let state = seed >>> 0
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    next,
    int: (maxExclusive) => Math.floor(next() * maxExclusive),
    chance: (prob) => next() < prob,
    pick: (items) => items[Math.floor(next() * items.length)]!
  }
}

function makeFuzzTextMsg(
  id: string,
  role: NativeChatMessage['role'],
  blocks: NativeChatBlock[],
  seq: number,
  extra: Partial<NativeChatMessage> = {}
): NativeChatMessage {
  return {
    id,
    role,
    source: 'transcript',
    timestamp: FUZZ_T0 + seq * 1_000,
    journalPosition: { sequence: seq, index: 0 },
    blocks,
    ...extra
  }
}

function makeFuzzAskFrame(
  id: string,
  notice: PelagoColleagueAskNotice,
  seq: number
): NativeChatMessage {
  const head = JSON.stringify(notice)
  return makeFuzzTextMsg(
    id,
    'system',
    [
      {
        type: 'text',
        text: COLLEAGUE_ASK_FRAME_TEXT,
        providerFrame: {
          provider: COLLEAGUE_ASK_FRAME_PROVIDER,
          kind: COLLEAGUE_ASK_FRAME_KIND,
          payload: { head, byteLength: head.length, digest: 'fuzz', truncated: false }
        }
      }
    ],
    seq
  )
}

function makeFuzzDelegationWake(id: string, text: string, seq: number): NativeChatMessage {
  const body = {
    kind: 'message' as const,
    role: 'user' as const,
    blocks: [{ type: 'text' as const, text }],
    memorySource: DELEGATION_UPDATE_SOURCE
  }
  return {
    ...makeFuzzTextMsg(id, 'user', body.blocks, seq),
    ...nativeChatMessageSenderFields(body, 'user')
  }
}

const SEED_COUNT = 2000
const EMPTY_MAP = new Map()
const COLLEAGUES = [
  { id: 'bot-alice', name: 'Alice' },
  { id: 'bot-bob', name: 'Bob' },
  { id: 'bot-carol', name: 'Carol' }
] as const

type OpenAsk = {
  refId: string
  kind: 'delegation' | 'mail'
  colleagueId: string
  colleagueName: string
  title: string
  originTurnKey: string
  clearEpoch: number
  legacy: boolean
  answeredCount: number
  canCorrect: boolean
  wasFailed: boolean
}

type GeneratedScenario = {
  seed: number
  messages: NativeChatMessage[]
  turnKeys: (string | undefined)[]
  turnStatuses: NativeChatTranscriptSlotsInput['turnStatuses']
  liveTurnKey: string | undefined
  isWorking: boolean
  botNameById: Map<string, string>
  delegationOpenById: Map<string, boolean>
  canceledDelegationIds: Set<string>
  summary: string[]
}

function generateScenario(seed: number): GeneratedScenario {
  const rng = createFuzzRng(seed)
  const messages: NativeChatMessage[] = []
  const turnKeys: (string | undefined)[] = []
  const completedByTurn: Record<
    string,
    { startedAt: number; workedSeconds: number; thinking: boolean }
  > = {}
  const botNameById = new Map<string, string>(COLLEAGUES.map((c) => [c.id, c.name]))
  const delegationOpenById = new Map<string, boolean>()
  const canceledDelegationIds = new Set<string>()
  const summary: string[] = []
  const openAsks: OpenAsk[] = []
  let seq = 1
  let refCounter = 1
  let clearEpoch = 0

  const push = (m: NativeChatMessage, turnKey: string | undefined, tag: string) => {
    messages.push(m)
    turnKeys.push(turnKey)
    summary.push(`#${seq - 1} [${turnKey ?? '-'}] ${m.id}: ${tag}`)
  }

  const nextToolCall = (
    label: string,
    extraInput?: Record<string, unknown>,
    resultText?: string
  ): NativeChatBlock[] => {
    const callId = `call_${seq}_${refCounter++}`
    return [
      {
        type: 'tool-call',
        callId,
        name: extraInput ? 'delegation_dispatch' : 'web_search',
        state: 'completed',
        input: extraInput ?? { query: label }
      },
      { type: 'tool-result', callId, output: resultText ?? `ok:${label}` }
    ]
  }

  const makeReplyForAsk = (
    ask: OpenAsk,
    replyTurnKey: string,
    mode: 'normal' | 'auto' | 'corrected' | 'failed'
  ): NativeChatMessage => {
    const id = `w_${seq}`
    const bodyMarker = `REPLY_BODY_${ask.refId}_${seq}`
    if (ask.kind === 'delegation') {
      const header =
        mode === 'corrected'
          ? `[Pelago Corrected Report \u00b7 ${ask.refId} \u00b7 ${ask.colleagueName}]`
          : mode === 'auto'
            ? `[Pelago Auto-Captured Report \u00b7 ${ask.refId} \u00b7 ${ask.colleagueName} ended its turn without explicit report]`
            : mode === 'failed'
              ? `[Pelago Delegation FAILED \u00b7 ${ask.refId} \u00b7 ${ask.colleagueName}]`
              : `[Pelago Delegation REPORTED \u00b7 ${ask.refId} \u00b7 ${ask.colleagueName}]`
      const text = [header, `Task: ${ask.title}`, '', '<<<', bodyMarker, '>>>'].join('\n')
      const wake = makeFuzzDelegationWake(id, text, seq++)
      push(wake, replyTurnKey, `wake(${mode},${ask.refId})`)
      return wake
    }
    const text =
      mode === 'failed'
        ? `${ask.colleagueName} ended its turn without answering your question, so do it yourself or tell your owner that ${ask.colleagueName} couldn't take it.`
        : bodyMarker
    const mail = makeFuzzMailNotice(id, ask.colleagueId, ask.colleagueName, ask.title, text, seq++, {
      replyTo: ask.legacy ? undefined : ask.refId,
      threadId: ask.legacy ? undefined : ask.refId
    })
    push(mail, replyTurnKey, `mail(${mode},${ask.refId})`)
    return mail
  }

  const maybeCreateAsk = (turnKey: string, toolOnly: boolean): OpenAsk | null => {
    const colleague = rng.pick(COLLEAGUES)
    const isLegacy = rng.chance(0.2)
    const isDelegation = rng.chance(0.7)
    const refId = isDelegation
      ? `D-fuzz-${seed}-${refCounter++}`
      : `msg_fuzz_${seed}_${refCounter++}`
    const title = `Task ${refId}`
    const ask: OpenAsk = {
      refId,
      kind: isDelegation ? 'delegation' : 'mail',
      colleagueId: colleague.id,
      colleagueName: colleague.name,
      title,
      originTurnKey: turnKey,
      clearEpoch,
      legacy: isLegacy,
      answeredCount: 0,
      canCorrect: false,
      wasFailed: false
    }
    if (isLegacy) {
      const blocks = nextToolCall(
        title,
        { to_bot: colleague.id, title },
        isDelegation ? `Created ${refId}` : 'Sent ok'
      )
      push(
        makeFuzzTextMsg(`legacy_t_${seq}`, 'assistant', blocks, seq++),
        turnKey,
        `legacy-dispatch(${refId})`
      )
    } else {
      if (toolOnly) {
        const blocks = nextToolCall(title, { to_bot: colleague.id, title }, `Dispatched ${refId}`)
        push(
          makeFuzzTextMsg(`ask_t_${seq}`, 'assistant', blocks, seq++),
          turnKey,
          `ask-tool(${refId})`
        )
      }
      push(
        makeFuzzAskFrame(
          `ask_${seq}`,
          {
            refId,
            kind: isDelegation ? 'delegation' : 'question',
            colleagueBotId: colleague.id,
            colleagueName: colleague.name,
            title,
            sentAt: FUZZ_T0 + seq * 1_000
          },
          seq++
        ),
        turnKey,
        `ask-frame(${refId})`
      )
    }
    openAsks.push(ask)
    delegationOpenById.set(refId, true)
    return ask
  }

  const emitEmployeeWorkAndProse = (
    turnKey: string,
    opts: { allowToolOnly: boolean; allowAsk: boolean; allowSameTurnReply: boolean }
  ) => {
    const roll = rng.int(5)
    // Tool-only turn (no prose at all) -> directly stresses Bug #2.
    if (opts.allowToolOnly && roll === 0) {
      const askCreated = opts.allowAsk ? maybeCreateAsk(turnKey, true) : null
      if (!askCreated) {
        const blocks = nextToolCall(`search_${seq}`)
        push(makeFuzzTextMsg(`at_${seq}`, 'assistant', blocks, seq++), turnKey, 'tool-only')
      }
      return
    }
    const segments = 1 + rng.int(3)
    let sameTurnAsk: OpenAsk | null = null
    for (let s = 0; s < segments; s += 1) {
      if (s === 0 && opts.allowAsk && rng.chance(0.55)) {
        sameTurnAsk = maybeCreateAsk(turnKey, false)
      }
      const includeProse = rng.chance(0.8)
      const includeTool = rng.chance(0.55)
      const includeImage = rng.chance(0.25)
      const blocks: NativeChatBlock[] = []
      if (includeProse) {
        const mention = rng.chance(0.25) ? ` (mentioning ${rng.pick(COLLEAGUES).name})` : ''
        blocks.push({ type: 'text', text: `PROSE_${turnKey}_${seq}${mention}` })
      }
      if (includeImage) {
        blocks.push({ type: 'image-ref', path: `/workspace/img_${seq}.png`, alt: `img_${seq}` })
      }
      if (includeTool) {
        blocks.push(...nextToolCall(`step_${seq}`))
      }
      if (blocks.length === 0) {
        // Told to say nothing until the colleague answers, an employee ends with the quiet marker.
        blocks.push({ type: 'text', text: opts.allowAsk && rng.chance(0.5) ? 'NO_REPLY' : `PROSE_${turnKey}_${seq}` })
      }
      push(
        makeFuzzTextMsg(`a_${seq}`, 'assistant', blocks, seq++),
        turnKey,
        `assistant(p=${includeProse ? 1 : 0},t=${includeTool ? 1 : 0},i=${includeImage ? 1 : 0})`
      )
      // Same-turn colleague reply arriving mid-turn -> directly stresses Bug #3.
      if (
        opts.allowSameTurnReply &&
        sameTurnAsk &&
        sameTurnAsk.answeredCount === 0 &&
        s === 0 &&
        rng.chance(0.28)
      ) {
        makeReplyForAsk(sameTurnAsk, turnKey, 'normal')
        sameTurnAsk.answeredCount += 1
        delegationOpenById.set(sameTurnAsk.refId, false)
      }
    }
  }

  const stepCount = 3 + rng.int(9)
  let lastTurnKey: string | undefined
  for (let step = 0; step < stepCount; step += 1) {
    const eligibleOpen = openAsks.filter((a) => a.clearEpoch === clearEpoch && a.answeredCount === 0)
    const eligibleCorrectable = openAsks.filter(
      (a) => a.clearEpoch === clearEpoch && (a.canCorrect || a.wasFailed)
    )
    const actionRoll = rng.next()

    // Context clear
    if (step > 0 && actionRoll < 0.08) {
      const clearId = `clear_${seq}`
      push(
        makeFuzzTextMsg(
          clearId,
          'system',
          [
            {
              type: 'text',
              text: 'Context cleared',
              contextClear: {
                operationId: `clear-${seed}-${seq}`,
                afterFence: seq,
                clearedAt: FUZZ_T0 + seq * 1_000
              }
            }
          ],
          seq++
        ),
        undefined,
        'context-clear'
      )
      clearEpoch += 1
      continue
    }

    // Unsolicited colleague question (NOT a reply -> must never be misattributed)
    if (step > 0 && actionRoll < 0.15) {
      const colleague = rng.pick(COLLEAGUES)
      const qId = `q_${seq}`
      const mail = makeFuzzMailNotice(
        qId,
        colleague.id,
        colleague.name,
        `New topic ${seq}`,
        `UNSOLICITED_Q_${seq}`,
        seq++,
        { isIncomingRequest: true }
      )
      push(mail, qId, `unsolicited-question(${colleague.name})`)
      emitEmployeeWorkAndProse(qId, {
        allowToolOnly: false,
        allowAsk: false,
        allowSameTurnReply: false
      })
      completedByTurn[qId] = { startedAt: FUZZ_T0 + seq * 1_000, workedSeconds: 10, thinking: false }
      lastTurnKey = qId
      continue
    }

    // Pelago reminds the asker of a report: its own words, never the colleague's
    const reported = openAsks.filter((a) => a.kind === 'delegation' && a.answeredCount > 0)
    if (reported.length > 0 && rng.chance(0.12)) {
      const target = rng.pick(reported)
      const head = rng.chance(0.5) ? 'Review Reminder' : 'Review Escalation'
      const rId = `r_${seq}`
      const text = [
        `[Pelago ${head} \u00b7 ${target.refId} \u00b7 ${target.colleagueName}]`,
        `Task: ${target.title}`,
        '',
        '<<<',
        `${target.colleagueName} handed in this work 10 minutes ago and it is still waiting for your review.`,
        '',
        'Summary:',
        `REMINDED_${target.refId}`,
        '>>>'
      ].join('\n')
      push(makeFuzzDelegationWake(rId, text, seq++), rId, `reminder(${head},${target.refId})`)
      emitEmployeeWorkAndProse(rId, {
        allowToolOnly: false,
        allowAsk: false,
        allowSameTurnReply: false
      })
      completedByTurn[rId] = { startedAt: FUZZ_T0 + seq * 1_000, workedSeconds: 8, thinking: false }
      lastTurnKey = rId
      continue
    }

    // Correction arriving in its own turn
    if (eligibleCorrectable.length > 0 && actionRoll < 0.28) {
      const target = rng.pick(eligibleCorrectable)
      const wId = `w_${seq}`
      makeReplyForAsk(target, wId, target.kind === 'delegation' ? 'corrected' : 'normal')
      target.canCorrect = false
      target.wasFailed = false
      target.answeredCount += 1
      emitEmployeeWorkAndProse(wId, {
        allowToolOnly: false,
        allowAsk: false,
        allowSameTurnReply: false
      })
      completedByTurn[wId] = { startedAt: FUZZ_T0 + seq * 1_000, workedSeconds: 12, thinking: false }
      lastTurnKey = wId
      continue
    }

    // Two replies arriving together (batch wake)
    if (eligibleOpen.filter((a) => a.kind === 'delegation').length >= 2 && actionRoll < 0.42) {
      const dels = eligibleOpen.filter((a) => a.kind === 'delegation').slice(0, 2)
      const wId = `wb_${seq}`
      const batchText = [
        `[Pelago Batch Complete \u00b7 B-${seed}-${seq} \u00b7 2/2 reported]`,
        ...dels.flatMap((d) => [
          `- **${d.refId}** (${d.colleagueName} \u00b7 reported): ${d.title}`,
          '<<<',
          `BATCH_BODY_${d.refId}_${seq}`,
          '>>>'
        ])
      ].join('\n')
      push(
        makeFuzzDelegationWake(wId, batchText, seq++),
        wId,
        `batch(${dels.map((d) => d.refId).join(',')})`
      )
      for (const d of dels) {
        d.answeredCount += 1
        delegationOpenById.set(d.refId, false)
      }
      emitEmployeeWorkAndProse(wId, {
        allowToolOnly: false,
        allowAsk: false,
        allowSameTurnReply: false
      })
      completedByTurn[wId] = { startedAt: FUZZ_T0 + seq * 1_000, workedSeconds: 18, thinking: false }
      lastTurnKey = wId
      continue
    }

    // Colleague reply arriving in its own separate turn
    if (eligibleOpen.length > 0 && actionRoll < 0.62) {
      const target = rng.pick(eligibleOpen)
      const wId = `w_${seq}`
      const modeRoll = rng.next()
      const mode =
        target.kind === 'delegation' && modeRoll < 0.25
          ? 'auto'
          : modeRoll < 0.45
            ? 'failed'
            : 'normal'
      makeReplyForAsk(target, wId, mode)
      target.answeredCount += 1
      if (mode === 'auto') {
        target.canCorrect = true
      }
      if (mode === 'failed' && target.kind === 'mail') {
        target.wasFailed = true
      }
      delegationOpenById.set(target.refId, false)
      emitEmployeeWorkAndProse(wId, {
        allowToolOnly: false,
        allowAsk: false,
        allowSameTurnReply: false
      })
      completedByTurn[wId] = { startedAt: FUZZ_T0 + seq * 1_000, workedSeconds: 15, thinking: false }
      lastTurnKey = wId
      continue
    }

    // Boss-opened turn (optionally with a colleague reply arriving mid-turn -> directly stresses Bug #1!)
    const uId = `u_${seq}`
    const ownerBlocks: NativeChatBlock[] = [{ type: 'text', text: `OWNER_${uId}` }]
    if (rng.chance(0.15)) {
      ownerBlocks.push({ type: 'image-ref', path: `/owner/img_${seq}.png`, alt: `owner_img_${seq}` })
    }
    push(makeFuzzTextMsg(uId, 'user', ownerBlocks, seq++), uId, 'owner')

    if (eligibleOpen.length > 0 && rng.chance(0.45)) {
      const midTarget = rng.pick(eligibleOpen)
      makeReplyForAsk(midTarget, uId, 'normal')
      midTarget.answeredCount += 1
      delegationOpenById.set(midTarget.refId, false)
    }
    emitEmployeeWorkAndProse(uId, {
      allowToolOnly: true,
      allowAsk: true,
      allowSameTurnReply: true
    })
    completedByTurn[uId] = { startedAt: FUZZ_T0 + seq * 1_000, workedSeconds: 25, thinking: false }
    lastTurnKey = uId
  }

  // The host knows some of the unanswered tasks as canceled, whoever canceled them and however long ago.
  for (const ask of openAsks) {
    if (ask.kind === 'delegation' && !ask.legacy && ask.answeredCount === 0 && rng.chance(0.4)) {
      canceledDelegationIds.add(ask.refId)
      delegationOpenById.set(ask.refId, false)
    }
  }

  const isWorking = lastTurnKey !== undefined && rng.chance(0.25)
  if (isWorking && lastTurnKey) {
    delete completedByTurn[lastTurnKey]
  }
  const turnStatuses: NativeChatTranscriptSlotsInput['turnStatuses'] = {
    active: isWorking
      ? { startedAt: FUZZ_T0 + seq * 1_000, workedSeconds: null, thinking: false }
      : null,
    completedByTurn
  }

  return {
    seed,
    messages,
    turnKeys,
    turnStatuses,
    liveTurnKey: isWorking ? lastTurnKey : undefined,
    isWorking,
    botNameById,
    delegationOpenById,
    canceledDelegationIds,
    summary
  }
}

function assertConservation(
  scenario: GeneratedScenario,
  expandedTurnKeys: ReadonlySet<string>,
  modeLabel: string
): void {
  const baseInput: NativeChatTranscriptSlotsInput = {
    messages: scenario.messages,
    turnKeys: scenario.turnKeys,
    liveTurnKey: scenario.liveTurnKey,
    receipts: EMPTY_MAP,
    turnStatuses: scenario.turnStatuses,
    turnDiffs: EMPTY_MAP,
    expandedTurnKeys,
    isWorking: scenario.isWorking,
    lifecycleWorking: false
  }
  const offSlots = buildNativeChatTranscript({
    ...baseInput,
    colleagueReplies: { enabled: false }
  }).slots
  const onSlots = buildNativeChatTranscript({
    ...baseInput,
    colleagueReplies: {
      enabled: true,
      botNameById: scenario.botNameById,
      delegationOpenById: scenario.delegationOpenById,
      canceledDelegationIds: scenario.canceledDelegationIds
    }
  }).slots

  const off = inspectFuzzDrawnTranscript(offSlots, expandedTurnKeys)
  const on = inspectFuzzDrawnTranscript(onSlots, expandedTurnKeys)
  const errors: string[] = []

  if (on.invalidThreadAnchors.length > 0) {
    errors.push(
      `Thread attached to non-drawing/non-assistant slot: ${on.invalidThreadAnchors.join(', ')}`
    )
  }
  if (JSON.stringify(on.ownerRowIds) !== JSON.stringify(off.ownerRowIds)) {
    errors.push(
      `Owner rows changed: off=${JSON.stringify(off.ownerRowIds)} vs on=${JSON.stringify(on.ownerRowIds)}`
    )
  }
  for (const [key, offCount] of off.proseCounts) {
    const onCount = on.proseCounts.get(key) ?? 0
    if (onCount !== offCount) {
      errors.push(`Prose count mismatch for "${key}": off=${offCount}, on=${onCount}`)
    }
  }
  for (const [key, onCount] of on.proseCounts) {
    if (!off.proseCounts.has(key)) {
      errors.push(`Unexpected extra prose in on: "${key}" (count=${onCount})`)
    }
  }
  for (const [key, offCount] of off.imageCounts) {
    const onCount = on.imageCounts.get(key) ?? 0
    if (onCount !== offCount) {
      errors.push(`Image count mismatch for "${key}": off=${offCount}, on=${onCount}`)
    }
  }
  for (const [key, onCount] of on.imageCounts) {
    if (!off.imageCounts.has(key)) {
      errors.push(`Unexpected extra image in on: "${key}" (count=${onCount})`)
    }
  }
  for (const [key, offCount] of off.toolCounts) {
    const onCount = on.toolCounts.get(key) ?? 0
    if (onCount !== offCount) {
      errors.push(`Tool step count mismatch for "${key}": off=${offCount}, on=${onCount}`)
    }
  }
  for (const [key, onCount] of on.toolCounts) {
    if (!off.toolCounts.has(key)) {
      errors.push(`Unexpected extra tool step in on: "${key}" (count=${onCount})`)
    }
  }

  // Every dropped system colleague notice row must appear as a quote exactly once per reply it carried.
  const msgById = new Map(scenario.messages.map((m) => [m.id, m]))
  for (const noticeId of off.standaloneNoticeIds) {
    const stillStandalone = on.standaloneNoticeIds.has(noticeId)
    const quotesForNotice = on.quotes.filter((q) => q.sourceMessageId === noticeId)
    const expectedReplies = parseColleagueRepliesFromMessage(msgById.get(noticeId)!).length
    if (stillStandalone && quotesForNotice.length > 0) {
      errors.push(`Notice ${noticeId} rendered BOTH standalone and as quote`)
    }
    if (!stillStandalone && quotesForNotice.length !== expectedReplies) {
      errors.push(
        `Dropped notice ${noticeId} expected ${expectedReplies} quote(s) but got ${quotesForNotice.length}`
      )
    }
  }
  for (const quote of on.quotes) {
    if (!off.standaloneNoticeIds.has(quote.sourceMessageId)) {
      errors.push(`Quote sourced from non-notice message ${quote.sourceMessageId}`)
    }
  }

  if (JSON.stringify(on.reminderIds) !== JSON.stringify(off.reminderIds)) {
    errors.push(`Reminders changed: off=${off.reminderIds.join()} vs on=${on.reminderIds.join()}`)
  }
  for (const refId of scenario.canceledDelegationIds) {
    const said = on.canceledRefIds.filter((entry) => entry === refId).length
    if (said !== 1 || on.waitingRefIds.includes(refId)) {
      errors.push(`Canceled ${refId} is said ${said} time(s), waiting=${on.waitingRefIds.join()}`)
    }
  }

  if (errors.length > 0) {
    throw new Error(
      `Seed ${scenario.seed} failed (${modeLabel}):\n- ${errors.join('\n- ')}\nSequence:\n${scenario.summary.join('\n')}`
    )
  }
}

describe('colleague-reply ironclad conservation fuzz (2000 seeds)', () => {
  it(`never drops, duplicates, or misanchors any content across ${SEED_COUNT} seeded conversations`, () => {
    for (let seed = 1; seed <= SEED_COUNT; seed += 1) {
      const scenario = generateScenario(seed)
      const allTurnKeys = new Set(
        scenario.turnKeys.filter((key): key is string => key !== undefined)
      )
      assertConservation(scenario, allTurnKeys, 'expanded')
      assertConservation(scenario, new Set(), 'collapsed')
    }
  })

  it('draws the same conversation whether its rows arrive one by one or all at once', () => {
    for (let seed = 1; seed <= 300; seed += 1) {
      const scenario = generateScenario(seed)
      const index = createNativeChatColleagueThreadIndex()
      const draw = (count: number, colleagueThreadIndex?: typeof index) =>
        buildNativeChatTranscript({
          messages: scenario.messages.slice(0, count),
          turnKeys: scenario.turnKeys.slice(0, count),
          liveTurnKey: scenario.liveTurnKey,
          receipts: EMPTY_MAP,
          turnStatuses: scenario.turnStatuses,
          turnDiffs: EMPTY_MAP,
          expandedTurnKeys: new Set(),
          isWorking: scenario.isWorking,
          lifecycleWorking: false,
          colleagueReplies: {
            enabled: true,
            botNameById: scenario.botNameById,
            delegationOpenById: scenario.delegationOpenById,
            canceledDelegationIds: scenario.canceledDelegationIds
          },
          colleagueThreadIndex
        }).slots
      for (let count = 1; count <= scenario.messages.length; count += 1) {
        expect(draw(count, index), `seed ${seed}, ${count} rows`).toEqual(draw(count))
      }
    }
  })

  it('never swallows scheduled automation turns when a colleague reply lands inside them', () => {
    for (let seed = 10_001; seed <= 10_200; seed += 1) {
      const base = generateScenario(seed)
      const schedId = 'sched_turn'
      const schedAutomation: BotAutomationFacts = {
        id: 'auto-1',
        name: 'Hourly Digest',
        enabled: true,
        nextRunAt: 0,
        updatedAt: 0,
        ...EVENT_ONLY_SCHEDULE,
        workspaceId: null,
        once: {}
      }
      const schedRun: AutomationRunMessage = {
        runId: 'run-1',
        automation: schedAutomation,
        trigger: 'scheduled',
        instructionsLength: 0
      }
      const schedWake = makeFuzzTextMsg(
        schedId,
        'user',
        [{ type: 'text', text: 'Scheduled check' }],
        900,
        { automationRun: schedRun }
      )
      const schedReply = makeFuzzTextMsg(
        'sched_a',
        'assistant',
        [{ type: 'text', text: 'SCHEDULED_PROSE_1' }],
        901
      )
      const scenario: GeneratedScenario = {
        ...base,
        messages: [...base.messages, schedWake, schedReply],
        turnKeys: [...base.turnKeys, schedId, schedId],
        summary: [...base.summary, '#900 [sched_turn] sched_turn: automationRun', '#901 [sched_turn] sched_a: assistant']
      }
      const allTurnKeys = new Set(
        scenario.turnKeys.filter((key): key is string => key !== undefined)
      )
      assertConservation(scenario, allTurnKeys, 'expanded-scheduled')
      assertConservation(scenario, new Set(), 'collapsed-scheduled')
    }
  })
})
