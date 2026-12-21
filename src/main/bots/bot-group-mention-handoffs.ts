// A member's reply that names other members as @Name wakes them under the same person's post.
import type { Nodes } from 'mdast'
import {
  BOT_GROUP_CONTEXT_MAX,
  fitBotGroupContext,
  type BotGroupMessage,
  type BotGroupTurn
} from '../../shared/bots/bot-group'
import { botGroupReplyMentions } from '../../shared/bots/bot-group-mentions'
import { startsBotGroupRequest } from '../../shared/bots/bot-group-schema'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import {
  appendHandoffNoticeLocked,
  isWarRoomDispatcher,
  resolveFanoutParent,
  tryConvergeFanoutLocked
} from './bot-group-convergence'
import { deliverTurn } from './bot-group-delivery'
import {
  MAX_GROUP_MENTION_HANDOFF_HOPS,
  MAX_GROUP_MENTION_HANDOFFS_PER_ROOT,
  collectRootRequestHandoffState,
  collectRootRequestMessages
} from './bot-group-mention-handoff-guard'
import { reserveGroupTurns } from './bot-group-turn-reservation'
import type { BotGroupRuntime } from './bot-group-runtime'

export { MAX_GROUP_MENTION_HANDOFF_HOPS }

type MarkdownParser = { parse(value: string): Nodes }
let markdownLoader: Promise<MarkdownParser> | null = null

// GFM, as replies render: table cells end inline code at a pipe.
function loadMarkdownParser(): Promise<MarkdownParser> {
  markdownLoader ??= Promise.all([import('unified'), import('remark-parse'), import('remark-gfm')])
    .then(([{ unified }, { default: remarkParse }, { default: remarkGfm }]) =>
      unified().use(remarkParse).use(remarkGfm)
    )
    .catch((error: unknown) => {
      markdownLoader = null
      throw error
    })
  return markdownLoader
}

/** `reply` with its Markdown code (fenced, indented, inline) and block quotes blanked in place,
 *  lines and offsets kept; text with no `@` has nothing to blank. */
export async function blankMarkdownCode(reply: string): Promise<string> {
  if (!reply.includes('@')) {
    return reply
  }
  const markdown = await loadMarkdownParser()
  const ranges: [number, number][] = []
  const pending: Nodes[] = [markdown.parse(reply)]
  for (let node = pending.pop(); node; node = pending.pop()) {
    const { start, end } = node.position ?? {}
    const masked = node.type === 'code' || node.type === 'inlineCode' || node.type === 'blockquote'
    if (masked && start?.offset !== undefined && end?.offset !== undefined) {
      ranges.push([start.offset, end.offset])
    } else if ('children' in node) {
      for (const child of node.children) {
        pending.push(child)
      }
    }
  }
  // Masked nodes never nest (their children are not walked), so one pass in source order builds it.
  const parts: string[] = []
  let cursor = 0
  for (const [start, end] of ranges.toSorted((left, right) => left[0] - right[0])) {
    // One space per UTF-16 unit, so masked offsets index the original reply.
    const blank = reply
      .slice(start, end)
      .split('\n')
      .map((line) => ' '.repeat(line.length))
      .join('\n')
    parts.push(reply.slice(cursor, start), blank)
    cursor = end
  }
  parts.push(reply.slice(cursor))
  return parts.join('')
}

/** A finished member turn's reply: whole, as mentions read it, and as saved for room history. */
export type GroupMemberReply = { full: string; saved: string }

/** Wakes each member `reply` names, on a line of its own under the post `message` serves; mail
 *  turns (peer replies, worker reports) follow mentions too, and a person's Stop ends the chain. */
export async function handOffGroupMentions(
  groups: BotGroupRuntime,
  message: BotGroupMessage,
  turn: BotGroupTurn,
  reply: GroupMemberReply
): Promise<void> {
  const rootRequestId = message.rootRequestId ?? message.id
  const rootSequence = message.rootSequence ?? message.sequence
  const { groupId, threadId } = message
  const woken = await runKeyedSerializedOperation(groups.queues, groupId, async () => {
    // A turn's hand-offs are reserved once; a replayed end finds them marked and wakes no one.
    const currentMessage = groups.store.message(message.id)
    const speaking = currentMessage?.turns.find(
      (candidate) => candidate.operationId === turn.operationId
    )
    const root = groups.store.message(rootRequestId)
    if (!currentMessage || !speaking || speaking.handedOff || !root || !startsBotGroupRequest(root)) {
      return []
    }
    const room = groups.store.room(groupId, threadId)
    // A person's Stop after the post holds every member; the speaker must be the same member session.
    const active = (botId: string, sessionId?: string) =>
      room.members.some(
        (member) =>
          member.botId === botId &&
          (sessionId === undefined || member.sessionId === sessionId) &&
          (member.stoppedThroughSequence ?? 0) < rootSequence
      )
    // A member this turn already mailed (a peer request, or its answer to the requester) wakes on
    // that mail, so naming it too would start a second turn.
    const mailed = new Set(speaking.mailed)
    const requester = currentMessage.requester
    if (speaking.answer !== undefined && requester) {
      mailed.add(requester.id)
    }
    const bots = groups.runtime.bots.list()
    const botById = new Map(bots.map((bot) => [bot.id, bot]))
    const nameOf = (id: string) => botById.get(id)?.name ?? id
    const rawMentions = active(turn.botId, turn.sessionId)
      ? botGroupReplyMentions(await blankMarkdownCode(reply.full), room, bots, turn.botId).filter(
          ({ id }) => active(id) && !mailed.has(id)
        )
      : []

    const noticeBase = {
      groupId,
      threadId,
      rootRequestId,
      rootSequence,
      operationId: turn.operationId
    }
    let noticed = false

    // Terminal synthesis turns are strictly locked against initiating another automated relay round.
    if (currentMessage.synthesis) {
      if (rawMentions.length > 0) {
        const skippedNames = rawMentions.map(({ id }) => nameOf(id))
        console.warn('[bot-groups] mention handoff blocked: terminal synthesis turn is locked', {
          groupId,
          threadId: threadId ?? null,
          rootRequestId,
          speakerBotId: turn.botId,
          skippedBotIds: rawMentions.map(({ id }) => id)
        })
        groups.store.transaction(() => {
          markHandedOff(groups, message.id, turn.operationId, [], undefined, undefined, reply.saved)
          noticed =
            appendHandoffNoticeLocked(groups, {
              ...noticeBase,
              notice: {
                reason: 'synthesis_locked',
                speakerBotId: turn.botId,
                speakerName: turn.botName,
                targetNames: skippedNames
              }
            }) !== null
        })
        if (noticed) {
          groups.changed(groupId)
        }
      } else {
        markHandedOff(groups, message.id, turn.operationId, [], undefined, undefined, reply.saved)
      }
      return []
    }

    const pausedMentions = rawMentions.filter(({ id }) => botById.get(id)?.paused === true)
    const candidates = rawMentions.filter(({ id }) => {
      const bot = botById.get(id)
      return Boolean(bot && !bot.paused)
    })

    const fanoutParentOpId = currentMessage.fanoutParentOpId
    const fanoutDispatcherBotId = fanoutParentOpId
      ? (resolveFanoutParent(groups.store, fanoutParentOpId)?.parentTurn.botId ?? null)
      : null
    const convergenceReturnBotIds = new Set<string>()
    if (fanoutParentOpId) {
      if (fanoutDispatcherBotId) {
        convergenceReturnBotIds.add(fanoutDispatcherBotId)
      }
      if (currentMessage.requester?.id) {
        convergenceReturnBotIds.add(currentMessage.requester.id)
      }
    }
    // Returning @Dispatcher/@Requester from a fanned-out specialist is handled by fan-in convergence, not as a loop error.
    const outwardCandidates =
      convergenceReturnBotIds.size > 0
        ? candidates.filter(({ id }) => !convergenceReturnBotIds.has(id))
        : candidates

    const { currentHops, totalHandoffs, visitedBotIds } = collectRootRequestHandoffState(
      groups.store,
      {
        groupId,
        threadId,
        rootRequestId,
        rootSequence,
        root,
        message: currentMessage,
        speakerBotId: turn.botId
      }
    )

    // Collect currently unsettled sibling bot IDs in this fan-out batch so mentioning an active sibling
    // does not flash a confusing "already participated" loop_blocked warning while it is still working.
    const activeSiblingBotIds = new Set<string>()
    if (fanoutParentOpId) {
      const related = collectRootRequestMessages(
        groups.store,
        groupId,
        threadId,
        rootRequestId,
        rootSequence,
        root,
        currentMessage
      )
      for (const entry of related) {
        if (entry.fanoutParentOpId !== fanoutParentOpId) {
          continue
        }
        for (const siblingTurn of entry.turns) {
          if (
            siblingTurn.botId !== turn.botId &&
            siblingTurn.handedOff === undefined &&
            siblingTurn.error === undefined &&
            siblingTurn.reply === undefined &&
            !siblingTurn.revoked
          ) {
            activeSiblingBotIds.add(siblingTurn.botId)
          }
        }
      }
    }

    const convergeIfBranchDone = async (): Promise<BotGroupMessage[]> => {
      if (!fanoutParentOpId) {
        return []
      }
      const synthesis = await tryConvergeFanoutLocked(groups, {
        groupId,
        threadId,
        rootRequestId,
        rootSequence,
        fanoutParentOpId,
        triggerBotId: turn.botId,
        triggerBotName: turn.botName
      })
      return synthesis ? [synthesis] : []
    }

    const hopLimitExceeded =
      currentHops >= MAX_GROUP_MENTION_HANDOFF_HOPS ||
      totalHandoffs >= MAX_GROUP_MENTION_HANDOFFS_PER_ROOT
    if (outwardCandidates.length > 0 && hopLimitExceeded) {
      console.warn('[bot-groups] mention handoff stopped: max hop limit reached', {
        groupId,
        threadId: threadId ?? null,
        rootRequestId,
        speakerBotId: turn.botId,
        currentHops,
        totalHandoffs,
        maxHops: MAX_GROUP_MENTION_HANDOFF_HOPS,
        skippedBotIds: outwardCandidates.map(({ id }) => id)
      })
      groups.store.transaction(() => {
        markHandedOff(groups, message.id, turn.operationId, [], undefined, undefined, reply.saved)
        if (pausedMentions.length > 0) {
          noticed =
            appendHandoffNoticeLocked(groups, {
              ...noticeBase,
              notice: {
                reason: 'member_paused',
                speakerBotId: turn.botId,
                speakerName: turn.botName,
                targetNames: pausedMentions.map(({ id }) => nameOf(id))
              }
            }) !== null || noticed
        }
        noticed =
          appendHandoffNoticeLocked(groups, {
            ...noticeBase,
            notice: {
              reason: 'hop_limit',
              speakerBotId: turn.botId,
              speakerName: turn.botName,
              targetNames: outwardCandidates.map(({ id }) => nameOf(id)),
              maxHops: MAX_GROUP_MENTION_HANDOFF_HOPS
            }
          }) !== null || noticed
      })
      if (noticed) {
        groups.changed(groupId)
      }
      return convergeIfBranchDone()
    }

    const loopBlocked = outwardCandidates.filter(
      ({ id }) => visitedBotIds.has(id) && !activeSiblingBotIds.has(id)
    )
    if (loopBlocked.length > 0) {
      console.warn('[bot-groups] mention handoff skipped already-visited bot(s) to prevent loop', {
        groupId,
        threadId: threadId ?? null,
        rootRequestId,
        speakerBotId: turn.botId,
        currentHops,
        skippedBotIds: loopBlocked.map(({ id }) => id)
      })
    }
    const named = outwardCandidates.filter(({ id }) => !visitedBotIds.has(id))
    const targets = named.map(({ id }) => id)

    if (targets.length === 0) {
      // Saved empty too: a replay after a named member resumes or joins still wakes no one.
      groups.store.transaction(() => {
        markHandedOff(groups, message.id, turn.operationId, [], undefined, undefined, reply.saved)
        if (pausedMentions.length > 0) {
          noticed =
            appendHandoffNoticeLocked(groups, {
              ...noticeBase,
              notice: {
                reason: 'member_paused',
                speakerBotId: turn.botId,
                speakerName: turn.botName,
                targetNames: pausedMentions.map(({ id }) => nameOf(id))
              }
            }) !== null || noticed
        }
        if (loopBlocked.length > 0) {
          noticed =
            appendHandoffNoticeLocked(groups, {
              ...noticeBase,
              notice: {
                reason: 'loop_blocked',
                speakerBotId: turn.botId,
                speakerName: turn.botName,
                targetNames: loopBlocked.map(({ id }) => nameOf(id))
              }
            }) !== null || noticed
        }
      })
      if (noticed) {
        groups.changed(groupId)
      }
      return convergeIfBranchDone()
    }

    const childFanoutParentOpId =
      fanoutParentOpId ??
      ((await isWarRoomDispatcher(groups, room, bots, turn.botId)) ? turn.operationId : undefined)
    const nextHops = currentHops + 1
    const { turns, contexts } = await reserveGroupTurns(groups, room, threadId, bots, targets)
    // If all target bots disappeared concurrently during reservation, settle this branch & check convergence.
    if (turns.length === 0) {
      groups.store.transaction(() => {
        markHandedOff(groups, message.id, turn.operationId, [], undefined, undefined, reply.saved)
        if (pausedMentions.length > 0) {
          noticed =
            appendHandoffNoticeLocked(groups, {
              ...noticeBase,
              notice: {
                reason: 'member_paused',
                speakerBotId: turn.botId,
                speakerName: turn.botName,
                targetNames: pausedMentions.map(({ id }) => nameOf(id))
              }
            }) !== null || noticed
        }
        if (loopBlocked.length > 0) {
          noticed =
            appendHandoffNoticeLocked(groups, {
              ...noticeBase,
              notice: {
                reason: 'loop_blocked',
                speakerBotId: turn.botId,
                speakerName: turn.botName,
                targetNames: loopBlocked.map(({ id }) => nameOf(id))
              }
            }) !== null || noticed
        }
      })
      if (noticed) {
        groups.changed(groupId)
      }
      return convergeIfBranchDone()
    }
    // Each woken member sees the part of the reply that named it, however long the reply or late
    // its history was taken.
    for (const woken of turns) {
      const start = named.find(({ id }) => id === woken.botId)?.start ?? 0
      const context = contexts.get(woken.operationId)
      if (context !== undefined) {
        contexts.set(woken.operationId, withNamingReply(context, turn, reply, start))
      }
    }
    const place = { groupId, ...(threadId ? { threadId } : {}), rootRequestId, rootSequence }
    const speaker = { kind: 'bot' as const, id: turn.botId, name: turn.botName }
    const stored: BotGroupMessage[] = []
    // The marker, root hop counter, notices, and each woken line with its owed delivery commit together.
    groups.store.transaction(() => {
      markHandedOff(
        groups,
        message.id,
        turn.operationId,
        targets,
        rootRequestId,
        nextHops,
        reply.saved
      )
      if (pausedMentions.length > 0) {
        appendHandoffNoticeLocked(groups, {
          ...noticeBase,
          notice: {
            reason: 'member_paused',
            speakerBotId: turn.botId,
            speakerName: turn.botName,
            targetNames: pausedMentions.map(({ id }) => nameOf(id))
          }
        })
      }
      if (loopBlocked.length > 0) {
        appendHandoffNoticeLocked(groups, {
          ...noticeBase,
          notice: {
            reason: 'loop_blocked',
            speakerBotId: turn.botId,
            speakerName: turn.botName,
            targetNames: loopBlocked.map(({ id }) => nameOf(id))
          }
        })
      }
      for (const woken of turns) {
        stored.push(
          groups.store.append(
            {
              ...place,
              id: `handoff:${turn.operationId}:${woken.botId}`,
              author: speaker,
              // Room history for the other members; the room line renders from `requester`.
              text: `${turn.botName} asked ${woken.botName}`,
              createdAt: Date.now(),
              requester: { id: turn.botId, name: turn.botName },
              mentioned: true,
              ...(childFanoutParentOpId ? { fanoutParentOpId: childFanoutParentOpId } : {}),
              handoffs: nextHops,
              turns: [woken]
            },
            contexts
          )
        )
      }
    })
    groups.changed(groupId)
    return stored
  })
  for (const line of woken) {
    for (const wokenTurn of line.turns) {
      void deliverTurn(groups, line, wokenTurn)
    }
  }
}

/** Records that a member's turn sent a peer request to `botId`; a send from no room turn has none. */
export function noteGroupTurnMailed(
  groups: BotGroupRuntime,
  operationId: string | undefined,
  botId: string
): void {
  const message = operationId ? groups.store.operationMessage(operationId) : null
  if (!message) {
    return
  }
  groups.store.update({
    ...message,
    turns: message.turns.map((turn) =>
      turn.operationId === operationId && !turn.mailed?.includes(botId)
        ? { ...turn, mailed: [...(turn.mailed ?? []), botId] }
        : turn
    )
  })
}

function markHandedOff(
  groups: BotGroupRuntime,
  messageId: string,
  operationId: string,
  handedOff: string[],
  rootRequestId?: string,
  nextHops?: number,
  replySaved?: string
): void {
  const source = groups.store.message(messageId)
  if (source) {
    groups.store.update({
      ...source,
      ...(rootRequestId === messageId && nextHops !== undefined ? { handoffs: nextHops } : {}),
      turns: source.turns.map((turn) =>
        turn.operationId === operationId
          ? {
              ...turn,
              handedOff,
              ...(turn.reply === undefined && replySaved !== undefined ? { reply: replySaved } : {})
            }
          : turn
      )
    })
  }
  if (rootRequestId && rootRequestId !== messageId && nextHops !== undefined) {
    const root = groups.store.message(rootRequestId)
    if (root) {
      groups.store.update({ ...root, handoffs: nextHops })
    }
  }
}

/** Around a mention past the saved tail of a long reply: what a woken member is asked to do. */
const EXCERPT_BEFORE = 1_000
const EXCERPT_AFTER = 3_000

/** `context` (the quoted history lines) holding the speaker's reply where it names this member: the
 *  saved reply when the mention is in it, else an excerpt around the mention, cut further around
 *  the mention until it alone fits the room-history budget. That line is kept and older lines go
 *  first to fit the rest. */
function withNamingReply(
  context: string,
  speaker: BotGroupTurn,
  reply: GroupMemberReply,
  mentionAt: number
): string {
  const lines: unknown[] = JSON.parse(context)
  const author = { kind: 'bot', id: speaker.botId, name: speaker.botName }
  const savedFrom = reply.full.length - reply.saved.length
  const inSaved = mentionAt >= savedFrom
  const source = inSaved ? reply.saved : reply.full
  const at = inSaved ? mentionAt - savedFrom : mentionAt
  let before = inSaved ? at : EXCERPT_BEFORE
  let after = inSaved ? source.length - at : EXCERPT_AFTER
  let text = excerpt(source, at, before, after)
  while (JSON.stringify([{ author, text }]).length > BOT_GROUP_CONTEXT_MAX) {
    before = Math.floor(before / 2)
    after = Math.floor(after / 2)
    text = excerpt(source, at, before, after)
  }
  const index = lines.findIndex(
    (line) =>
      typeof line === 'object' &&
      line !== null &&
      'text' in line &&
      line.text === text &&
      'author' in line &&
      JSON.stringify(line.author) === JSON.stringify(author)
  )
  return index === -1
    ? fitBotGroupContext([...lines, { author, text }], 1)
    : fitBotGroupContext(lines, lines.length - index)
}

/** `source` from `before` units ahead of `at` to `after` units past it, marked where cut. */
function excerpt(source: string, at: number, before: number, after: number): string {
  const from = Math.max(0, at - before)
  const to = Math.min(source.length, at + after)
  return `${from > 0 ? '…' : ''}${source.slice(from, to)}${to < source.length ? '…' : ''}`
}
