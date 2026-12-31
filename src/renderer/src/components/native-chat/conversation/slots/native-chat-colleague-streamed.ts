// O(1) in-place streaming patch helper for inline-merged colleague continuation rows.
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import type { NativeChatMessageSlot } from './native-chat-transcript-slots'

export type ColleagueSlotPlace = {
  at: number
  inRun: false
  inColleagueEntry: number
  inColleagueWork?: number
}

export function indexColleagueSlotMembers(
  slot: NativeChatMessageSlot,
  at: number,
  index: Map<
    string,
    { at: number; inRun: boolean; member?: number; inColleagueEntry?: number; inColleagueWork?: number }
  >
): void {
  const thread = slot.colleagueThread
  if (!thread) {
    return
  }
  for (const [entryIndex, entry] of thread.entries.entries()) {
    if (entry.kind !== 'continuation') {
      continue
    }
    if (entry.continuation.message) {
      index.set(entry.continuation.message.id, {
        at,
        inRun: false,
        inColleagueEntry: entryIndex
      })
    }
    for (const [workIndex, workRow] of entry.continuation.workMessages.entries()) {
      if (!index.has(workRow.id)) {
        index.set(workRow.id, {
          at,
          inRun: false,
          inColleagueEntry: entryIndex,
          inColleagueWork: workIndex
        })
      }
    }
    for (const row of entry.continuation.messages ?? []) {
      if (!index.has(row.id)) {
        index.set(row.id, {
          at,
          inRun: false,
          inColleagueEntry: entryIndex
        })
      }
    }
  }
}

/** Replaces only the streamed continuation message while keeping quote objects referentially identical. */
export function withStreamedColleagueContinuation(
  slot: NativeChatMessageSlot,
  entryIndex: number,
  workIndex: number | undefined,
  before: NativeChatMessage,
  current: NativeChatMessage
): NativeChatMessageSlot | null {
  const thread = slot.colleagueThread
  const entry = thread?.entries[entryIndex]
  if (!thread || entry?.kind !== 'continuation') {
    return null
  }
  const cont = entry.continuation
  const nextMessage = cont.message === before ? current : cont.message
  let nextWork = cont.workMessages
  if (workIndex !== undefined && cont.workMessages[workIndex] === before) {
    const copy = cont.workMessages.slice()
    copy[workIndex] = current
    nextWork = copy
  } else if (cont.workMessages.includes(before)) {
    nextWork = cont.workMessages.map((item) => (item === before ? current : item))
  }
  let nextMessages = cont.messages
  if (cont.messages && cont.messages.includes(before)) {
    nextMessages = cont.messages.map((item) => (item === before ? current : item))
  }
  if (
    nextMessage === cont.message &&
    nextWork === cont.workMessages &&
    nextMessages === cont.messages
  ) {
    return null
  }
  const entries = thread.entries.slice()
  entries[entryIndex] = {
    kind: 'continuation',
    continuation: {
      ...cont,
      message: nextMessage,
      workMessages: nextWork,
      ...(nextMessages ? { messages: nextMessages } : {})
    }
  }
  return { ...slot, colleagueThread: { ...thread, entries } }
}
