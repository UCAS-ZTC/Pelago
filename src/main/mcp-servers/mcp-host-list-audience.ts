// Which employees get a server of the host's list, when the owner gave it to some of them only. The choice rides on
// the entry's extra keys; an entry without one is for everyone, as before.
import * as z from 'zod'
import { PelagoCompanyToolDraftSchema, type PelagoCompanyToolDraft } from '../../shared/ztc-bots/pelago-company-tool'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { toolCallerScope } from './tool-caller-scope'

export type HostToolAudience = PelagoCompanyToolDraft['forWhom']

const AudienceSchema = lazyZodSchema(() =>
  z.union(PelagoCompanyToolDraftSchema.options.map((option) => option.shape.forWhom))
)

const EVERYONE: HostToolAudience = { who: 'everyone' }
// An entry whose choice cannot be read is for nobody, never for everybody.
const NOBODY: HostToolAudience = { who: 'employees', employeeIds: [] }

export function hostToolAudienceOf(extras: Readonly<Record<string, unknown>>): HostToolAudience {
  return extras.forWhom === undefined
    ? EVERYONE
    : (AudienceSchema.safeParse(extras.forWhom).data ?? NOBODY)
}

export async function isHostToolFor(
  extras: Readonly<Record<string, unknown>>,
  botId: string
): Promise<boolean> {
  const audience = hostToolAudienceOf(extras)
  if (audience.who === 'everyone') {
    return true
  }
  if (audience.who === 'employees') {
    return audience.employeeIds.includes(botId)
  }
  const { departmentIds } = await toolCallerScope(botId)
  return audience.departmentIds.some((id) => departmentIds.includes(id))
}
