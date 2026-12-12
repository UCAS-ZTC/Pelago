// Sanitized `.pelago.json` snapshot schema for external A2A peers (strictly zero bearer tokens).
import * as z from 'zod'
import { PELAGO_A2A_MAX_PEERS } from './pelago-a2a-contract'
import { PelagoA2aIdSchema } from './pelago-a2a-schemas'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

const CONTROL_CHAR_RE = /\p{Cc}/u

function isSafeHttpUrl(raw: string): boolean {
  if (CONTROL_CHAR_RE.test(raw)) {
    return false
  }
  try {
    const u = new URL(raw)
    return (
      (u.protocol === 'http:' || u.protocol === 'https:') &&
      !u.username &&
      !u.password &&
      !u.search &&
      !u.hash
    )
  } catch {
    return false
  }
}

export const SnapshotA2aPeerSchema = lazyZodSchema(() =>
  z
    .strictObject({
      peerId: PelagoA2aIdSchema,
      name: z
        .string()
        .trim()
        .min(1)
        .max(100)
        .refine((v) => !CONTROL_CHAR_RE.test(v), 'Peer name cannot contain control chars.'),
      cardUrl: z.string().trim().min(1).max(500).refine(isSafeHttpUrl, 'Invalid A2A cardUrl.'),
      endpointUrl: z
        .string()
        .trim()
        .min(1)
        .max(500)
        .refine(isSafeHttpUrl, 'Invalid A2A endpointUrl.')
        .optional(),
      allowPrivateNetwork: z.boolean().optional(),
      authKind: z.enum(['none', 'bearer']).optional(),
      enabled: z.boolean().optional()
    })
    .refine(
      (data) =>
        !data.endpointUrl || new URL(data.cardUrl).origin === new URL(data.endpointUrl).origin,
      { path: ['endpointUrl'], message: 'endpointUrl must share the same origin as cardUrl.' }
    )
)

export type PelagoSnapshotA2aPeer = z.infer<typeof SnapshotA2aPeerSchema>
export const PELAGO_SNAPSHOT_MAX_A2A_PEERS = PELAGO_A2A_MAX_PEERS
