// First-class Department & Group-Channel metadata schemas and RPC contracts for Pelago company org charts.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { pelagoBotCallerFields } from './pelago-governance-contract'
import { PelagoModelPolicySchema, type PelagoModelPolicy } from './pelago-model-registry-schema'

export const PELAGO_DEPARTMENT_KINDS = [
  'office',
  'division',
  'department',
  'squad',
  'custom'
] as const
export type PelagoDepartmentKind = (typeof PELAGO_DEPARTMENT_KINDS)[number]

export const PELAGO_GROUP_KINDS = ['department', 'squad', 'committee', 'custom'] as const
export type PelagoGroupKind = (typeof PELAGO_GROUP_KINDS)[number]

export const PELAGO_DEPARTMENT_ACCENTS = [
  'primary',
  'chart-1',
  'chart-2',
  'chart-3',
  'chart-4',
  'chart-5',
  'muted'
] as const
export type PelagoDepartmentAccent = (typeof PELAGO_DEPARTMENT_ACCENTS)[number]

export const PELAGO_MAX_DEPARTMENT_DEPTH = 5
export const PELAGO_DEPARTMENT_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,47}$/
const WINDOWS_RESERVED_DEVICE_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
const CONTROL_CHAR_PATTERN = /\p{Cc}/u

export function stripControlChars(value: string): string {
  return value.replace(/\p{Cc}+/gu, ' ').trim()
}

export function isValidPelagoDepartmentId(value: string): boolean {
  return PELAGO_DEPARTMENT_ID_PATTERN.test(value) && !WINDOWS_RESERVED_DEVICE_NAME.test(value)
}

export type PelagoDepartmentRecord = {
  deptId: string
  name: string
  kind: PelagoDepartmentKind
  kindLabel: string | null
  parentDeptId: string | null
  headBotId: string | null
  linkedGroupId: string | null
  autoSyncChannel: boolean
  charter: string | null
  accentToken: PelagoDepartmentAccent
  sortOrder: number
  modelPolicy?: PelagoModelPolicy | null
  createdAt: number
  updatedAt: number
}

export type PelagoGroupMetaRecord = {
  groupId: string
  kind: PelagoGroupKind
  customKindLabel: string | null
  leaderBotId: string | null
  purpose: string | null
  syncedDeptBotIds?: string[] | null
  updatedAt: number
}

export const PelagoDepartmentIdSchema = lazyZodSchema(() =>
  z
    .string()
    .trim()
    .refine(
      isValidPelagoDepartmentId,
      'Department id must be 1–48 lowercase alphanumeric, dash, or underscore chars (no reserved device names).'
    )
)

const SafeNameSchema = lazyZodSchema(() =>
  z
    .string()
    .trim()
    .min(1)
    .max(48)
    .refine((value) => !CONTROL_CHAR_PATTERN.test(value), 'Name cannot contain control characters.')
)

const SafeLabelSchema = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine(
      (value) => !CONTROL_CHAR_PATTERN.test(value),
      'Label cannot contain control characters.'
    )

export const PelagoDepartmentUpsertParams = lazyZodSchema(() =>
  z.strictObject({
    deptId: PelagoDepartmentIdSchema.optional(),
    name: SafeNameSchema,
    kind: z.enum(PELAGO_DEPARTMENT_KINDS).optional(),
    kindLabel: SafeLabelSchema(24).nullable().optional(),
    parentDeptId: PelagoDepartmentIdSchema.nullable().optional(),
    headBotId: z.string().trim().min(1).nullable().optional(),
    linkedGroupId: z.string().trim().min(1).nullable().optional(),
    autoSyncChannel: z.boolean().optional(),
    charter: z.string().trim().max(4000).nullable().optional(),
    /** Optional optimistic-lock guard: when provided on update, skips writing if current charter changed. */
    ifCharterEquals: z.string().trim().max(4000).nullable().optional(),
    accentToken: z.enum(PELAGO_DEPARTMENT_ACCENTS).optional(),
    sortOrder: z.number().int().min(0).max(10_000).optional(),
    modelPolicy: PelagoModelPolicySchema.nullable().optional(),
    memberBotIds: z.array(z.string().min(1)).max(100).optional(),
    promoteHeadToLead: z.boolean().optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoDepartmentDeleteParams = lazyZodSchema(() =>
  z.strictObject({
    deptId: PelagoDepartmentIdSchema,
    deleteLinkedChannel: z.boolean().optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoDepartmentAssignParams = lazyZodSchema(() =>
  z.strictObject({
    deptId: PelagoDepartmentIdSchema.nullable(),
    botIds: z.array(z.string().min(1)).min(1).max(100),
    followDepartmentLine: z.boolean().optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoDepartmentSyncChannelParams = lazyZodSchema(() =>
  z.strictObject({
    deptId: PelagoDepartmentIdSchema,
    ...pelagoBotCallerFields()
  })
)

export const PELAGO_GROUP_PURPOSE_MAX_CHARS = 500

export const PelagoGroupMetaSetParams = lazyZodSchema(() =>
  z.strictObject({
    groupId: z.string().trim().min(1),
    kind: z.enum(PELAGO_GROUP_KINDS).optional(),
    customKindLabel: SafeLabelSchema(24).nullable().optional(),
    leaderBotId: z.string().trim().min(1).nullable().optional(),
    purpose: z.string().trim().max(PELAGO_GROUP_PURPOSE_MAX_CHARS).nullable().optional(),
    expectedPurposeSignature: z.string().max(128).optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoDepartmentMemoryGetParams = lazyZodSchema(() =>
  z.strictObject({
    deptId: PelagoDepartmentIdSchema
  })
)

export const PelagoDepartmentMemorySaveParams = lazyZodSchema(() =>
  z.strictObject({
    deptId: PelagoDepartmentIdSchema,
    text: z.string().max(120_000),
    expectedSignature: z.string().max(128).optional(),
    ...pelagoBotCallerFields()
  })
)

/** `fact`: the whole fact, or a part of it that fits only one. */
export const PelagoDepartmentMemoryForgetParams = lazyZodSchema(() =>
  z.strictObject({
    deptId: PelagoDepartmentIdSchema,
    fact: z.string().trim().min(1, 'Missing fact to forget').max(4_000),
    ...pelagoBotCallerFields()
  })
)

export type PelagoDepartmentUpsertInput = z.infer<typeof PelagoDepartmentUpsertParams>
export type PelagoDepartmentDeleteInput = z.infer<typeof PelagoDepartmentDeleteParams>
export type PelagoDepartmentAssignInput = z.infer<typeof PelagoDepartmentAssignParams>
export type PelagoGroupMetaSetInput = z.infer<typeof PelagoGroupMetaSetParams>
