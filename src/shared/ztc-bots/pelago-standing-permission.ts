// What the owner allowed for good: "do not ask me about this kind of thing any more". One list, each entry of which
// they can take back. It never covers what goes outside, costs money, reads a password, installs something, cannot
// be undone, or changes the company; those are asked about each time.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

const id = () => z.string().trim().min(1).max(160)

/** `work`: commands and scripts that stay within the employee's own folders. `tool`: one operation of a tool server
 *  the owner registered, or all of them (`tool` null). */
export const PelagoStandingWhatSchema = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('work') }),
    z.strictObject({
      kind: z.literal('tool'),
      serverId: id(),
      serverName: id(),
      tool: id().nullable()
    })
  ])
)
export type PelagoStandingWhat = z.infer<typeof PelagoStandingWhatSchema>

export type PelagoStandingPermission = {
  id: string
  /** The employee it is for; null: everyone, also those hired later. */
  bot: { id: string; name: string } | null
  what:
    | PelagoStandingWhat
    /** Kept with the saved service or server itself; listed here so that the owner finds everything in one place. */
    | { kind: 'service'; entryId: string; name: string; address: string }
    | { kind: 'server'; entryId: string; name: string }
  createdAt: number | null
  lastUsedAt: number | null
  uses: number
}

export const PELAGO_STANDING_LIST_METHOD = 'bots.standing.list'
export const PELAGO_STANDING_ALLOW_METHOD = 'bots.standing.allow'
export const PELAGO_STANDING_REVOKE_METHOD = 'bots.standing.revoke'

export const PelagoStandingListParams = lazyZodSchema(() => z.strictObject({}))
export type PelagoStandingListResult = { permissions: PelagoStandingPermission[] }
/** From the switch in the table of tools; a sheet uses the scope `for_good` of its answer instead. */
export const PelagoStandingAllowParams = lazyZodSchema(() =>
  z.strictObject({ botId: id().nullable(), what: PelagoStandingWhatSchema })
)
export const PelagoStandingRevokeParams = lazyZodSchema(() => z.strictObject({ id: id() }))

/** On the payload of a request the owner may answer "for good": what exactly that answer would allow. */
export type PelagoStandingOffer = { bot: { id: string; name: string } | null; what: PelagoStandingWhat }
