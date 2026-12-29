// The one sheet on which the owner lets an employee save a tool for the company (`company_tool.save`). It holds the
// draft with codes in place of passwords, and everything the sheet has to say in words people read.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { PelagoCompanyToolDraftSchema, type PelagoCompanyToolDraft } from './pelago-company-tool'

export const PELAGO_COMPANY_TOOL_ACTION = 'company_tool.save'

export type PelagoCompanyToolRequest = {
  kind: 'company_tool'
  /** Ids of departments and employees are resolved; passwords are codes. */
  draft: PelagoCompanyToolDraft
  /** Departments or employees by name, in the order of the draft; empty when everyone may use it. */
  forWhomNames: string[]
  /** The host a password or key is sent to; null when none is, or when a program on this computer gets it. */
  secretGoesTo: string | null
  /** True when that host was not named in the text the password came from. */
  unknownHost: boolean
  /** A tool server started on this computer: the whole command, as it will run. */
  command: string | null
  /** The tool that is changed, as it is called now; null for a new one. */
  changes: { id: string; name: string } | null
  /** The chat it was asked in, and the main agent's chat when a sub-agent asked. */
  sessionId: string
  mainSessionId?: string
}

const PelagoCompanyToolRequestSchema = lazyZodSchema(() =>
  z.object({
    kind: z.literal('company_tool'),
    draft: PelagoCompanyToolDraftSchema,
    forWhomNames: z.array(z.string()),
    secretGoesTo: z.string().nullable(),
    unknownHost: z.boolean(),
    command: z.string().nullable(),
    changes: z.object({ id: z.string(), name: z.string() }).nullable(),
    sessionId: z.string(),
    mainSessionId: z.string().optional()
  })
)

/** Null when the payload is not such a sheet. */
export function readCompanyToolRequest(
  payloadJson: string | null | undefined
): PelagoCompanyToolRequest | null {
  try {
    const parsed = PelagoCompanyToolRequestSchema.safeParse(JSON.parse(payloadJson ?? ''))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}
