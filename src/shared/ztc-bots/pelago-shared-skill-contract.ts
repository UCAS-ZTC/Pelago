// RPC params, limits and results for the shared skills pool (`_shared/skills`): list, show, add and remove.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { pelagoBotCallerFields } from './pelago-governance-contract'

export type PelagoSharedSkillEntry = {
  /** The folder name in the pool: what `show` and `remove` take. */
  entry: string
  name: string
  description: string
  /** `link`: leads outside the pool, so its files are not read here. `no_skill_file`: employees do not get it. */
  problem?: 'link' | 'no_skill_file'
}

export type PelagoSharedSkillFileInfo = { path: string; bytes: number }

export type PelagoSharedSkillShowResult = PelagoSharedSkillEntry & {
  files: PelagoSharedSkillFileInfo[]
  path: string
  content: string
}

export type PelagoSharedSkillChangeResult = {
  skill: string
  files: PelagoSharedSkillFileInfo[]
  /** Names starting with a dot are never taken over from the given folder. */
  leftOut?: string[]
  diffSummary: string
  applied?: boolean
  auditId?: string | null
  dryRun?: boolean
  predictedEffect?: 'direct' | 'staged_approval'
  targetBotName?: string
  targetLabel?: string
  diffPreview?: string
  pendingApproval?: boolean
  staged?: boolean
  proposal?: { proposalId: string }
  message?: string
}

const SkillNameParam = lazyZodSchema(() => z.string().trim().min(1, 'Missing skill name').max(120))

export const PelagoSharedSkillsListParams = lazyZodSchema(() => z.strictObject({}))

export const PelagoSharedSkillsShowParams = lazyZodSchema(() =>
  z.strictObject({
    name: SkillNameParam,
    path: z.string().trim().min(1).max(300).optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoSharedSkillsAddParams = lazyZodSchema(() =>
  z.strictObject({
    /** Absolute path of a folder holding SKILL.md, or of one text file that becomes SKILL.md. */
    source: z.string().min(1, 'Missing source path').max(4_096),
    name: SkillNameParam.optional(),
    replace: z.boolean().optional(),
    dryRun: z.boolean().optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoSharedSkillsRemoveParams = lazyZodSchema(() =>
  z.strictObject({
    name: SkillNameParam,
    dryRun: z.boolean().optional(),
    ...pelagoBotCallerFields()
  })
)
