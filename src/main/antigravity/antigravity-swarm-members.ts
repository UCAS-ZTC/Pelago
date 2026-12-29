// Read and classify Swarm worker state from Antigravity's local members.json snapshot.

import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import type { NativeChatSubagentState } from '../../shared/native-chat/native-chat-types'

const MAX_MEMBERS_BYTES = 256 * 1024

export type SwarmMembersFileStat = {
  mtimeMs: number
  size: number
  contentHash?: string
}

const rawMemberSchema = lazyZodSchema(() =>
  z.looseObject({
    conversation_id: z.string().optional(),
    role: z.string().optional(),
    desired_state: z.string().optional(),
    phase: z.string().optional(),
    wake_mode: z.string().optional(),
    killed: z.boolean().optional(),
    model: z.string().optional(),
    applied_model: z.string().optional(),
    desired_model: z.string().optional()
  })
)

const membersFileSchema = lazyZodSchema(() =>
  z.looseObject({
    members: z.record(z.string(), rawMemberSchema).optional()
  })
)

export type SwarmMemberSnapshot = {
  id: string
  label: string
  state: NativeChatSubagentState
}

export async function readSwarmMembersFile(
  membersPath: string,
  prevStat: SwarmMembersFileStat,
  forceRead = false
): Promise<{ stat: SwarmMembersFileStat; members: SwarmMemberSnapshot[] } | null> {
  let st
  try {
    st = await stat(membersPath)
  } catch {
    return null
  }
  if (!st.isFile() || st.size > MAX_MEMBERS_BYTES) {
    return null
  }
  let rawBytes: Buffer
  try {
    rawBytes = await readFile(membersPath)
  } catch {
    return null
  }
  if (rawBytes.byteLength > MAX_MEMBERS_BYTES) {
    return null
  }
  // Hash content instead of relying only on mtime+size, which collides on same-size overwrites
  // (e.g. RUNNING -> STOPPED or member swap) within one filesystem timestamp tick.
  const contentHash = createHash('sha256').update(rawBytes).digest('hex')
  if (!forceRead && prevStat.contentHash !== undefined && contentHash === prevStat.contentHash) {
    return null
  }
  let raw: unknown
  try {
    raw = JSON.parse(rawBytes.toString('utf8'))
  } catch {
    return null
  }
  const parsed = membersFileSchema.safeParse(raw)
  if (!parsed.success || !parsed.data.members) {
    return null
  }
  const members: SwarmMemberSnapshot[] = []
  for (const [name, member] of Object.entries(parsed.data.members)) {
    if (member.role === 'coordinator' || name === 'coordinator') {
      continue
    }
    const id = member.conversation_id?.trim()
    if (!id) {
      continue
    }
    const phase = (member.phase ?? '').toUpperCase()
    const desired = (member.desired_state ?? '').toUpperCase()
    const wakeMode = (member.wake_mode ?? '').toLowerCase()
    const state: NativeChatSubagentState =
      member.killed === true ||
      phase === 'KILLED' ||
      desired === 'KILLED' ||
      phase === 'STOPPED' ||
      desired === 'STOPPED'
        ? 'stopped'
        : wakeMode === 'mentions' || wakeMode === 'all' || wakeMode === 'any'
          ? 'idle'
          : 'working'
    const model = member.applied_model || member.model || member.desired_model
    members.push({ id, label: model ? `${name} (${model})` : name, state })
  }
  return { stat: { mtimeMs: st.mtimeMs, size: rawBytes.byteLength, contentHash }, members }
}
